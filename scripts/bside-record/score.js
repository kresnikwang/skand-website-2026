/**
 * B-side record: the score, the spiral and the gesture.
 *
 * Pure data and maths, no DOM, no audio, no WebGL. Everything the page shows or
 * plays is a function of one small thing, the gesture: where the hand was on
 * each sixteenth note, and whether it was pressing. The song, the groove on the
 * disc, the title and the share link are all derived from it, which is why a
 * link can carry a whole record without a server.
 */

export const BPM = 88;
export const STEP = 60 / BPM / 4;            // one sixteenth, in seconds
export const BARS = 18;
export const STEPS = BARS * 16;
export const DURATION = STEPS * STEP;        // about 49 s

/** Where each part of the song starts, in bars. */
export const PARTS = { drop: 0, pulse: 4, lift: 8, flood: 12, release: 16 };

export const barAt = (t) => t / (STEP * 16);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/* ------------------------------------------------------------------ */
/* The spiral. Units: one unit is roughly one groove-width; the disc is  */
/* 100 units in radius. `T` is distance along the spiral in turns.       */
/* ------------------------------------------------------------------ */

export const DISC = {
  R: 100,          // edge of the disc
  R0: 92,          // where the groove starts
  PITCH: 11,       // distance between one winding and the next
  TURNS: 4.5,
  WANDER: 0.4,     // how far the hand can push the groove, in pitches
  LABEL: 31,
};

export const radiusAt = (T) => DISC.R0 - DISC.PITCH * T;

/** Relative flying speed over the song: it leans in, then lets go. */
function pace(t) {
  const b = barAt(t);
  return 0.74 + 0.2 * smooth(2.5, 5, b) + 0.2 * smooth(7, 9, b) + 0.3 * smooth(11, 13, b) - 0.62 * smooth(15.6, 17.6, b);
}

const PATH_N = 4096;
const pathT = new Float32Array(PATH_N + 1);
(function buildPath() {
  const dt = DURATION / PATH_N;
  const run = (c) => {
    let T = 0;
    for (let i = 0; i <= PATH_N; i++) {
      pathT[i] = T;
      // Too fast: stop before the spiral runs through the centre and wraps.
      if (T > DISC.TURNS + 0.5) return T;
      T += (c * pace((i + 0.5) * dt) * dt) / (2 * Math.PI * radiusAt(T));
    }
    return pathT[PATH_N];
  };
  // Solve for the speed that lands exactly on the last turn.
  let lo = 5;
  let hi = 120;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (run(mid) < DISC.TURNS) lo = mid; else hi = mid;
  }
  run((lo + hi) / 2);
  pathT[PATH_N] = DISC.TURNS;
})();

/** Song time to turns. */
export function turnsAt(t) {
  const f = clamp(t / DURATION) * PATH_N;
  const i = Math.min(PATH_N - 1, Math.floor(f));
  return pathT[i] + (pathT[i + 1] - pathT[i]) * (f - i);
}

/** Turns back to song time. */
export function timeAt(T) {
  if (T <= 0) return 0;
  if (T >= DISC.TURNS) return DURATION;
  let lo = 0;
  let hi = PATH_N;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (pathT[m] <= T) lo = m; else hi = m;
  }
  return ((lo + (T - pathT[lo]) / Math.max(1e-9, pathT[hi] - pathT[lo])) / PATH_N) * DURATION;
}

/* ------------------------------------------------------------------ */
/* Gesture: x and y in 0..1, pen is 1 while pressing.                    */
/* ------------------------------------------------------------------ */

export function emptyGesture() {
  return {
    x: new Float32Array(STEPS).fill(0.5),
    y: new Float32Array(STEPS).fill(0.4),
    pen: new Uint8Array(STEPS),
    at: 0,
  };
}

