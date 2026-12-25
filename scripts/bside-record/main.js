/**
 * B-side record: the director.
 *
 * Five scenes, one camera move that never cuts:
 *   blank → dive → cut → lift → play
 * plus `platter`, where a finished record (yours, or one somebody sent) is
 * already waiting. This file owns input, the clock, the camera and the words;
 * the sound is synth.js and the picture is world.js.
 */

import { Matrix4, Quaternion, Raycaster, Vector2, Vector3, Plane } from '../../play/vendor/three/three.module.min.js';
import {
  STEP, STEPS, DURATION, DISC, PARTS,
  barAt, turnsAt, timeAt, radiusAt, emptyGesture, quantise, encodeGesture, decodeGesture,
  noteAt, kickAt, describeGesture, createCut,
} from './score.js?v=1';
import { createSynth, renderRecord, toWav } from './synth.js?v=1';
import { createTurntable } from './turntable.js?v=1';
import { createWorld } from './world.js?v=1';
import { drawCover } from './cover.js?v=1';
import { COPY, formatDate } from './copy.js?v=1';

/* ---------- helpers ---------- */
const TAU = Math.PI * 2;
const $ = (id) => document.getElementById(id);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const inOut = (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2);
const follow = (rate, dt) => 1 - Math.exp(-rate * dt);

/* ---------- environment ---------- */
const params = new URLSearchParams(location.search);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let lang = params.get('lang') || store.get('skand-lang') || 'en';
if (lang !== 'zh') lang = 'en';
const T_ = COPY[lang];
document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
document.title = T_.docTitle;

const calmQuery = matchMedia('(prefers-reduced-motion: reduce)');
let calm = calmQuery.matches;
calmQuery.addEventListener?.('change', (e) => { calm = e.matches; });
const inWeChat = /MicroMessenger/i.test(navigator.userAgent);

const small = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
const tier = small
  ? { maxRatio: 1.6, msaa: 0, bloomLevels: 5, patch: 190, label: 1024, gemSides: 6, gemBounces: 4, sparks: 500, dust: 220 }
  : { maxRatio: 1.75, msaa: 4, bloomLevels: 6, patch: 320, label: 2048, gemSides: 8, gemBounces: 5, sparks: 1400, dust: 520 };

/* ---------- dom ---------- */
const root = document.documentElement;
const canvas = $('stage');
const ui = {
  title: $('title'), body: $('body'), note: $('note'), hint: $('hint'), actions: $('actions'), foot: $('foot'),
  start: $('start'), play: $('play'), own: $('own'), send: $('send'), cover: $('cover'), audio: $('audio'), again: $('again'),
  lift: $('lift'), sound: $('sound'), back: $('back'), toys: $('toys'), status: $('status'), sent: $('sent'),
  dialog: $('coverDialog'), dialogTitle: $('coverTitle'), dialogHint: $('coverHint'), dialogImg: $('coverImg'), dialogGet: $('coverGet'), dialogClose: $('coverClose'),
};
const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };
const say = (s) => { ui.status.textContent = s; };

/* ---------- state ---------- */
let scene = 'blank';
let sceneAge = 0;
let time = 0;                 // seconds since load, for idle motion
let world = null;
const cut = createCut();
let gesture = emptyGesture();
let title = '';
let mine = false;             // whether the record on the platter was cut here
let logo = null;

const hand = { x: 0.5, y: 0.42, down: false, latched: false, tapAt: 0, key: false, seen: false };
const keys = new Set();
const needle = { x: 0.5, y: 0.42, vx: 0, vy: 0, pen: 0 };
let song = 0;                 // song position in seconds while cutting
let begun = false;            // false while the needle waits for a first press
let nextStep = 0;
let queue = [];               // struck notes waiting for their moment
let kickAge = 9;
let kickAmp = 0;
let kickStep = -1;
let heat = 0;
let camOff = 0;
let camRoll = 0;
let heldFor = 0;
let releasedFor = 0;
let hintStage = 0;

/* ---------- audio ---------- */
const audio = { ctx: null, out: null, synth: null, t0: 0, live: false, muted: false };
let table = null;
let rendered = null;          // promise of the finished AudioBuffer
let silentPos = 0;            // playback clock when there is no sound at all
let playing = false;

function openAudio() {
  if (!audio.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      audio.ctx = new AC({ latencyHint: 'interactive' });
      audio.out = audio.ctx.createGain();
      audio.out.gain.value = audio.muted ? 0 : 1;
      audio.out.connect(audio.ctx.destination);
    } catch { audio.ctx = null; return; }
  }
  if (audio.ctx.state !== 'running') audio.ctx.resume().catch(() => {});
}
const audioRunning = () => Boolean(audio.ctx && audio.ctx.state === 'running');

function setMuted(m) {
  audio.muted = m;
  if (audio.ctx) audio.out.gain.setTargetAtTime(m ? 0 : 1, audio.ctx.currentTime, 0.02);
  setText(ui.sound, m ? T_.soundOff : T_.soundOn);
  ui.sound.setAttribute('aria-pressed', String(!m));
}

/* ------------------------------------------------------------------ */
/* Words                                                                 */
/* ------------------------------------------------------------------ */

const BUTTONS = ['start', 'play', 'own', 'send', 'cover', 'audio', 'again'];
function show(names, main = names[0]) {
  BUTTONS.forEach((n) => {
    ui[n].hidden = !names.includes(n);
    ui[n].className = n === main ? 'solid' : 'line';
  });
}

function label() {
  const cutYet = scene === 'play' || scene === 'platter' || scene === 'lift';
  const date = formatDate(gesture.at, lang);
  const stamp = cutYet && gesture.at ? new Date(gesture.at).toISOString().slice(0, 10).replaceAll('-', '.') : '';
  world.drawLabel({
    logo,
    side: T_.side,
    title: cutYet ? title : '',
    date: cutYet ? date : '',
    etch: cutYet ? `${T_.etch}  ${stamp}  1/1` : 'SKAND',
  });
}

function setScene(next) {
  scene = next;
  sceneAge = 0;
  root.dataset.scene = next;
  ui.lift.hidden = next !== 'cut';
  ui.back.hidden = next === 'cut' || next === 'dive' || next === 'lift';
  ui.foot.hidden = !(next === 'play' || next === 'platter');
}

function wordsBlank() {
  setText(ui.title, T_.blankTitle);
  setText(ui.body, T_.blankBody);
  setText(ui.note, '');
  ui.start.disabled = false;
  setText(ui.start, T_.start);
  show(['start']);
}

