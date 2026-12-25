/**
 * B-side record: the turntable.
 *
 * Plays the finished record from memory at any speed, in either direction, so
 * dragging the disc really does scratch it. The reader below runs inside an
 * AudioWorklet; where that is missing it runs in a ScriptProcessor instead,
 * with the same code.
 */

/* Self-contained on purpose: its source text is also handed to the worklet. */
class Reader {
  constructor(rate) {
    this.sr = rate;
    this.l = null;
    this.r = null;
    this.pos = 0;        // in samples
    this.rate = 0;       // current speed, 1 is normal
    this.motor = 0;      // speed the motor wants
    this.hand = false;
    this.target = 0;     // where the hand is holding the record, in samples
    this.level = 0;
  }

  message(m) {
    if (m.type === 'load') { this.l = m.l; this.r = m.r; this.pos = 0; this.rate = 0; }
    if (m.type === 'motor') this.motor = m.value;
    if (m.type === 'seek') { this.pos = m.value * this.sr; this.target = this.pos; }
    if (m.type === 'hand') { this.hand = m.value; this.target = m.at * this.sr; }
    if (m.type === 'move') this.target = m.at * this.sr;
  }

  fill(L, R) {
    const n = L.length;
    if (!this.l) { L.fill(0); R.fill(0); return; }
    const end = this.l.length - 2;
    for (let i = 0; i < n; i++) {
      if (this.hand) {
        // Chase the hand: stiff enough to feel held, soft enough not to click.
        let want = (this.target - this.pos) / (this.sr * 0.028);
        if (want > 14) want = 14;
        if (want < -14) want = -14;
        this.rate += (want - this.rate) * 0.004;
      } else {
        this.rate += (this.motor - this.rate) * 0.00009;
      }
      this.pos += this.rate;
      if (this.pos < 0) { this.pos = 0; if (!this.hand) this.rate = 0; }
      if (this.pos > end) { this.pos = end; if (!this.hand) this.rate = 0; }
      const k = this.pos | 0;
      const f = this.pos - k;
      const speed = this.rate < 0 ? -this.rate : this.rate;
      const want = speed < 0.02 ? 0 : speed > 0.35 ? 1 : (speed - 0.02) / 0.33;
      this.level += (want - this.level) * 0.004;
      L[i] = (this.l[k] + (this.l[k + 1] - this.l[k]) * f) * this.level;
      R[i] = (this.r[k] + (this.r[k + 1] - this.r[k]) * f) * this.level;
    }
  }
}

const WORKLET = `${Reader.toString()}
registerProcessor('skand-turntable', class extends AudioWorkletProcessor {
  constructor() { super(); this.k = 0; this.reader = new Reader(sampleRate); this.port.onmessage = (e) => this.reader.message(e.data); }
  process(_, outputs) {
    const out = outputs[0];
    this.reader.fill(out[0], out[1] || out[0]);
    if ((this.k = (this.k + 1) % 4) === 0) this.port.postMessage([this.reader.pos / sampleRate, this.reader.rate]);
    return true;
  }
});`;

export async function createTurntable(ctx, destination, buffer) {
  const gain = ctx.createGain();
  gain.gain.value = 0.95;
  gain.connect(destination);
  const state = { pos: 0, rate: 0, at: performance.now() };
  const heard = (pos, rate) => { state.pos = pos; state.rate = rate; state.at = performance.now(); };

  // The worklet reads at the context's rate, so the buffer has to match it.
  let pcm = buffer;
  if (buffer.sampleRate !== ctx.sampleRate) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const off = new OAC(2, Math.ceil(buffer.duration * ctx.sampleRate), ctx.sampleRate);
    const s = off.createBufferSource();
    s.buffer = buffer;
    s.connect(off.destination);
    s.start();
    pcm = await new Promise((res) => { off.oncomplete = (e) => res(e.renderedBuffer); off.startRendering(); });
  }
  const l = pcm.getChannelData(0).slice();
  const r = pcm.getChannelData(1).slice();

  let node;
  let send;
  if (ctx.audioWorklet) {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
      node = new AudioWorkletNode(ctx, 'skand-turntable', { numberOfInputs: 0, outputChannelCount: [2] });
      node.port.onmessage = (e) => heard(e.data[0], e.data[1]);
      send = (m, t) => node.port.postMessage(m, t || []);
    } catch (e) {
      node = null;
      console.warn('[b-side] worklet unavailable, using the fallback player', e);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (!node) {
    const reader = new Reader(ctx.sampleRate);
    node = ctx.createScriptProcessor(1024, 0, 2);
    node.onaudioprocess = (e) => {
      reader.fill(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1));
      heard(reader.pos / ctx.sampleRate, reader.rate);
    };
    send = (m) => reader.message(m);
  }
  node.connect(gain);
  send({ type: 'load', l, r }, [l.buffer, r.buffer]);

  return {
    /** Position in seconds, carried forward between reports so motion is smooth. */
    get position() {
      const since = Math.min(0.1, (performance.now() - state.at) / 1000);
      return state.pos + (ctx.state === 'running' ? state.rate * since : 0);
    },
    get rate() { return state.rate; },
    play: () => send({ type: 'motor', value: 1 }),
    pause: () => send({ type: 'motor', value: 0 }),
    seek: (s) => { heard(s, state.rate); send({ type: 'seek', value: s }); },
    hold: (at) => send({ type: 'hand', value: true, at }),
    move: (at) => send({ type: 'move', at }),
    release: (at) => send({ type: 'hand', value: false, at }),
    dispose() { node.disconnect(); gain.disconnect(); if (node.port) node.port.onmessage = null; else node.onaudioprocess = null; },
  };
}