/** Snap to the precision the share link stores, so both sound the same. */
export const quantise = (x, y) => [Math.round(clamp(x) * 63) / 63, Math.round(clamp(y) * 31) / 31];

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 12 bits a step is exactly two URL-safe characters. */
export function encodeGesture(g) {
  let s = '';
  for (let i = 0; i < STEPS; i++) {
    const v = (Math.round(g.x[i] * 63) << 6) | (Math.round(g.y[i] * 31) << 1) | (g.pen[i] ? 1 : 0);
    s += B64[v >> 6] + B64[v & 63];
  }
  const minutes = Math.max(0, Math.round((g.at || Date.now()) / 60000));
  return `1.${minutes.toString(36)}.${s}`;
}

export function decodeGesture(code) {
  if (typeof code !== 'string') return null;
  const m = /^1\.([0-9a-z]{1,8})\.([A-Za-z0-9_-]+)$/.exec(code);
  if (!m || m[2].length !== STEPS * 2) return null;
  const g = emptyGesture();
  g.at = parseInt(m[1], 36) * 60000;
  // Outside the range Date can format, treat the stamp as missing.
  if (!Number.isFinite(g.at) || g.at > 8.64e15) g.at = 0;
  for (let i = 0; i < STEPS; i++) {
    const v = (B64.indexOf(m[2][i * 2]) << 6) | B64.indexOf(m[2][i * 2 + 1]);
    g.x[i] = (v >> 6) / 63;
    g.y[i] = ((v >> 1) & 31) / 31;
    g.pen[i] = v & 1;
  }
  return g;
}

/* ------------------------------------------------------------------ */
/* Harmony. D major, and a lead that only ever picks from D pentatonic,  */
/* so there is no wrong place to put your hand.                          */
/* ------------------------------------------------------------------ */

const Bm9 = { root: 35, pad: [54, 57, 61, 62, 66] };
const Gmaj9 = { root: 31, pad: [50, 57, 59, 62, 66] };
const DoverFs = { root: 30, pad: [50, 57, 62, 64, 69] };
const Asus = { root: 33, pad: [52, 57, 59, 62, 64] };
const A6 = { root: 33, pad: [52, 57, 61, 64, 66] };
const D9 = { root: 38, pad: [50, 57, 62, 64, 66, 69] };

export const CHORDS = [
  Bm9, Gmaj9, DoverFs, Asus,
  Bm9, Gmaj9, DoverFs, Asus,
  Bm9, Gmaj9, DoverFs, A6,
  Gmaj9, A6, Bm9, DoverFs,
  Gmaj9, Asus,
];
export const HOME_CHORD = D9;

const LEAD = [57, 59, 62, 64, 66, 69, 71, 74, 76, 78, 81, 83, 86, 88, 90, 93];
const WEAVE = [0, 2, 1, 3, 0, 2, 4, 1];

/**
 * What the hand plays on step i. Left to right is pitch; height is how busy and
 * how bright. A still hand gets a gentle pattern around where it rests, so
 * holding on is already music and moving is what shapes it.
 */
export function noteAt(g, i) {
  if (!g.pen[i]) return null;
  const x = g.x[i];
  const y = g.y[i];
  const moved = i > 0 && g.pen[i - 1] ? Math.abs(x - g.x[i - 1]) + 0.5 * Math.abs(y - g.y[i - 1]) : 0;
  const first = i === 0 || !g.pen[i - 1];
  const every = y > 0.66 ? 1 : y > 0.3 ? 2 : 4;
  if (!first && i % every !== 0 && moved < 0.07) return null;
  const idx = clamp(Math.round(x * 12) + WEAVE[i % 8], 0, LEAD.length - 1);
  const accent = i % 4 === 0 ? 0.18 : 0;
  return {
    midi: LEAD[idx],
    tone: idx / (LEAD.length - 1),
    velocity: clamp(0.5 + accent + Math.min(0.32, moved * 2.4), 0, 1),
    bright: y,
    pan: (x - 0.5) * 1.5,
  };
}