function wordsPlatter() {
  const date = formatDate(gesture.at, lang);
  setText(ui.title, mine ? T_.backTitle : T_.guestTitle);
  setText(ui.body, mine ? T_.backBody(date, title) : T_.guestBody(date, title));
  setText(ui.note, '');
  setText(ui.play, T_.play);
  setText(ui.own, mine ? T_.fresh : T_.own);
  show(['play', 'own']);
}

function wordsPlay() {
  const date = formatDate(gesture.at, lang);
  const silent = describeGesture(gesture).key === 'silence';
  setText(ui.title, title);
  const line = mine ? (silent ? T_.silentBody : T_.cutOn) : (silent ? T_.silentGuest : T_.cutOnGuest);
  setText(ui.body, date ? line(date) : T_.cutOnNoDate);
  setText(ui.note, T_.scratch);
  setText(ui.play, T_.pause);
  setText(ui.own, T_.own);
  const save = inWeChat ? ['cover'] : ['cover', 'audio'];
  if (mine) show(['send', 'play', ...save, 'again']);
  else show(['play', 'own', 'cover'], 'own');
}

/* ------------------------------------------------------------------ */
/* Geometry shared with the shaders                                      */
/* ------------------------------------------------------------------ */

const look = () => world.look;
function swell(x, z) {
  const a = look().uSwell.value;
  const t = look().uTime.value;
  return a * (Math.sin(x * 0.047 + t * 0.55) * Math.cos(z * 0.041 - t * 0.43) + 0.45 * Math.sin((x + z) * 0.083 - t * 0.8));
}
/** A point on the spiral; `off` is in pitches towards the centre. */
function onDisc(turns, off, out) {
  const r = radiusAt(turns) - off * DISC.PITCH;
  const a = turns * TAU;
  out.set(Math.cos(a) * r, 0, -Math.sin(a) * r);
  out.y = swell(out.x, out.z);
  return out;
}
const turnsPerUnit = (turns) => 1 / (TAU * Math.max(20, radiusAt(turns)));

/* ------------------------------------------------------------------ */
/* Camera                                                                */
/* ------------------------------------------------------------------ */

const pose = () => ({ pos: new Vector3(), quat: new Quaternion(), fov: 50, sx: 0, sy: 0 });
const P = { from: pose(), chase: pose(), top: pose(), blank: pose(), now: pose() };
const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const upVec = new Vector3();
const m4 = new Matrix4();
const aim = (p, target, up) => p.quat.setFromRotationMatrix(m4.lookAt(p.pos, target, up));
const copyPose = (a, b) => { a.pos.copy(b.pos); a.quat.copy(b.quat); a.fov = b.fov; a.sx = b.sx; a.sy = b.sy; };

const aspect = () => world.size.w / world.size.h;

function blankPose(p) {
  const tall = aspect() < 0.9;
  const a = (tall ? -0.012 : -0.03) * TAU + (calm ? 0 : Math.sin(time * 0.13) * 0.03);
  const d = tall ? 236 : 188;
  p.pos.set(Math.cos(a) * d, (tall ? 74 : 40) + (calm ? 0 : Math.sin(time * 0.17) * 2), -Math.sin(a) * d);
  p.fov = tall ? 40 : 34;
  aim(p, v1.set(30, tall ? 14 : 13, 0), upVec.set(0, 1, 0));
  p.sx = tall ? 0 : -world.size.w * 0.2;
  p.sy = tall ? world.size.h * 0.14 : 0;
}

function chasePose(p, turns, dt) {
  const bar = barAt(song);
  const tall = clamp((1.15 - aspect()) / 0.6);
  const big = smooth(PARTS.lift - 0.6, PARTS.lift + 1, bar) * 0.4 + smooth(PARTS.flood - 0.4, PARTS.flood + 0.6, bar) * 0.6;
  const hush = smooth(PARTS.release - 0.2, PARTS.release + 1.2, bar);
  const back = mix(14, 16.5, tall) + big * 2 * (1 - hush);
  const height = mix(4.7, 6.2, tall) + big * 2.0 * (1 - hush) + (needle.y - 0.5) * 0.8;
  const per = turnsPerUnit(turns);
  onDisc(turns - back * per, camOff * 0.34, p.pos);
  // Ride a smoothed version of the ground, never below it.
  p.pos.y = mix(p.pos.y, onDisc(turns - back * per * 0.4, camOff * 0.34, v3).y, 0.35) + height;
  onDisc(turns + 11 * per, camOff * 0.5, v1);
  v1.y += mix(2.1, 2.5, tall);
  upVec.set(0, 1, 0);
  aim(p, v1, upVec);
  const roll = camRoll * 0.05 + 0.05 * big;
  p.quat.multiply(v2q.setFromAxisAngle(v2.set(0, 0, 1), roll));
  p.fov = mix(52, 74, tall) + big * 9 * (1 - hush);
  p.sx = 0;
  p.sy = 0;
  if (dt) camOff += ((needle.x - 0.5) * -2 * DISC.WANDER - camOff) * follow(3.2, dt);
}
const v2q = new Quaternion();

function topPose(p) {
  const { w, h } = world.size;
  const wide = w / h > 1.05;
  const radius = wide ? Math.min(h * 0.44, w * 0.29) : Math.min(w * 0.44, h * 0.265);
  const cx = wide ? w - Math.max(radius * 1.16, w * 0.33) : w / 2;
  const cy = wide ? h * 0.5 : Math.max(radius + 74, h * 0.335);
  p.fov = 28;
  const H = (100 * h) / (2 * radius * Math.tan((p.fov * Math.PI) / 360));
  const tilt = wide ? 0.13 : 0.08;
  p.pos.set(0, H * Math.cos(tilt), H * Math.sin(tilt));
  aim(p, v1.set(0, 0, 0), upVec.set(0, 0, -1));
  p.sx = w / 2 - cx;
  p.sy = h / 2 - cy;
}

/** Between two poses, with height travelling in octaves so the fall feels even. */
function blend(p, a, b, t, lag = 0) {
  const e = inOut(t);
  const ez = inOut(clamp((t - lag) / (1 - lag)));
  p.pos.lerpVectors(a.pos, b.pos, ez);
  p.pos.y = Math.exp(mix(Math.log(Math.max(0.6, a.pos.y)), Math.log(b.pos.y), e));
  p.quat.slerpQuaternions(a.quat, b.quat, e);
  p.fov = mix(a.fov, b.fov, e);
  p.sx = mix(a.sx, b.sx, e);
  p.sy = mix(a.sy, b.sy, e);
}

