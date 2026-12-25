/**
 * B-side record: the instrument.
 *
 * One synth, built on any BaseAudioContext. Live, it is scheduled a few steps
 * ahead while the visitor cuts. Afterwards the same code renders the same
 * gesture through an OfflineAudioContext, which is what the turntable plays,
 * what gets saved as audio, and what a shared link turns back into sound.
 * No samples are downloaded: every sound here is made on the spot.
 */

import { STEP, STEPS, BARS, DURATION, PARTS, CHORDS, HOME_CHORD, noteAt, kickAt } from './score.js?v=1';

const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** Small seeded noise source, so every render of a record is identical. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Buffers outlive their context, and the long ones take a while to fill. */
const shelf = new Map();
function kept(name, ctx, make) {
  const key = `${name}@${ctx.sampleRate}`;
  if (!shelf.has(key)) shelf.set(key, make());
  return shelf.get(key);
}

function noiseBuffer(ctx, seconds, seed) {
  const r = rng(seed);
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = r() * 2 - 1;
  return b;
}

/** A dark hall: noise that decays while its top end closes. */
function hallBuffer(ctx, seconds = 3.8) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const r = rng(91 + ch * 7);
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const k = 0.62 * Math.pow(1 - u, 1.6) + 0.035;
      lp += ((r() * 2 - 1) - lp) * k;
      const attack = Math.min(1, i / (ctx.sampleRate * 0.012));
      d[i] = lp * attack * Math.pow(1 - u, 2.6) * 1.5;
    }
  }
  return b;
}

/** Surface noise: a soft hiss with the odd tick in it. */
function crackleBuffer(ctx, seconds = 5) {
  const r = rng(1977);
  const n = Math.floor(ctx.sampleRate * seconds);
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = b.getChannelData(0);
  let hiss = 0;
  for (let i = 0; i < n; i++) {
    hiss += ((r() * 2 - 1) - hiss) * 0.25;
    d[i] = hiss * 0.05;
  }
  const ticks = Math.floor(seconds * 11);
  for (let k = 0; k < ticks; k++) {
    const at = Math.floor(r() * (n - 400));
    const a = Math.pow(r(), 3) * 0.9 + 0.05;
    const len = 12 + Math.floor(r() * 60);
    for (let j = 0; j < len; j++) d[at + j] += (r() * 2 - 1) * a * Math.pow(1 - j / len, 3);
  }
  return b;
}