/** How hard the kick lands on step i, 0 for none. Heard and seen from here. */
export function kickAt(i) {
  const bar = Math.floor(i / 16);
  const s = i % 16;
  if (bar >= PARTS.release) return 0;
  if (bar >= PARTS.flood) return s === 14 ? 0.5 : s % 4 === 0 ? 0.92 : 0;
  if (bar >= PARTS.lift) return s === 0 || s === 7 || s === 10 ? 0.8 : 0;
  if (bar >= PARTS.pulse) return s === 0 || s === 10 ? 0.72 : 0;
  return 0;
}

/* ------------------------------------------------------------------ */
/* Naming the record after how it was made.                              */
/* ------------------------------------------------------------------ */

export function describeGesture(g) {
  let on = 0;
  let travel = 0;
  let height = 0;
  let side = 0;
  let lifts = 0;
  for (let i = 0; i < STEPS; i++) {
    if (!g.pen[i]) { if (i && g.pen[i - 1]) lifts++; continue; }
    on++;
    height += g.y[i];
    side += g.x[i];
    if (i && g.pen[i - 1]) travel += Math.abs(g.x[i] - g.x[i - 1]) + Math.abs(g.y[i] - g.y[i - 1]);
  }
  const share = on / STEPS;
  const speed = on ? travel / on : 0;
  height = on ? height / on : 0;
  side = on ? side / on : 0.5;
  let key;
  if (share < 0.02) key = 'silence';
  else if (share < 0.4) key = 'mostlySilence';
  else if (lifts > 22) key = 'morse';
  else if (speed > 0.13) key = 'restless';
  else if (speed < 0.012) key = 'still';
  else if (height > 0.72) key = 'high';
  else if (height < 0.24) key = 'low';
  else if (side < 0.34) key = 'left';
  else if (side > 0.66) key = 'right';
  else if (speed > 0.06) key = 'longWay';
  else key = 'patient';
  return { key, share, speed, height, side, lifts };
}

/* ------------------------------------------------------------------ */
/* The cut: the gesture laid along the spiral, ready to be a texture.    */
/* Row 0: offset, slope, pen, tone.  Row 1: energy, unused...            */
/* ------------------------------------------------------------------ */

export const CUT_W = 4096;