function applyPose(p) {
  const cam = world.camera;
  cam.position.copy(p.pos);
  cam.quaternion.copy(p.quat);
  cam.fov = p.fov;
  const { w, h } = world.size;
  if (Math.abs(p.sx) + Math.abs(p.sy) > 0.5) cam.setViewOffset(w, h, p.sx, p.sy, w, h);
  else if (cam.view) cam.clearViewOffset();
  cam.updateProjectionMatrix();
  world.finish.centre.set(0.5 - p.sx / w, 0.5 + p.sy / h);
}

/* ------------------------------------------------------------------ */
/* The diamond                                                           */
/* ------------------------------------------------------------------ */

const gemAxisZ = new Vector3();
const gemAxisX = new Vector3();
const gemUp = new Vector3();
function placeGem(tip, { scale = 1.25, hover = 0, spin = time * 0.5, leanX = 0, leanZ = 0 }) {
  const l = look();
  gemUp.set(leanX, 1, leanZ).normalize();
  gemAxisX.set(Math.cos(spin), 0, Math.sin(spin));
  gemAxisZ.crossVectors(gemAxisX, gemUp).normalize();
  gemAxisX.crossVectors(gemUp, gemAxisZ).normalize();
  l.uGemRot.value.set(
    gemAxisX.x, gemUp.x, gemAxisZ.x,
    gemAxisX.y, gemUp.y, gemAxisZ.y,
    gemAxisX.z, gemUp.z, gemAxisZ.z,
  );
  l.uGemPos.value.copy(tip);
  l.uGemPos.value.y += hover;
  l.uGem.value.copy(l.uGemPos.value);
  l.uGemScale.value = scale;
}

/* ------------------------------------------------------------------ */
/* Scenes                                                                */
/* ------------------------------------------------------------------ */

const DIVE = 3.1;
const CLIMB = 5.6;
const NEEDLE_AT = 0.075;       // where the needle rests on playback, in turns
let liftFrom = DISC.TURNS;     // where along the spiral the cut ended
let shownT = 0;                // playback position on screen, in turns
let revealed = false;

function startDive() {
  if (scene === 'dive' || scene === 'cut' || scene === 'lift') return;
  openAudio();
  const fresh = scene === 'blank';
  if (table) { table.dispose(); table = null; }
  playing = false;
  rendered = null;
  audio.synth?.dispose(0.2);
  audio.synth = audio.ctx ? createSynth(audio.ctx, audio.out) : null;
  gesture = emptyGesture();
  mine = true;
  cut.begin(0.5);
  world.resetCut();
  world.ribbon.clear();
  song = 0;
  nextStep = 0;
  queue = [];
  kickAge = 9;
  kickStep = -1;
  heat = 0;
  camOff = 0;
  heldFor = 0;
  releasedFor = 0;
  hintStage = 0;
  revealed = false;
  liftFrom = DISC.TURNS;
  Object.assign(needle, { x: 0.5, y: 0.42, vx: 0, vy: 0, pen: 0 });
  if (!fresh) { hand.x = 0.5; hand.y = 0.42; }
  copyPose(P.from, P.now);
  markFall();
  setScene('dive');
  label();
  show([]);
  setText(ui.hint, '');
  if (audio.synth) audio.synth.dive(audio.ctx.currentTime + 0.02, calm ? 1.2 : DIVE);
  history.replaceState(null, '', `${location.pathname}?lang=${lang}`);
  say(T_.sayCutting);
}

/** The diamond hangs a hair above the lacquer and waits for a hand. */
function arrive() {
  setScene('cut');
  setText(ui.hint, T_.hold);
  begun = false;
  song = -0.06;
}

/** The first press starts the song. */
function touchdown() {
  begun = true;
  if (audio.ctx) {
    audio.live = audioRunning();
    audio.t0 = audio.ctx.currentTime + 0.06;
    audio.synth?.touchdown(audio.t0);
  }
  world.sparks.emit(small ? 50 : 110, look().uGem.value, song, v1.set(0, 0, 0), 1.2);
  navigator.vibrate?.(18);
}

function endCut() {
  if (scene !== 'cut') return;
  liftFrom = turnsAt(clamp(song, 0, DURATION));
  gesture.at = Date.now();
  title = T_.titles[describeGesture(gesture).key];
  const code = encodeGesture(gesture);
  store.set('skand-bside-record', code);
  history.replaceState(null, '', shareUrl(code));
  copyPose(P.from, P.now);
  setScene('lift');
  setText(ui.hint, '');
  label();
  cut.settle();
  world.syncCut(cut.data, undefined, true);
  hand.latched = false;
  if (!rendered) press();
  settleBars();
  if (audio.synth && audioRunning()) {
    const t = audio.ctx.currentTime;
    audio.synth.settle(t);
    audio.synth.riser(t + 0.4, (calm ? 1.6 : CLIMB) - 0.45, 0.075);
  }
}

function reveal() {
  revealed = true;
  if (audio.synth && audioRunning()) audio.synth.reveal(audio.ctx.currentTime + 0.01);
  navigator.vibrate?.([14, 50, 30]);
}

function toPlay() {
  setScene('play');
  shownT = 0;
  silentPos = 0;
  wordsPlay();
  say(T_.sayDone(title));
  startPlayback(1.6);
}

async function startPlayback(delay = 0) {
  const owner = gesture;
  playing = true;
  setText(ui.play, T_.pause);
  if (!audio.ctx) return;
  if (!table) {
    if (!rendered) rendered = renderRecord(gesture, audio.ctx.sampleRate).catch(() => null);
    setText(ui.note, T_.pressing);
    const [buffer] = await Promise.all([rendered, new Promise((r) => setTimeout(r, delay * 1000))]);
    if (owner !== gesture || scene !== 'play' || !buffer) return;
    const made = await createTurntable(audio.ctx, audio.out, buffer);
    if (owner !== gesture || scene !== 'play') { made.dispose(); return; }
    table = made;
    setText(ui.note, T_.scratch);
  }
  if (playing) table.play();
}

function pausePlayback() {
  playing = false;
  table?.pause();
  setText(ui.play, T_.play);
}

/* ---------- pressing: the finished take, rendered off to one side ---------- */
let waiting = [];
function press() {
  const g = gesture;
  rendered = renderRecord(g, audio.ctx?.sampleRate || 44100, (bar) => new Promise((go) => { waiting.push({ g, bar, go }); settleBars(); }))
    .catch((e) => { console.warn('[b-side] render failed', e); return null; });
}
/** Let the renderer have every bar that can no longer change. */
function settleBars() {
  waiting = waiting.filter(({ g, bar, go }) => {
    const final = g !== gesture || scene !== 'cut' || nextStep >= (bar + 1) * 16;
    if (final) go();
    return !final;
  });
}