export function createSynth(ctx, destination) {
  /* ---------- buses ---------- */
  const master = ctx.createGain();
  master.gain.value = 0.86;
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -15;
  glue.knee.value = 14;
  glue.ratio.value = 3.2;
  glue.attack.value = 0.006;
  glue.release.value = 0.18;
  const ceiling = ctx.createWaveShaper();
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const v = (i / 1024 - 1) * 1.15;
    curve[i] = Math.tanh(v);
  }
  ceiling.curve = curve;
  master.connect(glue).connect(ceiling).connect(destination);

  const hall = ctx.createConvolver();
  hall.buffer = kept('hall', ctx, () => hallBuffer(ctx));
  const hallReturn = ctx.createGain();
  hallReturn.gain.value = 0.85;
  hall.connect(hallReturn).connect(master);

  // Dotted-eighth echo, bouncing between the ears.
  const echoIn = ctx.createGain();
  const dl = ctx.createDelay(1.5);
  const dr = ctx.createDelay(1.5);
  dl.delayTime.value = STEP * 3;
  dr.delayTime.value = STEP * 3;
  const fb = ctx.createGain();
  fb.gain.value = 0.42;
  const damp = ctx.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.value = 2600;
  const pl = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
  const pr = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
  if (pl.pan) { pl.pan.value = -0.75; pr.pan.value = 0.75; }
  echoIn.connect(dl);
  dl.connect(pl).connect(master);
  dl.connect(dr);
  dr.connect(pr).connect(master);
  dr.connect(damp).connect(fb).connect(dl);
  dl.connect(hall);

  // `lid` shuts over the band whenever the needle leaves the groove.
  const lid = ctx.createBiquadFilter();
  lid.type = 'lowpass';
  lid.Q.value = 0.6;
  lid.frequency.value = 380;
  lid.connect(master);
  const duck = ctx.createGain();
  duck.connect(lid);
  const drums = ctx.createGain();
  drums.gain.value = 0.9;
  drums.connect(lid);
  const padSend = ctx.createGain();
  padSend.gain.value = 0.5;
  duck.connect(padSend).connect(hall);
  const lead = ctx.createGain();
  lead.gain.value = 0.92;
  lead.connect(master);

  const noise = noiseBuffer(ctx, 2, 5);
  let crackle = null;
  const crackleGain = ctx.createGain();
  crackleGain.gain.value = 0;
  crackleGain.connect(master);

  function startCrackle(t, level = 0.16) {
    if (!crackle) {
      crackle = ctx.createBufferSource();
      crackle.buffer = crackleBuffer(ctx);
      crackle.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 900;
      crackle.connect(hp).connect(crackleGain);
      crackle.start(t);
    }
    crackleGain.gain.setTargetAtTime(level, t, 0.4);
  }
  const fadeCrackle = (t, level = 0) => crackleGain.gain.setTargetAtTime(level, t, 0.5);

  /* ---------- voices ---------- */
  function osc(type, freq, t0, t1, detune = 0) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    o.start(t0);
    o.stop(t1);
    return o;
  }

  function pad(chord, t, len, { level = 0.05, open = 900, lift = 0 } = {}) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(open * 0.55, t);
    f.frequency.linearRampToValueAtTime(open, t + len * 0.55);
    f.frequency.linearRampToValueAtTime(open * 0.6, t + len + 1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + Math.min(0.7, len * 0.35));
    g.gain.setValueAtTime(level, t + len * 0.86);
    g.gain.exponentialRampToValueAtTime(0.0004, t + len + 1.5);
    f.connect(g).connect(duck);
    const end = t + len + 1.6;
    chord.pad.forEach((m, i) => {
      const freq = hz(m + (lift && i > 1 ? 12 : 0));
      osc('sawtooth', freq, t, end, -7 + i).connect(f);
      osc('sawtooth', freq, t, end, 7 - i).connect(f);
      if (i % 2 === 0) osc('triangle', freq, t, end).connect(f);
    });
  }

  function bass(midi, t, len, level = 0.34) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.018);
    g.gain.setTargetAtTime(level * 0.66, t + 0.05, 0.16);
    g.gain.setTargetAtTime(0, t + len * 0.86, 0.05);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(620, t);
    f.frequency.exponentialRampToValueAtTime(170, t + 0.32);
    f.connect(g).connect(duck);
    const end = t + len + 0.3;
    osc('sine', hz(midi), t, end).connect(g);
    const s = osc('sawtooth', hz(midi), t, end, 4);
    const sg = ctx.createGain();
    sg.gain.value = 0.42;
    s.connect(sg).connect(f);
  }

  function kick(t, level = 0.85) {
    const o = osc('sine', 150, t, t + 0.5);
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(43, t + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.44);
    o.connect(g).connect(drums);
    // Everything sustained bows out of the way, then comes back.
    duck.gain.setValueAtTime(1, t);
    duck.gain.linearRampToValueAtTime(0.42, t + 0.016);
    duck.gain.linearRampToValueAtTime(1, t + 0.3);
  }

  function noiseHit(t, { type = 'highpass', freq = 7000, q = 0.7, decay = 0.05, level = 0.2, offset = 0, send = 0, pan = 0 }) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0006, t + decay);
    s.connect(f).connect(g);
    let out = g;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      out = p;
    }
    out.connect(drums);
    if (send) {
      const sg = ctx.createGain();
      sg.gain.value = send;
      out.connect(sg).connect(hall);
    }
    s.start(t, offset % 1.8, decay + 0.03);
  }

  /** Diamond on lacquer: a struck-glass FM bell. */
  function bell(n, t, part) {
    const f0 = hz(n.midi);
    const len = 0.5 + (1 - n.bright) * 1.3;
    const end = t + len + 0.1;
    const out = ctx.createGain();
    const lv = 0.16 * (0.45 + 0.55 * n.velocity) * (1.12 - 0.4 * n.tone);
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(lv, t + 0.004);
    out.gain.exponentialRampToValueAtTime(0.0005, t + len);
    const car = osc('sine', f0, t, end);
    const mod = osc('sine', f0 * 3.003, t, end);
    const idx = ctx.createGain();
    const depth = f0 * (0.5 + 2.7 * n.bright * n.velocity);
    idx.gain.setValueAtTime(depth, t);
    idx.gain.exponentialRampToValueAtTime(f0 * 0.02 + 0.01, t + len * 0.5);
    mod.connect(idx).connect(car.frequency);
    car.connect(out);
    const body = osc('triangle', f0, t, end, 3);
    const bg = ctx.createGain();
    bg.gain.value = 0.34;
    body.connect(bg).connect(out);

    let bus = out;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.8, Math.min(0.8, n.pan));
      out.connect(p);
      bus = p;
    }
    bus.connect(lead);
    const echo = ctx.createGain();
    echo.gain.value = 0.34;
    bus.connect(echo).connect(echoIn);
    const wet = ctx.createGain();
    wet.gain.value = part === 'drop' || part === 'release' ? 0.7 : 0.42;
    bus.connect(wet).connect(hall);

    // From the third part on the lead grows an octave and some width.
    if (part === 'lift' || part === 'flood') {
      const hi = osc('sine', f0 * 2, t, end, -4);
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(lv * 0.36, t);
      hg.gain.exponentialRampToValueAtTime(0.0004, t + len * 0.6);
      hi.connect(hg).connect(bus === out ? lead : bus);
    }
    if (part === 'flood') {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = 3;
      f.frequency.setValueAtTime(700 + 3600 * n.bright, t);
      f.frequency.exponentialRampToValueAtTime(420, t + 0.34);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.055 * n.velocity, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0004, t + 0.42);
      osc('sawtooth', f0 / 2, t, t + 0.45, -9).connect(f);
      osc('sawtooth', f0 / 2, t, t + 0.45, 9).connect(f);
      f.connect(g).connect(lead);
      g.connect(echo);
    }
  }

  /* A continuous tone that glides under the hand, so there is a direct line
     from finger to sound between the struck notes. */
  let voice = null;
  function startVoice(t, until) {
    const a = ctx.createOscillator();
    const b = ctx.createOscillator();
    a.type = 'triangle';
    b.type = 'sine';
    b.detune.value = 6;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.value = 0;
    a.connect(f);
    b.connect(f);
    f.connect(g);
    g.connect(lead);
    const wet = ctx.createGain();
    wet.gain.value = 0.8;
    g.connect(wet).connect(hall);
    a.start(t);
    b.start(t);
    if (until) { a.stop(until); b.stop(until); }
    voice = { a, b, f, g };
  }
  function stopVoice(t) {
    if (!voice) return;
    voice.g.gain.setTargetAtTime(0, t, 0.08);
    voice.a.stop(t + 0.6);
    voice.b.stop(t + 0.6);
    voice = null;
  }

  function riser(t, len, level = 0.12) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.1;
    f.frequency.setValueAtTime(240, t);
    f.frequency.exponentialRampToValueAtTime(6200, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, t);
    g.gain.exponentialRampToValueAtTime(level, t + len * 0.96);
    g.gain.linearRampToValueAtTime(0, t + len);
    s.connect(f).connect(g).connect(master);
    g.connect(hall);
    s.start(t);
    s.stop(t + len + 0.02);
  }

  function impact(t, level = 1) {
    const o = osc('sine', 95, t, t + 2.6);
    o.frequency.setValueAtTime(95, t);
    o.frequency.exponentialRampToValueAtTime(29, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.95 * level, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
    o.connect(g).connect(master);
    noiseHit(t, { type: 'lowpass', freq: 1500, decay: 0.9, level: 0.34 * level, send: 0.8 });
    noiseHit(t, { type: 'highpass', freq: 5200, decay: 1.8, level: 0.08 * level, send: 0.9, offset: 0.7 });
  }

  /* ---------- the arrangement ---------- */
  const partOf = (bar) => (bar >= PARTS.release ? 'release' : bar >= PARTS.flood ? 'flood' : bar >= PARTS.lift ? 'lift' : bar >= PARTS.pulse ? 'pulse' : 'drop');
  const LID_SHUT = 380;
  let lidOpen = null;

  /** Schedule one sixteenth. `g` is the gesture so far; step i must be filled in. */
  function step(g, i, t) {
    const bar = Math.floor(i / 16);
    const s = i % 16;
    const part = partOf(bar);
    const chord = CHORDS[bar];
    const barLen = STEP * 16;

    if (i === 0) {
      startCrackle(t, 0.13);
      startVoice(t, ctx.length ? DURATION + t + 0.5 : 0);
    }

    // Needle in: the whole room opens. Needle out: it shuts to a murmur.
    if (lidOpen !== g.pen[i]) {
      lidOpen = g.pen[i];
      const top = { drop: 2600, pulse: 5200, lift: 9000, flood: 15000, release: 5200 }[part];
      lid.frequency.setTargetAtTime(lidOpen ? top : LID_SHUT, t, lidOpen ? 0.05 : 0.11);
    } else if (lidOpen && s === 0) {
      lid.frequency.setTargetAtTime({ drop: 2600, pulse: 5200, lift: 9000, flood: 15000, release: 5200 }[part], t, 0.5);
    }

    if (s === 0) {
      pad(chord, t, barLen, {
        level: { drop: 0.03, pulse: 0.034, lift: 0.036, flood: 0.046, release: 0.034 }[part],
        open: { drop: 640, pulse: 950, lift: 1500, flood: 3100, release: 800 }[part],
        lift: part === 'flood',
      });
    }

    if (part === 'pulse' && (s === 0 || s === 10)) bass(chord.root, t, STEP * (s === 0 ? 8 : 5), 0.3);
    if (part === 'lift' && (s === 0 || s === 6 || s === 10 || s === 13)) bass(chord.root + (s === 13 ? 12 : 0), t, STEP * 3, 0.3);
    if (part === 'flood' && s % 2 === 0) bass(chord.root + (s % 8 === 6 ? 12 : 0), t, STEP * 1.8, 0.33);
    if (part === 'release' && s === 0) bass(chord.root, t, barLen * 0.8, 0.3);

    const thump = kickAt(i);
    if (thump) kick(t, thump);
    if (part === 'lift' || part === 'flood') {
      if (s === 4 || s === 12) {
        noiseHit(t, { type: 'bandpass', freq: 1750, q: 0.8, decay: 0.19, level: 0.42, send: 0.34, offset: 0.3 });
        noiseHit(t, { type: 'highpass', freq: 4200, decay: 0.1, level: 0.12, offset: 0.9 });
      }
      const swing = s % 2 ? STEP * 0.1 : 0;
      if (s % 2 === 0 || part === 'flood') {
        noiseHit(t + swing, { freq: 8200, decay: s % 4 === 2 ? 0.11 : 0.035, level: s % 4 === 2 ? 0.13 : 0.06, offset: (i * 0.137) % 1.7, pan: s % 4 === 0 ? -0.3 : 0.3 });
      }
    } else if (part === 'pulse' && s % 4 === 2) {
      noiseHit(t, { freq: 9000, decay: 0.04, level: 0.045, offset: (i * 0.211) % 1.7, pan: 0.25 });
    }
    // One bar of roll into the big part.
    if (bar === PARTS.flood - 1 && s >= 8) noiseHit(t, { type: 'bandpass', freq: 900 + s * 160, decay: 0.09, level: 0.04 + (s - 8) * 0.028, send: 0.2, offset: s * 0.07 });
    if (bar === PARTS.flood - 1 && s === 0) riser(t, barLen, 0.1);
    if (bar === PARTS.lift - 1 && s === 8) riser(t, barLen / 2, 0.05);
    if (bar === PARTS.flood && s === 0) impact(t, 0.62);
    if (bar === PARTS.release && s === 0) impact(t, 0.36);

    const n = noteAt(g, i);
    if (n) bell(n, t, part);
    if (voice) {
      const x = g.x[i];
      voice.a.frequency.setTargetAtTime(hz(50 + x * 26), t, 0.07);
      voice.b.frequency.setTargetAtTime(hz(50 + x * 26) * 2, t, 0.07);
      voice.f.frequency.setTargetAtTime(500 + g.y[i] * 2600, t, 0.07);
      voice.g.gain.setTargetAtTime(g.pen[i] ? 0.021 + 0.016 * g.y[i] : 0, t, g.pen[i] ? 0.06 : 0.09);
    }
  }

  /** Needle meets lacquer. */
  function touchdown(t) {
    const o = osc('sine', 78, t, t + 0.7);
    o.frequency.setValueAtTime(78, t);
    o.frequency.exponentialRampToValueAtTime(32, t + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.7, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(g).connect(master);
    noiseHit(t, { type: 'bandpass', freq: 2300, q: 0.6, decay: 0.05, level: 0.5, send: 0.5 });
  }

  function dive(t, len) {
    riser(t, len, 0.09);
    startCrackle(t, 0.05);
  }

  /** The whole disc coming into view. */
  function reveal(t) {
    impact(t, 1);
    lid.frequency.cancelScheduledValues(t);
    lid.frequency.setTargetAtTime(9000, t, 0.03);
    lidOpen = null;
    pad(HOME_CHORD, t, 5.2, { level: 0.052, open: 3600 });
    bass(26, t, 4.6, 0.36);
    [62, 69, 74, 78, 81, 86, 90].forEach((m, i) => {
      bell({ midi: m, tone: i / 7, velocity: 0.8, bright: 0.5, pan: (i % 2 ? 1 : -1) * (0.2 + i * 0.08) }, t + 0.05 + i * 0.085, 'release');
    });
  }

  function settle(t) {
    stopVoice(t);
    fadeCrackle(t, 0.03);
    lid.frequency.setTargetAtTime(LID_SHUT, t, 0.2);
    lidOpen = null;
  }

  /** Let the last sounds ring out, then drop the graph. */
  function dispose(after = 6) {
    const t = ctx.currentTime;
    stopVoice(t);
    fadeCrackle(t, 0);
    setTimeout(() => {
      try { crackle?.stop(); } catch { /* already stopped */ }
      ceiling.disconnect();
    }, after * 1000);
  }

  return { step, touchdown, dive, reveal, riser, settle, startCrackle, fadeCrackle, dispose, master };
}

export const TAIL = 3.2;

/** Turn a gesture into finished audio. */
export async function renderRecord(gesture, sampleRate = 44100, ready = async () => {}) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC) return null;
  const ctx = new OAC(2, Math.ceil((DURATION + TAIL) * sampleRate), sampleRate);
  const synth = createSynth(ctx, ctx.destination);
  const bar = (b) => { for (let i = b * 16; i < Math.min(STEPS, b * 16 + 16); i++) synth.step(gesture, i, i * STEP); };
  await ready(ctx.suspend ? 0 : BARS - 1);
  bar(0);
  if (ctx.suspend && ctx.resume) {
    // Hand the notes over a bar at a time: a graph holding all of them at once
    // renders several times slower.
    for (let b = 1; b < BARS; b++) {
      ctx.suspend(b * 16 * STEP - 0.12).then(async () => {
        await ready(b);
        bar(b);
        if (b === BARS - 1) synth.settle(DURATION);
        ctx.resume();
      });
    }
  } else {
    for (let b = 1; b < BARS; b++) bar(b);
    synth.settle(DURATION);
  }
  // Older Safari only has the event, not the promise.
  return new Promise((resolve, reject) => {
    ctx.oncomplete = (e) => resolve(e.renderedBuffer);
    const p = ctx.startRendering();
    if (p && p.then) p.then(resolve, reject);
  });
}

/** 16-bit stereo WAV, so the song can leave the browser. */
export function toWav(buffer) {
  const ch = [buffer.getChannelData(0), buffer.getChannelData(Math.min(1, buffer.numberOfChannels - 1))];
  const n = buffer.length;
  const out = new DataView(new ArrayBuffer(44 + n * 4));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
  out.setUint32(24, buffer.sampleRate, true); out.setUint32(28, buffer.sampleRate * 4, true);
  out.setUint16(32, 4, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, n * 4, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 2; c++) {
      const v = Math.max(-1, Math.min(1, ch[c][i]));
      out.setInt16(o, v < 0 ? v * 32768 : v * 32767, true);
      o += 2;
    }
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
}