export function createCut() {
  const offset = new Float32Array(CUT_W);
  const data = new Float32Array(CUT_W * 2 * 4);
  let ripplePhase = 0;
  let envelope = 0;
  let tone = 0.4;
  let filled = 0;       // how many columns have been cut so far

  const colOf = (T) => (T / DISC.TURNS) * (CUT_W - 1);

  function clear() {
    offset.fill(0);
    data.fill(0);
    ripplePhase = 0;
    envelope = 0;
    tone = 0.4;
    filled = 0;
  }

  /** A note was struck: the groove will shake at its pitch from here on. */
  function strike(n) {
    envelope = Math.max(envelope, n.velocity);
    tone = n.tone;
  }

  /**
   * Cut forward to T with the needle moving from its last state to this one.
   * dt is song time for the whole advance, used for the ripple decay.
   */
  let lastX = 0.5;
  let lastPen = 0;
  function advance(T, x, pen, dt) {
    const end = Math.min(CUT_W - 1, Math.floor(colOf(T)));
    const n = end - filled + 1;
    if (n <= 0) { lastPen = pen; return; }
    const unitsPerCol = (2 * Math.PI * radiusAt(T) * DISC.TURNS) / CUT_W;
    const from = filled;
    for (let c = 0; c < n; c++) {
      const i = from + c;
      const f = (c + 1) / n;
      const px = lastX + (x - lastX) * f;
      const pp = lastPen + (pen - lastPen) * f;
      envelope *= Math.exp((-3.6 * dt) / n);
      // Higher notes shake faster: a groove really is the shape of its sound.
      const wavelength = 9 - 6.2 * tone;
      ripplePhase += (2 * Math.PI * unitsPerCol) / wavelength;
      const ripple = Math.sin(ripplePhase) * envelope * pp * 0.026;
      offset[i] = -(px - 0.5) * 2 * DISC.WANDER + ripple;
      data[i * 4] = offset[i];
      data[i * 4 + 2] = pp;
      data[i * 4 + 3] = tone;
      data[(CUT_W + i) * 4] = envelope * pp;
      data[(CUT_W + i) * 4 + 1] = pp;
    }
    // Repeat the last column twice more, so filtering never reaches into nothing.
    for (let i = end + 1; i <= Math.min(CUT_W - 1, end + 2); i++) {
      offset[i] = offset[end];
      for (const row of [0, CUT_W]) data.copyWithin((row + i) * 4, (row + end) * 4, (row + end) * 4 + 4);
    }
    filled = end + 1;
    lastX = x;
    lastPen = pen;
    slope(Math.max(0, from - 2), end);
  }

  function slope(a, b) {
    const perTurn = CUT_W / DISC.TURNS;
    for (let i = a; i <= b; i++) {
      const p = Math.max(0, i - 1);
      const q = Math.min(filled - 1, i + 1);
      data[i * 4 + 1] = q > p ? ((offset[q] - offset[p]) / (q - p)) * perTurn : 0;
    }
  }

  /** Lay down a whole gesture at once, for replays and shared records. */
  function fromGesture(g) {
    clear();
    lastX = g.x[0];
    lastPen = 0;
    const sub = 6;
    for (let i = 0; i < STEPS; i++) {
      const n = noteAt(g, i);
      if (n) strike(n);
      const a = g.x[Math.max(0, i - 1)];
      const b = g.x[i];
      const c = g.x[Math.min(STEPS - 1, i + 1)];
      const d = g.x[Math.min(STEPS - 1, i + 2)];
      for (let s = 1; s <= sub; s++) {
        const u = s / sub;
        const x = 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u);
        const pen = g.pen[i] ? Math.min(1, lastPen + 0.4) : Math.max(0, lastPen - 0.4);
        advance(turnsAt((i + u) * STEP), clamp(x), pen, STEP / sub);
      }
    }
    settle();
  }

  function begin(x) { clear(); lastX = x; lastPen = 0; }

  /**
   * Once the cut is over, let the fine lines around every silence run out to
   * points, the way ridges end in a fingerprint, instead of stopping dead.
   */
  function settle() {
    let now = Float32Array.from({ length: CUT_W }, (_, i) => data[i * 4 + 2]);
    for (const reach of [26, 13]) {
      const next = new Float32Array(CUT_W);
      let sum = 0;
      for (let i = -reach; i < CUT_W; i++) {
        sum += (now[i + reach] || 0) - (now[i - reach - 1] || 0);
        if (i >= 0) next[i] = sum / (2 * reach + 1);
      }
      now = next;
    }
    for (let i = 0; i < CUT_W; i++) data[(CUT_W + i) * 4 + 1] = clamp(now[i]);
  }

  return {
    data,
    clear,
    begin,
    strike,
    advance,
    fromGesture,
    settle,
    /** Offset at T, in pitches, for placing the diamond on the groove. */
    offsetAt(T) {
      // Never past the last column cut: beyond it there is nothing yet.
      const f = clamp(colOf(T), 0, Math.max(0, filled - 1));
      const i = Math.floor(f);
      const j = Math.min(i + 1, Math.max(0, filled - 1));
      return offset[i] + (offset[j] - offset[i]) * (f - i);
    },
    penAt(T) { return data[Math.round(clamp(colOf(T), 0, CUT_W - 1)) * 4 + 2]; },
    energyAt(T) { return data[(CUT_W + Math.round(clamp(colOf(T), 0, CUT_W - 1))) * 4]; },
  };
}