/* ---------- one frame of cutting ---------- */
function stepNeedle(dt) {
  if (keys.size) {
    const s = dt * 1.1;
    if (keys.has('ArrowLeft')) hand.x -= s;
    if (keys.has('ArrowRight')) hand.x += s;
    if (keys.has('ArrowUp')) hand.y += s;
    if (keys.has('ArrowDown')) hand.y -= s;
    hand.x = clamp(hand.x);
    hand.y = clamp(hand.y);
  }
  // A critically damped spring: the diamond has weight, but no wobble.
  const w = 12;
  const h = Math.min(dt, 0.034);
  for (const k of ['x', 'y']) {
    const v = `v${k}`;
    const a = w * w * (hand[k] - needle[k]) - 2 * w * needle[v];
    needle[v] += a * h;
    needle[k] = clamp(needle[k] + needle[v] * h);
  }
  const pressed = hand.down || hand.latched || hand.key;
  needle.pen = clamp(needle.pen + (pressed ? dt / 0.06 : -dt / 0.09));
  return pressed;
}

function frameCut(dt) {
  const pressed = stepNeedle(dt);

  // The song's clock runs on frame time and leans gently towards the audio
  // clock, which on its own moves in visible little jumps.
  if (!begun && pressed) touchdown();
  if (begun) song += dt;
  if (begun && audioRunning()) {
    if (!audio.live) { audio.live = true; audio.t0 = audio.ctx.currentTime - song; }
    const err = audio.ctx.currentTime - audio.t0 - song;
    song += Math.abs(err) > 0.15 ? err : err * 0.05;
  } else {
    audio.live = false;
  }

  while (begun && nextStep < STEPS && song + 0.11 >= nextStep * STEP) {
    const i = nextStep++;
    [gesture.x[i], gesture.y[i]] = quantise(needle.x, needle.y);
    gesture.pen[i] = pressed ? 1 : 0;
    if (audio.live && audio.synth) audio.synth.step(gesture, i, Math.max(audio.t0 + i * STEP, audio.ctx.currentTime + 0.004));
    const n = noteAt(gesture, i);
    if (n) queue.push({ at: i * STEP, n });
  }

  // The quiet ending is when the pressing starts: all but two bars are final.
  if (!rendered && nextStep >= PARTS.release * 16) press();
  settleBars();

  const t = clamp(song, 0, DURATION);
  const turns = turnsAt(t);
  const l = look();
  const pen = needle.pen;

  let struck = 0;
  while (queue.length && queue[0].at <= song) {
    const { n } = queue.shift();
    cut.strike(n);
    struck = Math.max(struck, n.velocity);
    world.sparks.emit(Math.round((small ? 5 : 12) * (0.4 + n.velocity)), l.uGem.value, song, alongAt(turns, v3), 0.7 + n.velocity * 0.6);
  }
  const at = Math.floor(song / STEP);
  if (at !== kickStep && at >= 0 && at < STEPS) {
    kickStep = at;
    const k = kickAt(at);
    if (k) { kickAge = 0; kickAmp = k * (pressed ? 1 : 0.3); }
  }
  kickAge += dt;
  heat = Math.max(heat * Math.exp(-dt * 7), struck) * (pen > 0.02 ? 1 : 0.8);

  cut.advance(turns, needle.x, pen, dt);
  world.syncCut(cut.data, Math.min(4095, Math.floor((turns / DISC.TURNS) * 4095) + 2));

  /* the mood of each part */
  const bar = barAt(t);
  const release = smooth(PARTS.release - 0.1, PARTS.release + 0.5, bar);
  const flood = smooth(PARTS.flood - 0.05, PARTS.flood + 0.35, bar);
  const lift_ = smooth(PARTS.lift - 0.5, PARTS.lift + 0.8, bar);
  const open = 0.35 + 0.65 * pen;
  l.uNow.value = turns;
  l.uHeadOffset.value = cut.offsetAt(turns);
  const per = turnsPerUnit(turns);
  l.uBack.value = 21 * per;
  l.uAhead.value = 46 * per;
  l.uDawn.value = (0.1 * smooth(1, 4, bar) + 0.2 * smooth(3.5, 7, bar) + 0.25 * lift_ + 0.5 * flood) * (1 - 0.7 * release) * (0.75 + 0.25 * pen);
  l.uSwell.value = calm ? 0 : (0.9 * smooth(5, 8.5, bar) + 2.7 * smooth(11.2, 13, bar)) * (1 - release);
  l.uKey.value = 0.04 + 0.05 * lift_ + 0.12 * flood * (1 - release);
  l.uHeat.value = pen * (0.55 + 0.7 * heat);
  l.uFlare.value = pen * (0.3 + 0.7 * heat) + 0.02;
  l.uGlow.value = (0.4 + 0.5 * lift_ + 0.9 * flood) * open;
  l.uKickAge.value = kickAge;
  l.uKickAmp.value = kickAmp * (0.8 + 0.7 * flood);
  l.uGemLight.value = 0.75 + 0.5 * heat;
  l.uGemGlow.value = 0.8 + 0.22 * heat;
  l.uFuseAmp.value = 0;
  l.uFog.value = mix(0.012, 0.0065, lift_);
  l.uDust.value = 0.5 + 0.5 * lift_;
  if (calm) {
    // Seen from above and standing still: studio light, no fog, no dust.
    l.uFog.value = 0;
    l.uDust.value = 0;
    l.uKey.value = 0.5 + 0.2 * flood;
    l.uDawn.value = 0.16 + 0.14 * flood * (1 - release);
  }
  l.uSong.value = song;
  l.uFlood.value = 0;
  l.uWipe.value = 0;

  const f = world.finish;
  f.bloom = 0.42 + 0.1 * flood;
  f.vignette = 0.6;
  f.split = calm ? 0 : 0.018 + 0.03 * flood * Math.exp(-kickAge * 6);
  f.rush = calm ? 0 : 0.006 + 0.01 * lift_ + 0.018 * flood * (1 - release);
  f.grain = 0.024;
  f.fade = 0;

  /* place the diamond */
  onDisc(turns, l.uHeadOffset.value, v2);
  const off = (needle.x - 0.5) * -2 * DISC.WANDER;
  if (pen < 0.05) onDisc(turns, off, v2);
  alongAt(turns, v3);
  const leanSide = clamp(needle.vx * 0.16, -0.42, 0.42);
  const deep = -0.75 * pen + (1 - pen) * (1.7 + Math.sin(time * 2.1) * 0.12);
  // Right of travel is away from the centre.
  placeGem(v2, {
    scale: calm ? 3.3 : 1.25,
    hover: calm ? 0 : deep,
    spin: song * 1.5 + needle.x * 2,
    leanX: -v3.z * leanSide * 1 + v3.x * -0.12,
    leanZ: v3.x * leanSide * 1 + v3.z * -0.12,
  });
  if (pen > 0.5 && !calm) world.sparks.emit(small ? 1 : 3, l.uGem.value, song, v3, 0.55 + 0.5 * heat);
  v1.copy(l.uGem.value);
  v1.y += 0.5;
  world.ribbon.push(v1, song, cut.data[Math.min(4095, Math.floor((turns / DISC.TURNS) * 4095)) * 4 + 3], pen > 0.5 ? 0.35 + 0.65 * heat : 0);

  /* camera */
  camRoll += (clamp(-needle.vx, -2, 2) - camRoll) * follow(4, dt);
  if (calm) topPose(P.now);
  else {
    chasePose(P.now, turns, dt);
    const s = 0.05 * heat * pen + 0.12 * flood * Math.exp(-kickAge * 9);
    P.now.pos.y += Math.sin(time * 71) * s;
    P.now.pos.x += Math.sin(time * 57 + 1) * s * 0.6;
  }

  /* hints: two, each only until it has been understood */
  if (pressed) { heldFor += dt; releasedFor = 0; } else releasedFor += dt;
  if (hintStage === 0 && heldFor > 1.6) { hintStage = 1; setText(ui.hint, ''); }
  if (hintStage === 1 && releasedFor > 0.5 && song > 0) { hintStage = 2; setText(ui.hint, T_.let); }
  if (hintStage === 2 && releasedFor === 0 && heldFor > 2.4) { hintStage = 3; setText(ui.hint, ''); }

  if (song >= DURATION + 0.35) endCut();
}

/** Direction of travel along the groove. */
function alongAt(turns, out) {
  const a = turns * TAU;
  return out.set(-Math.sin(a), 0, -Math.cos(a));
}

/* ---------- the other scenes ---------- */
function frameBlank(dt) {
  blankPose(P.blank);
  P.now.pos.lerp(P.blank.pos, sceneAge < dt * 2 ? 1 : follow(6, dt));
  P.now.quat.slerp(P.blank.quat, sceneAge < dt * 2 ? 1 : follow(6, dt));
  P.now.fov = P.blank.fov;
  P.now.sx = P.blank.sx;
  P.now.sy = P.blank.sy;
  const l = look();
  l.uNow.value = 0;
  l.uSpin.value = calm ? 0 : -time * 0.008;
  l.uKey.value = 0.5 * smooth(0, 1.6, sceneAge);
  l.uDawn.value = 0;
  l.uFlood.value = 0;
  l.uSwell.value = 0;
  l.uHeat.value = 0;
  l.uFlare.value = 0;
  l.uGlow.value = 0;
  l.uFog.value = 0.0016;
  l.uDust.value = 0.25;
  l.uFuseAmp.value = 0;
  l.uGemLight.value = 1;
  l.uGemGlow.value = smooth(0.2, 1.4, sceneAge) * 1.05;
  onDisc(0, 0, v2);
  placeGem(v2, { scale: 8.5, hover: 5 + (calm ? 0 : Math.sin(time * 0.9) * 1.2), spin: calm ? 0.4 : time * 0.35 });
  Object.assign(world.finish, { bloom: 0.5, rush: 0, split: 0.012, vignette: 0.45, grain: 0.03, fade: 1 - smooth(0, 1.3, sceneAge) });
}

/* The dive is a zoom through scale. Camera distance and diamond shrink on the
   same curve, so the diamond keeps its size on screen while the record grows
   from an object into the ground. */
const fall = { d: 1, phi: 0, el: 0, scale: 1, hover: 0, key: 0 };
const glide = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function aroundTip(pos, tip) {
  const x = pos.x - tip.x;
  const z = pos.z - tip.z;
  const flat = Math.hypot(x, z);
  const y = pos.y - tip.y;
  return { d: Math.hypot(flat, y), phi: Math.atan2(z, x), el: Math.atan2(y, flat) };
}
function markFall() {
  onDisc(0, 0, v2);
  Object.assign(fall, aroundTip(P.from.pos, v2), {
    scale: Math.max(1.25, look().uGemScale.value),
    hover: Math.max(0, look().uGemPos.value.y),
    key: look().uKey.value,
  });
}

function frameDive(dt) {
  stepNeedle(dt);
  const len = calm ? 1.2 : DIVE;
  const t = clamp(sceneAge / len);
  const l = look();
  const e = glide(t);
  const tip = onDisc(0, 0, v2);
  const scaleNow = calm ? 1.25 : Math.exp(mix(Math.log(fall.scale), Math.log(1.25), e));
  const hoverNow = t > 0.9 ? mix(2.2, -0.5, smooth(0.9, 1, t)) : mix(fall.hover, 2.2, smooth(0, 0.9, t));
  if (calm) {
    world.finish.fade = Math.sin(Math.PI * t);
    if (t > 0.5) topPose(P.now);
  } else {
    chasePose(P.chase, 0, dt);
    onDisc(0, 0, tip);
    const to = aroundTip(P.chase.pos, tip);
    let turn = to.phi - fall.phi;
    turn -= Math.round(turn / TAU) * TAU;
    const d = Math.exp(mix(Math.log(fall.d), Math.log(to.d), e));
    const phi = fall.phi + turn * smooth(0.05, 1, t);
    const el = mix(fall.el, to.el, smooth(0, 0.85, t));
    const flat = Math.cos(el) * d;
    P.now.pos.set(tip.x + Math.cos(phi) * flat, Math.max(0.8, tip.y + Math.sin(el) * d), tip.z + Math.sin(phi) * flat);
    aim(P.now, v1.set(tip.x, tip.y + hoverNow + scaleNow * 2.3, tip.z), upVec.set(0, 1, 0));
    v2q.copy(P.now.quat);
    P.now.quat.slerpQuaternions(P.from.quat, v2q, smooth(0, 0.45, t));
    P.now.quat.slerp(P.chase.quat, smooth(0.6, 1, t));
    P.now.fov = mix(P.from.fov, P.chase.fov, e);
    P.now.sx = mix(P.from.sx, 0, e);
    P.now.sy = mix(P.from.sy, 0, e);
    world.finish.fade = 0;
    world.finish.rush = 0.16 * Math.pow(Math.sin(Math.PI * t), 3);
    world.finish.split = 0.012 + 0.05 * Math.pow(Math.sin(Math.PI * t), 3);
  }
  l.uSpin.value = t > 0.6 ? 0 : l.uSpin.value * Math.exp(-dt * 5);
  l.uFlood.value *= Math.exp(-dt * 6);
  if (l.uFlood.value < 0.01) l.uFlood.value = 0;
  l.uKey.value = mix(fall.key, 0.04, smooth(0.35, 1, t));
  l.uDawn.value = mix(l.uDawn.value, 0.05, follow(3, dt));
  l.uFog.value = mix(0.0016, 0.012, smooth(0.5, 1, t));
  l.uDust.value = mix(l.uDust.value, 0.8, follow(2, dt));
  l.uFuseAmp.value = 0;
  l.uGemGlow.value = mix(l.uGemGlow.value, 0.95, follow(5, dt));
  l.uGemLight.value = 1;
  l.uNow.value = 0;
  world.setFlight(!calm && t > 0.6);
  l.uBack.value = 21 * turnsPerUnit(0);
  l.uAhead.value = 46 * turnsPerUnit(0);
  l.uHeadOffset.value = 0;
  placeGem(onDisc(0, 0, v2), { scale: scaleNow, hover: hoverNow, spin: time * 0.35 + e * 4 });
  setText(ui.hint, t > 0.55 ? T_.hold : '');
  if (t >= 1) { world.finish.fade = 0; world.setFlight(true); arrive(); }
}

function frameLift(dt) {
  const len = calm ? 1.8 : CLIMB;
  const t = clamp(sceneAge / len);
  const l = look();
  topPose(P.top);
  if (calm) copyPose(P.now, P.top);
  else blend(P.now, P.from, P.top, t, 0.06);
  const f = world.finish;
  if (t > 0.3) world.setFlight(false);
  l.uSwell.value *= Math.exp(-dt * 2.2);
  l.uSong.value += dt;
  // Lights down for the climb: only the shape of what you made.
  const dark = smooth(0, 0.35, t);
  if (!revealed) {
    l.uKey.value = mix(l.uKey.value, 0.03, follow(2, dt));
    l.uDawn.value = mix(l.uDawn.value, 0.05, follow(1.1, dt));
    l.uGlow.value = mix(l.uGlow.value, 2.6, follow(1.5, dt));
    l.uNow.value = liftFrom;
    l.uFog.value = mix(0.0065, 0, dark);
    f.rush = calm ? 0 : 0.22 * Math.pow(Math.sin(Math.PI * clamp(t * 1.25)), 2);
    f.vignette = mix(0.6, 0.35, t);
  }
  l.uHeat.value *= Math.exp(-dt * 4);
  l.uFlare.value *= Math.exp(-dt * 3);
  l.uKickAge.value += dt;
  l.uDust.value *= Math.exp(-dt * 1.4);
  // The record spins up under the camera and stops at the start of the groove.
  l.uSpin.value = calm ? NEEDLE_AT : mix(0, NEEDLE_AT - 2, inOut(t));
  restNeedle(0, clamp(t * 1.4 - 0.4), mix(0, 26, Math.sin(Math.PI * t)));
  setText(ui.hint, t > 0.5 && t < 0.97 ? T_.made : '');
  if (t >= 1) {
    if (!revealed) reveal();
    l.uSpin.value = NEEDLE_AT;
    toPlay();
  }
}

/** The diamond as a playhead, resting on the groove seen from above. */
const restFrom = new Vector3();
function restNeedle(T, k, lift) {
  const r = radiusAt(T) - cut.offsetAt(T) * DISC.PITCH;
  const a = NEEDLE_AT * TAU;
  v2.set(Math.cos(a) * r, 0, -Math.sin(a) * r);
  if (sceneAge < 0.05 && scene === 'lift') restFrom.copy(look().uGemPos.value);
  if (k < 1) v2.lerpVectors(restFrom, v2, inOut(clamp(k)));
  v2.y = Math.max(0.4, v2.y);
  placeGem(v2, { scale: mix(1.25, 3.3, inOut(clamp(k))), hover: lift, spin: calm ? 0.4 : time * 0.6, leanX: 0.05 * k, leanZ: 0.05 * k });
}

function framePlay(dt) {
  topPose(P.top);
  // Ease rather than jump if the window changes shape.
  const k = sceneAge < 0.1 ? 1 : follow(7, dt);
  P.now.pos.lerp(P.top.pos, k);
  P.now.quat.slerp(P.top.quat, k);
  P.now.fov = mix(P.now.fov, P.top.fov, k);
  P.now.sx = mix(P.now.sx, P.top.sx, k);
  P.now.sy = mix(P.now.sy, P.top.sy, k);

  const l = look();
  const waiting = scene === 'platter';
  let pos = 0;
  if (!waiting) {
    if (table) pos = table.position;
    else if (!audio.ctx && playing) { if (!grab.on) silentPos += dt; pos = silentPos; }
    else pos = silentPos;
    if (!grab.on && pos > DURATION + 2.4) { if (table) table.seek(0); silentPos = 0; pos = 0; }
  }
  const T = grab.on ? grab.T : turnsAt(pos);
  // A long jump, like starting over, is seen as the record winding back.
  const far = Math.abs(T - shownT);
  shownT = far > 0.12 && !grab.on ? shownT + (T - shownT) * follow(3.2, dt) : T;

  l.uSpin.value = waiting ? (calm ? 0 : -time * 0.016) : NEEDLE_AT - shownT;
  l.uNow.value = DISC.TURNS + 1;
  l.uSwell.value = 0;
  l.uGlow.value = mix(l.uGlow.value, 0.7, follow(4, dt));
  l.uHeat.value = 0;
  l.uFlare.value = mix(l.uFlare.value, waiting ? 0 : 0.12 + 0.5 * cut.energyAt(shownT), follow(18, dt));
  l.uDawn.value = mix(l.uDawn.value, 0, follow(3, dt));
  l.uFog.value = 0;
  l.uDust.value = 0;
  l.uKickAmp.value = 0;
  l.uGemLight.value = waiting ? 0 : 0.7;
  l.uGemGlow.value = waiting ? 0 : mix(l.uGemGlow.value, 1.5, follow(4, dt));

  // Coral arrives from under the record and fills the page.
  const a = sceneAge;
  l.uFlood.value = Math.max(l.uFlood.value, smooth(0, 0.35, a));
  l.uWipe.value = 80 + 900 * Math.pow(clamp(a / 1.15), 2);
  l.uKey.value = mix(l.uKey.value, 1, follow(4.5, dt));
  if (waiting || grab.on || a > 3.2) {
    l.uFuse.value = waiting ? -9 : shownT;
    l.uFuseAmp.value = mix(l.uFuseAmp.value, waiting ? 0 : 0.75, follow(3, dt));
  } else {
    // First, the whole groove is lit end to end, like a fuse.
    l.uFuse.value = inOut(clamp(a / 3)) * (DISC.TURNS + 1.2);
    l.uFuseAmp.value = 1.5 * (1 - smooth(2.3, 3.2, a));
  }
  if (waiting) { onDisc(0, 0, v2); placeGem(v2, { scale: 2.5, hover: 0 }); }
  else {
    restFrom.copy(l.uGemPos.value);
    restNeedle(shownT, 1, 0);
  }
  Object.assign(world.finish, { bloom: 0.2, rush: calm ? 0 : 0.1 * Math.exp(-a * 3.4), split: calm ? 0 : 0.03 * Math.exp(-a * 2.4), vignette: 0.35 * Math.exp(-a * 6), grain: 0.02, fade: waiting ? 1 - smooth(0, 0.9, a) : 0 });
}

/* ------------------------------------------------------------------ */
/* Input                                                                 */
/* ------------------------------------------------------------------ */

const grab = { on: false, id: -1, angle: 0, T: 0 };
const ray = new Raycaster();
const ground = new Plane(new Vector3(0, 1, 0), 0);
const ndc = new Vector2();
const hitPoint = new Vector3();
function discAt(e) {
  ndc.set((e.clientX / world.size.w) * 2 - 1, 1 - (e.clientY / world.size.h) * 2);
  ray.setFromCamera(ndc, world.camera);
  return ray.ray.intersectPlane(ground, hitPoint);
}
const discAngle = () => Math.atan2(-hitPoint.z, hitPoint.x) / TAU;

function steer(e) {
  const span = aspect() < 0.9 ? 0.86 : 0.6;
  hand.x = clamp(0.5 + (e.clientX / world.size.w - 0.5) / span);
  hand.y = clamp(0.5 - (e.clientY / world.size.h - 0.5) / 0.66);
}

canvas.addEventListener('pointerdown', (e) => {
  if (!world || (e.pointerType === 'mouse' && e.button !== 0)) return;
  if (scene === 'dive' || scene === 'cut') {
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    steer(e);
    hand.down = true;
    hand.tapAt = performance.now();
    return;
  }
  if (scene === 'play' && !grab.on && discAt(e) && hitPoint.length() < DISC.R * 1.03) {
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    openAudio();
    Object.assign(grab, { on: true, id: e.pointerId, angle: discAngle(), T: shownT });
    table?.hold(timeAt(grab.T));
    root.classList.add('is-grabbing');
  }
});
addEventListener('pointermove', (e) => {
  if (!world) return;
  if (scene === 'dive' || scene === 'cut') { if (e.isPrimary) steer(e); return; }
  if (grab.on && e.pointerId === grab.id && discAt(e)) {
    const a = discAngle();
    let d = a - grab.angle;
    d -= Math.round(d);
    grab.angle = a;
    // Turning the record clockwise plays it forwards, as on any deck.
    grab.T = clamp(grab.T - d, 0, DISC.TURNS);
    table?.move(timeAt(grab.T));
    silentPos = timeAt(grab.T);
  } else if (scene === 'play') {
    canvas.classList.toggle('is-over-disc', Boolean(discAt(e)) && hitPoint.length() < DISC.R);
  }
}, { passive: true });

function letGo(e) {
  if (hand.down) {
    hand.down = false;
    // A quick click latches the needle down, so nobody has to hold for 49 s.
    const tap = performance.now() - hand.tapAt < 220;
    hand.latched = tap ? !hand.latched : false;
  }
  if (grab.on && (!e || e.pointerId === grab.id)) {
    grab.on = false;
    shownT = grab.T;
    table?.release(timeAt(grab.T));
    root.classList.remove('is-grabbing');
    if (!playing) table?.pause();
  }
}
addEventListener('pointerup', letGo);
addEventListener('pointercancel', letGo);
addEventListener('blur', () => { hand.down = false; hand.key = false; keys.clear(); letGo(); });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

addEventListener('keydown', (e) => {
  if (ui.dialog.open || e.metaKey || e.ctrlKey || e.altKey) return;
  const onButton = e.target.closest?.('button, a');
  if (e.key.startsWith('Arrow')) {
    if (scene === 'cut' || scene === 'dive') { keys.add(e.key); e.preventDefault(); }
    else if (scene === 'play' && table && !onButton && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      table.seek(clamp(table.position + (e.key === 'ArrowRight' ? 2 : -2), 0, DURATION));
    }
  } else if (e.key === ' ' && !onButton) {
    e.preventDefault();
    if (scene === 'cut' || scene === 'dive') hand.key = true;
    else if (!e.repeat && scene === 'play') ui.play.click();
    else if (!e.repeat && scene === 'blank' && !ui.start.disabled) startDive();
  } else if (e.key === 'Escape' && scene === 'cut') endCut();
});
addEventListener('keyup', (e) => {
  keys.delete(e.key);
  if (e.key === ' ') hand.key = false;
});

/* ---------- buttons ---------- */
function shareUrl(code) {
  const u = new URL(location.pathname, location.origin);
  u.searchParams.set('lang', lang);
  u.searchParams.set('r', code);
  return u.toString();
}

ui.start.addEventListener('click', () => { canvas.focus({ preventScroll: true }); startDive(); });
ui.again.addEventListener('click', () => { canvas.focus({ preventScroll: true }); startDive(); });
ui.own.addEventListener('click', () => { canvas.focus({ preventScroll: true }); startDive(); });
ui.lift.addEventListener('click', endCut);
ui.play.addEventListener('click', () => {
  openAudio();
  if (scene === 'platter') {
    setScene('play');
    sceneAge = 9;              // already lit: skip the reveal
    shownT = 0;
    look().uGemPos.value.set(DISC.R, 30, 0);
    wordsPlay();
    startPlayback(0);
  } else if (playing) pausePlayback();
  else startPlayback(0);
});
ui.sound.addEventListener('click', () => { openAudio(); setMuted(!audio.muted); });

let sentTimer = 0;
ui.send.addEventListener('click', async () => {
  const url = shareUrl(encodeGesture(gesture));
  const tell = (s) => {
    clearTimeout(sentTimer);
    ui.sent.textContent = '';
    requestAnimationFrame(() => { ui.sent.textContent = s; });
    sentTimer = setTimeout(() => { ui.sent.textContent = ''; }, 4200);
  };
  if (small && navigator.share && !inWeChat) {
    try { await navigator.share({ title: T_.docTitle, text: T_.sendText, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); tell(T_.copied); } catch { tell(T_.copyFailed); }
});

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
const fileName = (ext) => `SKAND-B-side-${new Date(gesture.at || Date.now()).toISOString().slice(0, 10)}.${ext}`;

let coverBlob = null;
ui.cover.addEventListener('click', () => {
  const disc = world.portrait(1730, 0.14);
  const c = drawCover(disc, { title, date: formatDate(gesture.at, lang), side: T_.side, logo });
  c.toBlob((b) => {
    coverBlob = b;
    // A data URL, because WeChat can only long-press-save those.
    const r = new FileReader();
    r.onload = () => { ui.dialogImg.src = r.result; ui.dialogImg.alt = `${title}, ${T_.side}`; ui.dialog.showModal(); };
    r.readAsDataURL(b);
  }, 'image/jpeg', 0.92);
});
ui.dialogGet.addEventListener('click', () => coverBlob && download(coverBlob, fileName('jpg')));
ui.dialog.addEventListener('click', (e) => {
  const r = ui.dialog.getBoundingClientRect();
  if (e.target === ui.dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) ui.dialog.close();
});
ui.audio.addEventListener('click', async () => {
  if (!rendered) rendered = renderRecord(gesture).catch(() => null);
  const b = await rendered;
  if (b) download(toWav(b), fileName('wav'));
});

/* ------------------------------------------------------------------ */
/* Loop                                                                  */
/* ------------------------------------------------------------------ */

const FRAMES = { blank: frameBlank, dive: frameDive, cut: frameCut, lift: frameLift, play: framePlay, platter: framePlay };
let lastT = 0;
let scale = 1;
let slow = 0;
let quick = 0;

function frame(now) {
  requestAnimationFrame(frame);
  if (window.__bside?.frozen) { world.render(); lastT = now; return; }
  if (document.hidden) { lastT = now; return; }
  const raw = (now - lastT) / 1000;
  lastT = now;
  const dt = clamp(raw, 0.001, 0.05);
  time += dt;
  sceneAge += dt;
  look().uTime.value = time;
  FRAMES[scene](dt);
  applyPose(P.now);
  world.render();

  // Hold the frame rate by giving up resolution, never the other way round.
  if (raw < 0.25) {
    slow = raw > 0.0225 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow > 24 && scale > 0.5 && quick < 4) {
      slow = 0;
      quick++;
      scale *= 0.82;
      world.resize(world.size.w, world.size.h, scale);
    }
  }
}

function onResize() { world.resize(innerWidth, innerHeight, scale); }

document.addEventListener('visibilitychange', () => {
  if (!audio.ctx) return;
  if (document.hidden) audio.ctx.suspend().catch(() => {});
  else audio.ctx.resume().catch(() => {});
});

/* ------------------------------------------------------------------ */
/* Boot                                                                  */
/* ------------------------------------------------------------------ */

async function boot() {
  setText(ui.back, T_.back);
  setText(ui.lift, T_.lift);
  setText(ui.send, T_.send);
  setText(ui.cover, T_.cover);
  setText(ui.audio, T_.audio);
  setText(ui.again, T_.again);
  setText(ui.toys, T_.toys);
  setText(ui.dialogTitle, T_.coverTitle);
  setText(ui.dialogHint, T_.coverHint);
  ui.dialogHint.hidden = !small;
  setText(ui.dialogGet, T_.download);
  setText(ui.dialogClose, T_.close);
  ui.back.href = `index.html?lang=${lang}`;
  $('home').href = `index.html?lang=${lang}`;
  ui.toys.href = `b-side-toys.html?lang=${lang}`;
  if (inWeChat) ui.dialogGet.hidden = true;
  setMuted(false);

  const incoming = decodeGesture(params.get('r'));
  const savedCode = store.get('skand-bside-record');
  const saved = decodeGesture(savedCode);
  setText(ui.title, incoming && params.get('r') !== savedCode ? T_.guestTitle : saved ? T_.backTitle : T_.blankTitle);
  setText(ui.start, T_.loading);

  const img = new Image();
  img.src = 'logo.png';
  await Promise.all([
    img.decode().then(() => { logo = img; }, () => {}),
    Promise.race([
      Promise.all([400, 500, 600].map((w) => document.fonts.load(`${w} 40px Outfit`))),
      new Promise((r) => setTimeout(r, 2500)),
    ]).catch(() => {}),
  ]);

  try {
    world = createWorld({ canvas, tier });
  } catch (e) {
    console.error('[b-side]', e);
    root.dataset.scene = 'fail';
    root.classList.add('is-ready');
    ui.sound.hidden = true;
    ui.foot.hidden = false;
    setText(ui.body, T_.fail);
    show([]);
    return;
  }
  onResize();
  addEventListener('resize', onResize);
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  if (incoming || saved) {
    gesture = incoming || saved;
    mine = !incoming || params.get('r') === savedCode;
    title = T_.titles[describeGesture(gesture).key];
    cut.fromGesture(gesture);
    world.syncCut(cut.data, undefined, true);
    setScene('platter');
    topPose(P.now);
    wordsPlatter();
    rendered = renderRecord(gesture).catch(() => null);
  } else {
    setScene('blank');
    blankPose(P.now);
    wordsBlank();
  }
  label();
  world.warm();
  requestAnimationFrame((t) => { lastT = t; root.classList.add('is-ready'); frame(t); });
}

boot();

// With #debug in the address, a handle for looking at any part of the song.
if (location.hash === '#debug') window.__bside = {
  get scene() { return scene; },
  get song() { return song; },
  get gesture() { return gesture; },
  get table() { return table; },
  get audio() { return audio; },
  get rendered() { return rendered; },
  get world() { return world; },
  get scale() { return scale; },
  jump(bar) {
    // Fast-forward a cut with a drawn hand, to look at later parts.
    if (!begun) touchdown();
    while (nextStep < bar * 16) {
      const i = nextStep++;
      const a = i * STEP;
      [gesture.x[i], gesture.y[i]] = quantise(0.5 + 0.34 * Math.sin(a * 1.1) + 0.12 * Math.sin(a * 3.7), 0.5 + 0.35 * Math.sin(a * 0.6));
      gesture.pen[i] = i % 61 > 5 ? 1 : 0;
      const n = noteAt(gesture, i);
      if (n) cut.strike(n);
      for (let s = 1; s <= 6; s++) cut.advance(turnsAt((i + s / 6) * STEP), gesture.x[i], gesture.pen[i], STEP / 6);
    }
    song = bar * 16 * STEP;
    if (audio.ctx) audio.t0 = audio.ctx.currentTime - song;
    queue = [];
    world.syncCut(cut.data, undefined, true);
  },
};
