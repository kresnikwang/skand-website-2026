/**
 * B-side record: shaders.
 *
 * The disc is a single surface described by one function: given a point on it,
 * which windings of the spiral lie either side, and how far between them are we?
 * The canyon the visitor flies through, the raked lines beside it and the
 * finished record seen from above are all that same function at different
 * distances, so the camera can go from one to the other without a cut.
 */

import { DISC, CUT_W } from './score.js?v=1';

const f = (n) => Number(n).toFixed(4);

export const COMMON = /* glsl */ `
precision highp float;
precision highp int;
#define TAU 6.28318530718
const float R0 = ${f(DISC.R0)};
const float PITCH = ${f(DISC.PITCH)};
const float TURNS = ${f(DISC.TURNS)};
const float CUT_W = ${f(CUT_W)};
const float LINES = 13.0;
const float CANYON_W = 1.35;
const float CANYON_D = 1.9;

// Brand palette, linear.
const vec3 PAPER = vec3(0.871, 0.847, 0.807);
const vec3 CORAL = vec3(0.807, 0.093, 0.042);
const vec3 BLUE  = vec3(0.051, 0.084, 0.462);
const vec3 PINK  = vec3(1.000, 0.462, 0.386);
const vec3 GREEN = vec3(0.198, 0.521, 0.332);

uniform sampler2D uCut;
uniform float uNow;     // how far the groove has been cut, in turns
uniform float uSpin;    // rotation of the disc, in turns
uniform float uTime;
uniform float uSwell;
uniform float uHeadOffset;   // where the needle is across the groove, for the part not cut yet

vec4 cutRow(float T, float row) {
  float u = (clamp(T / TURNS, 0.0, 1.0) * (CUT_W - 1.0) + 0.5) / CUT_W;
  return textureLod(uCut, vec2(u, row), 0.0);
}
/* offset, slope, pen, tone */
vec4 cutAt(float T) {
  vec4 c = cutRow(T, 0.25);
  float inside = step(0.0, T) * step(T, TURNS);
  c.yz *= inside;
  return T > uNow ? vec4(uHeadOffset, 0.0, 0.0, c.w) : c;
}
/* energy, and the pen with its edges drawn out */
vec2 energyAt(float T) { return cutRow(T, 0.75).xy * step(0.0, T) * step(T, TURNS) * step(T, uNow); }

float swell(vec2 p) {
  return uSwell * (sin(p.x * 0.047 + uTime * 0.55) * cos(p.y * 0.041 - uTime * 0.43)
    + 0.45 * sin((p.x + p.y) * 0.083 - uTime * 0.8));
}

vec3 toneColour(float t) {
  vec3 c = mix(BLUE * 2.6, CORAL * 1.5, smoothstep(0.02, 0.5, t));
  return mix(c, PINK * 1.25, smoothstep(0.5, 0.95, t));
}

float ease(float x) { return x * x * (3.0 - 2.0 * x); }
/* The cut opens from a point at the diamond to its full width behind it. */
float nose(float T) { return sqrt(clamp((uNow - T) * TAU * (R0 - T * PITCH) / 2.6, 0.0, 1.0)); }
`;

/* What the world looks like in every direction. The sky, the reflections in the
   lacquer and the inside of the diamond all read from here. */
export const ENV = /* glsl */ `
uniform float uDawn;    // coral light from the label
uniform float uFlood;   // the room turned coral
uniform float uKey;     // studio lights over the disc
uniform float uHeat;    // glow where the needle is cutting
uniform vec3 uGem;      // needle tip

float softBox(vec2 q, vec2 half_, float s) {
  vec2 d = abs(q) - half_;
  return smoothstep(s, -s, d.x) * smoothstep(s, -s, d.y);
}

vec3 studio(vec3 d) {
  if (d.y <= 0.02) return vec3(0.0);
  vec2 q = d.xz / d.y;
  float c = cos(0.5), s = sin(0.5);
  vec2 a = mat2(c, -s, s, c) * (q - vec2(-1.15, -1.35));
  vec2 b = mat2(c, s, -s, c) * (q - vec2(1.9, -0.7));
  return PAPER * softBox(a, vec2(0.22, 1.9), 0.09) * 1.9
       + mix(BLUE * 2.0, PAPER, 0.35) * softBox(b, vec2(0.12, 1.5), 0.08) * 1.0;
}

vec3 env(vec3 d, vec3 p) {
  vec2 toLabel = normalize(-p.xz + vec2(1e-4));
  float face = dot(normalize(d.xz + vec2(1e-5)), toLabel);
  float up = max(d.y, 0.0);
  vec3 c = BLUE * 0.16 * (0.25 + 0.75 * smoothstep(0.5, -1.0, face)) * exp(-abs(d.y - 0.1) * 5.0);
  float sun = smoothstep(-0.35, 1.0, face);
  float near = 34.0 / max(length(p.xz) - 14.0, 18.0);
  c += uDawn * near * (CORAL * 0.95 * exp(-up * 4.2) * pow(sun, 3.0)
     + mix(CORAL, PINK, 0.55) * 1.7 * exp(-up * 17.0) * pow(sun, 7.0));
  c += uFlood * CORAL * exp(-up * 2.2) * 1.1;
  return c;
}
`;

export const SKY_VERT = /* glsl */ `
out vec3 vDir;
void main() {
  vDir = position;
  vec4 q = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = q.xyww;
}
`;

export const SKY_FRAG = /* glsl */ `
in vec3 vDir;
layout(location = 0) out vec4 outColour;
uniform float uWipe;    // radius the coral has spread to
void main() {
  vec3 d = normalize(vDir);
  // Below the horizon there is only the dark room the turntable stands in.
  vec3 c = env(d, cameraPosition) * (1.0 - uFlood) * smoothstep(-0.85, -0.1, d.y);
  if (d.y < -0.001) {
    // The table under the record: coral, with the record's own shadow on it.
    float t = (cameraPosition.y + 9.0) / -d.y;
    vec2 p = cameraPosition.xz + d.xz * t;
    float r = length(p);
    float shade = smoothstep(84.0, 128.0, length(p - vec2(5.0, 9.0)));
    float lit = smoothstep(uWipe, uWipe - 26.0, r);
    c = mix(c, CORAL * mix(0.34, 1.0, shade), lit * step(0.001, uFlood));
  }
  outColour = vec4(c, 1.0);
}
`;

export const DISC_VERT = /* glsl */ `
out vec3 vP;
void main() {
  vec3 p = position;
  p.y += swell(p.xz) * smoothstep(100.0, 90.0, length(p.xz));
  vP = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

/* A fine strip of mesh that follows the groove itself, for the canyon walls. */
export const PATCH_VERT = /* glsl */ `
uniform float uBack;
uniform float uAhead;
out vec3 vP;
void main() {
  float T = uNow + mix(-uBack, uAhead, position.x) - float(gl_InstanceID);
  vec4 c = cutAt(T);
  float cutHere = smoothstep(uNow + 0.0002, uNow - 0.0016, T);
  float off = c.x;
  float x = position.z;
  float r = R0 - (T + off) * PITCH - x;
  float a = (T + uSpin) * TAU;
  vec3 p = vec3(cos(a) * r, 0.0, -sin(a) * r);
  float open = nose(T);
  float w = max(CANYON_W * (0.3 + 0.7 * c.z) * open, 0.02);
  float u = clamp(abs(x) / w, 0.0, 1.0);
  float cut = c.z * cutHere * open;
  p.y = swell(p.xz) * smoothstep(100.0, 90.0, r) - CANYON_D * cut * (1.0 - u) + 0.13 * cut * exp(-pow((abs(x) - w) / 0.22, 2.0));
  vP = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const SURFACE_FRAG = /* glsl */ `
in vec3 vP;
layout(location = 0) out vec4 outColour;
uniform float uBack;
uniform float uAhead;
uniform float uPatchOn;
uniform float uKickAge;
uniform float uKickAmp;
uniform float uGlow;    // how much the old groove remembers its notes
uniform float uFuse;    // a point of light running along the groove, in turns
uniform float uFuseAmp;
uniform float uFog;
uniform float uGemLight;
uniform float uGemScale;

/* Vinyl's bow-tie: thousands of parallel grooves catch a light only where the
   half-vector lies across them. */
vec3 grooveSheen(vec3 V, vec3 tangent, vec3 L, vec3 tint, float tight) {
  vec3 H = normalize(L + V);
  float a = dot(tangent, H);
  float core = exp(-a * a / (tight * tight));
  float wide = exp(-a * a / (tight * tight * 40.0));
  float off = abs(a);
  vec3 prism = mix(PINK * 0.8, BLUE * 1.9, smoothstep(0.07, 0.3, off));
  prism += CORAL * 0.9 * exp(-pow((off - 0.17) / 0.045, 2.0));
  float facing = smoothstep(0.05, 0.6, H.y);
  return (tint * core + prism * wide * 0.2) * facing;
}

void main() {
  float r = length(vP.xz);
  float a = fract(atan(-vP.z, vP.x) / TAU - uSpin);
  float w = (R0 - r) / PITCH;

  float k = floor(w - a);
  vec4 c0 = cutAt(k + a), c1 = cutAt(k + 1.0 + a);
  float W0 = k + a + c0.x, W1 = k + 1.0 + a + c1.x;
  if (w < W0) { k -= 1.0; c1 = c0; W1 = W0; c0 = cutAt(k + a); W0 = k + a + c0.x; }
  else if (w >= W1) { k += 1.0; c0 = c1; W0 = W1; c1 = cutAt(k + 1.0 + a); W1 = k + 1.0 + a + c1.x; }
  float T0 = k + a, T1 = T0 + 1.0;
  float span = max(W1 - W0, 0.05);
  float g = clamp((w - W0) / span, 0.0, 1.0);
  float x0 = (w - W0) * PITCH, x1 = (W1 - w) * PITCH;

#ifdef IS_DISC
  if (uPatchOn > 0.5) {
    float m = 0.004;
    bool in0 = x0 < 1.72 && ((T0 > uNow - uBack + m && T0 < uNow + uAhead - m) || (T0 > uNow - 1.0 - uBack + m && T0 < uNow - 1.0 + uAhead - m));
    bool in1 = x1 < 1.72 && ((T1 > uNow - uBack + m && T1 < uNow + uAhead - m) || (T1 > uNow - 1.0 - uBack + m && T1 < uNow - 1.0 + uAhead - m));
    if (in0 || in1) discard;
  }
#endif

  float pen0 = c0.z * step(T0, uNow);
  float pen1 = c1.z * step(T1, uNow);

  // Frame of the surface here.
  vec2 rad = vP.xz / max(r, 1e-3);
  vec3 inward = vec3(-rad.x, 0.0, -rad.y);
  vec3 along = vec3(rad.y, 0.0, -rad.x);
  float perUnit = PITCH / (TAU * max(r, 1.0));
  float s0 = (1.0 + c0.y) * perUnit, s1 = (1.0 + c1.y) * perUnit;
  float s = mix(s0, s1, g);
  vec3 across = inward - along * s;
  vec3 tangent = normalize(along + inward * s);

  /* ----- raked lines between this winding and the last ----- */
  float wake = smoothstep(0.0, 0.05, uNow - T1 - (1.0 - g) * 0.045) * step(T1, uNow);
  vec2 e0 = energyAt(T0), e1 = energyAt(T1);
  // Each winding owns the lines nearest to it, so a silence closes to a point.
  float rake = wake * clamp(smoothstep(0.0, 0.07, e0.y * 0.58 - g) + smoothstep(0.0, 0.07, e1.y * 0.58 - 1.0 + g), 0.0, 1.0);
  // A bow wave on the untouched side that settles back to a mirror.
  float behind = (uNow - T0) * TAU * r;
  float bow = pen0 * exp(-x0 / 0.9) * smoothstep(0.0, 2.6, behind) * exp(-max(behind, 0.0) / 9.0) * step(T1, uNow + 1.0) * (1.0 - step(T1, uNow));
  float phase = g * LINES;
  float lineAmp = max(rake, 0.0);
  float slope = -sin(TAU * phase) * 0.62 * lineAmp;
  slope += -sin(TAU * x0 / 0.85) * 0.5 * bow;

  float px = length(vec2(dFdx(w), dFdy(w)));
  float cycles = px * LINES / span;
  float crisp = 1.0 - smoothstep(0.18, 0.55, cycles);
  slope *= crisp;

  /* ----- the canyon walls ----- */
  float w0 = max(CANYON_W * (0.3 + 0.7 * pen0) * nose(T0), 0.02), w1 = max(CANYON_W * (0.3 + 0.7 * pen1) * nose(T1), 0.02);
  float u0 = x0 / w0, u1 = x1 / w1;
  float wall0 = smoothstep(0.0, 0.14, u0) * smoothstep(1.02, 0.9, u0) * pen0;
  float wall1 = smoothstep(0.0, 0.14, u1) * smoothstep(1.02, 0.9, u1) * pen1;
  float crispWall = 1.0 - smoothstep(0.35, 1.3, px * PITCH);
  slope = mix(slope, 1.25 * wall0 - 1.25 * wall1, clamp(wall0 + wall1, 0.0, 1.0) * crispWall);
  float deep = max(pen0 * smoothstep(1.0, 0.0, u0), pen1 * smoothstep(1.0, 0.0, u1));

  /* ----- normal ----- */
  float e = 0.6;
  float h0 = swell(vP.xz);
  vec3 sw = vec3(swell(vP.xz + vec2(e, 0.0)) - h0, 0.0, swell(vP.xz + vec2(0.0, e)) - h0) / e;
  vec3 N = normalize(vec3(0.0, 1.0, 0.0) - sw - across * slope);
  vec3 toCam = cameraPosition - vP;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  float F = 0.045 + 0.955 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);

  vec3 col = (env(R, vP) + studio(R) * uKey) * F * mix(1.0, 0.35, deep);
  col += vec3(0.0016);

  /* ----- the diamond, mirrored: its axis as a line of light ----- */
  vec2 rg = uGem.xz - vP.xz;
  float hit = max(dot(rg, R.xz) / max(dot(R.xz, R.xz), 1e-4), 0.0);
  float miss = length(rg - R.xz * hit);
  float big = uGemScale / 1.25;
  float hy = (vP.y + R.y * hit - uGem.y) / big;
  float bodyR = (0.16 + 0.17 * clamp(hy, 0.0, 6.0)) * big;
  col += mix(PAPER, vec3(0.75, 0.86, 1.0), 0.5) * uGemLight * F * 2.2
       * exp(-miss * miss / (bodyR * bodyR)) * smoothstep(-0.3, 0.6, hy) * smoothstep(8.6, 5.6, hy);

  /* ----- heat at the cut ----- */
  vec3 Lc = uGem + vec3(0.0, 0.55, 0.0) - vP;
  float dl = length(Lc);
  Lc /= dl;
  float specC = pow(max(dot(N, normalize(Lc + V)), 0.0), 70.0);
  vec3 hot = mix(CORAL, PINK, 0.35);
  col += hot * uHeat * (specC * 0.85 + 0.035 * max(dot(N, Lc), 0.0)) * 26.0 / (4.0 + dl * dl);

  /* ----- the groove remembers ----- */
  float age0 = (uNow - T0) * TAU * r;
  float lineIn0 = exp(-x0 * x0 / 0.035), lineIn1 = exp(-x1 * x1 / 0.035);
  float fresh = pen0 * exp(-max(age0, 0.0) / 11.0) * lineIn0 * step(T0, uNow);
  col += mix(CORAL * 1.6, PAPER * 3.4, exp(-max(age0, 0.0) / 2.2)) * fresh * uHeat;
  // Its light climbs the walls it has just made.
  float walls = pen0 * smoothstep(1.05, 0.2, u0) * exp(-max(age0, 0.0) / 16.0) * step(T0, uNow);
  col += CORAL * walls * uHeat * 0.32;
  float en0 = e0.x, en1 = e1.x;
  col += toneColour(c0.w) * en0 * lineIn0 * uGlow * 2.6 * (0.35 + 0.65 * exp(-max(age0, 0.0) / 160.0));
  col += toneColour(c1.w) * en1 * lineIn1 * uGlow * 2.6 * 0.6;

  float ridge = pow(0.5 + 0.5 * cos(TAU * phase), 10.0) * crisp + 0.16 * (1.0 - crisp);
  float dGem = length(vP - uGem);
  float ring = exp(-pow((dGem - uKickAge * 74.0) / 5.5, 2.0)) * exp(-uKickAge * 2.6) * uKickAmp;
  col += mix(CORAL, PINK, 0.4) * ring * (ridge * lineAmp * 2.4 + 0.5 * (lineIn0 * pen0 + lineIn1 * pen1));

  /* ----- a light running along the groove, for the reveal and playback ----- */
  float df0 = uFuse - T0, df1 = uFuse - T1;
  float tr0 = step(0.0, df0) * exp(-df0 * 7.0), tr1 = step(0.0, df1) * exp(-df1 * 7.0);
  float px2 = max(px * PITCH, 0.32);
  float wide0 = exp(-x0 * x0 / (px2 * px2)), wide1 = exp(-x1 * x1 / (px2 * px2));
  col += (toneColour(c0.w) + PAPER * 0.4) * tr0 * wide0 * pen0 * uFuseAmp * 2.4;
  col += (toneColour(c1.w) + PAPER * 0.4) * tr1 * wide1 * pen1 * uFuseAmp * 2.4;

  /* ----- sheen of the cut area under studio light ----- */
  float cover = max(lineAmp, 0.55 * max(pen0 * lineIn0, pen1 * lineIn1));
  vec3 sheen = grooveSheen(V, tangent, normalize(vec3(-0.55, 0.9, -0.62)), PAPER, 0.075)
             + grooveSheen(V, tangent, normalize(vec3(0.72, 0.8, 0.35)), mix(PAPER, PINK, 0.35), 0.06) * 0.7;
  float texture_ = mix(1.0, 0.45 + 1.1 * pow(0.5 + 0.5 * cos(TAU * phase), 1.6), crisp);
  col += sheen * cover * uKey * 0.52 * texture_ * (1.0 - 0.75 * deep);
  // Each winding stays readable from above as a dark, clean line.
  float macro = smoothstep(0.02, 0.12, px * PITCH);
  col *= 1.0 - macro * 0.72 * max(pen0 * smoothstep(1.0, 0.2, u0), pen1 * smoothstep(1.0, 0.2, u1));

  vec3 low = normalize(vec3(-rad.x, 0.34, -rad.y));
  col += grooveSheen(V, tangent, low, mix(CORAL, PINK, 0.35), 0.16) * cover * uDawn * 0.85 * texture_;
  float lip = (pen0 * exp(-pow((x0 - w0) / 0.13, 2.0)) + pen1 * exp(-pow((x1 - w1) / 0.13, 2.0))) * crispWall;
  col += (mix(CORAL, PINK, 0.4) * uDawn * 0.7 + mix(BLUE, PAPER, 0.4) * 0.05 + hot * uHeat * 2.2 / (3.0 + dl * dl)) * lip;

  /* ----- edge of the disc ----- */
  col += PAPER * uKey * 0.16 * smoothstep(98.4, 99.6, r) * smoothstep(100.4, 99.7, r);

  col = mix(col, env(-V, vP) * 0.75, (1.0 - exp(-dist * uFog)) );
  outColour = vec4(col, 1.0);
}
`;

export const LABEL_VERT = /* glsl */ `
out vec3 vP;
out vec2 vL;
void main() {
  float a = uSpin * TAU, c = cos(a), s = sin(a);
  vec2 q = position.xz;
  vL = q;
  // Same handedness as the groove: +spin turns anticlockwise seen from above.
  vec2 p = vec2(c * q.x + s * q.y, -s * q.x + c * q.y);
  vP = vec3(p.x, swell(p) + 0.12, p.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}
`;

export const LABEL_FRAG = /* glsl */ `
in vec3 vP;
in vec2 vL;
layout(location = 0) out vec4 outColour;
uniform sampler2D uLabel;
uniform float uLabelSize;
void main() {
  vec4 t = texture(uLabel, vec2(vL.x, -vL.y) / uLabelSize + 0.5);
  if (t.a < 0.004) discard;
  float r = length(vP.xz);
  vec3 V = normalize(cameraPosition - vP);
  float graze = pow(1.0 - max(V.y, 0.0), 2.0);
  vec3 night = mix(CORAL * 1.15, PINK * 1.35, smoothstep(31.0, 6.0, r)) * uDawn * (0.75 + 0.7 * graze);
  vec3 light = night * (1.0 - uFlood) + vec3(1.0) * max(uKey * 0.92, uFlood);
  outColour = vec4(t.rgb * light, t.a);
}
`;

/* ------------------------------------------------------------------ */
/* The diamond: light traced through a real convex solid.                */
/* ------------------------------------------------------------------ */

export const GEM_VERT = /* glsl */ `
uniform mat3 uGemRot;
uniform vec3 uGemPos;
uniform float uGemScale;
out vec3 vL;
void main() {
  vL = position;
  vec3 p = uGemRot * (position * uGemScale) + uGemPos;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const gemFrag = (planes, bounces) => /* glsl */ `
#define NP ${planes}
in vec3 vL;
layout(location = 0) out vec4 outColour;
uniform mat3 uGemRot;
uniform vec3 uGemPos;
uniform float uGemScale;
uniform vec4 uPlanes[NP];
uniform float uGemGlow;

float spot(vec3 d, vec3 l, float p) { return pow(max(dot(d, normalize(l)), 0.0), p); }

/* A jeweller's light tent: mostly dark, a few hard lamps. The darkness is what
   makes the facets read. */
vec3 room(vec3 d) {
  vec3 c = env(vec3(d.x, abs(d.y), d.z), uGemPos) * 1.2;
  c += PAPER * (spot(d, vec3(-0.6, 0.7, 0.4), 60.0) * 9.0 + spot(d, vec3(0.7, 0.5, -0.5), 90.0) * 8.0);
  c += vec3(0.62, 0.78, 1.0) * (spot(d, vec3(0.1, 0.9, -0.5), 24.0) * 2.4 + spot(d, vec3(-0.9, 0.15, -0.3), 40.0) * 3.0);
  c += PINK * spot(d, vec3(0.9, 0.1, 0.5), 50.0) * 3.0;
  c += GREEN * spot(d, vec3(-0.2, 0.25, 1.0), 40.0) * 1.8;
  float bands = pow(0.5 + 0.5 * sin(d.x * 9.0 + d.y * 13.0 + 1.0), 14.0) * smoothstep(-0.3, 0.6, d.y);
  c += PAPER * bands * 0.9;
  c += mix(CORAL, PINK, 0.3) * pow(max(-d.y, 0.0), 2.5) * uHeat * 3.4;
  return c * uGemGlow;
}

float fres(float c, float f0) { return f0 + (1.0 - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }

void main() {
  vec3 ro = transpose(uGemRot) * (cameraPosition - uGemPos) / uGemScale;
  vec3 rd = normalize(vL - ro);
  float tn = -1e9, tf = 1e9;
  vec3 n = vec3(0.0, 1.0, 0.0);
  for (int i = 0; i < NP; i++) {
    float dn = dot(uPlanes[i].xyz, rd);
    float dd = uPlanes[i].w - dot(uPlanes[i].xyz, ro);
    if (dn < -1e-6) { float t = dd / dn; if (t > tn) { tn = t; n = uPlanes[i].xyz; } }
    else if (dn > 1e-6) tf = min(tf, dd / dn);
    else if (dd < 0.0) discard;
  }
  if (tn > tf) discard;

  vec3 p = ro + rd * tn;
  float edge = tf - tn;
  float F = fres(-dot(rd, n), 0.17);
  vec3 col = room(uGemRot * reflect(rd, n)) * F;
  vec3 d = refract(rd, n, 1.0 / 2.42);
  float left = 1.0 - F;
  for (int b = 0; b < ${bounces}; b++) {
    float tm = 1e9;
    vec3 m = vec3(0.0, 1.0, 0.0);
    for (int i = 0; i < NP; i++) {
      float dn = dot(uPlanes[i].xyz, d);
      if (dn > 1e-5) {
        float t = (uPlanes[i].w - dot(uPlanes[i].xyz, p)) / dn;
        if (t < tm && t > -1e-3) { tm = t; m = uPlanes[i].xyz; }
      }
    }
    p += d * max(tm, 0.0);
    vec3 o = refract(d, -m, 2.42);
    if (dot(o, o) > 0.0) {
      // Red and blue leave at slightly different angles: that is the fire.
      vec3 oR = refract(d, -m, 2.34), oB = refract(d, -m, 2.52);
      if (dot(oB, oB) <= 0.0) oB = o;
      if (dot(oR, oR) <= 0.0) oR = o;
      float f2 = fres(dot(o, m), 0.17);
      vec3 e = vec3(room(uGemRot * oR).r, room(uGemRot * o).g, room(uGemRot * oB).b);
      col += e * left * (1.0 - f2);
      left *= f2;
    }
    d = reflect(d, m);
  }
  col += vec3(0.03, 0.045, 0.07) * left * uGemGlow;
  outColour = vec4(col, smoothstep(0.0, 0.06, edge));
}
`;

/* ------------------------------------------------------------------ */
/* What comes off the cut: a ribbon of swarf, and sparks.                */
/* ------------------------------------------------------------------ */

export const RIBBON_VERT = /* glsl */ `
in vec4 aHere;   // where and when this piece was cut
in vec4 aNext;
in vec3 aInfo;   // tone, pen, side
uniform float uSong;
out float vSide;
out float vLife;
out vec3 vCol;
vec3 drift(vec4 b, out float age) {
  age = max(uSong - b.w, 0.0);
  float turn = b.w * 7.5 + age * 2.6;
  float rad = 0.10 + age * 1.5;
  vec2 o = normalize(b.xz + vec2(1e-4));
  vec3 p = b.xyz;
  p.y += age * 7.5 + age * age * 9.0 + sin(turn) * rad * 0.55;
  p.xz += o * (cos(turn) * rad + age * 1.6);
  return p;
}
void main() {
  float a0, a1;
  vec3 p = drift(aHere, a0), q = drift(aNext, a1);
  vec3 dir = q - p;
  vec3 view = cameraPosition - p;
  vec3 side = cross(dir + vec3(1e-5, 0.0, 0.0), view);
  side = side / max(length(side), 1e-4);
  float width = 0.022 + 0.05 * smoothstep(0.0, 0.8, a0);
  p += side * aInfo.z * width;
  vSide = aInfo.z;
  vLife = aInfo.y * smoothstep(1.7, 0.5, a0) * smoothstep(1.2, 4.5, length(view));
  vCol = mix(PAPER * 2.4, toneColour(aInfo.x) * 1.7, smoothstep(0.0, 0.22, a0));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;
export const RIBBON_FRAG = /* glsl */ `
in float vSide;
in float vLife;
in vec3 vCol;
layout(location = 0) out vec4 outColour;
void main() {
  float a = vLife * (1.0 - vSide * vSide * 0.7);
  if (a < 0.003) discard;
  outColour = vec4(vCol * a, a);
}
`;

export const SPARK_VERT = /* glsl */ `
in vec4 aHere;
in vec4 aVel;    // velocity, life
uniform float uSong;
uniform float uPx;
out float vLife;
void main() {
  float age = uSong - aHere.w;
  float u = age / max(aVel.w, 0.01);
  vec3 p = aHere.xyz + aVel.xyz * age + vec3(0.0, -11.0, 0.0) * age * age;
  float floor_ = aHere.y - 0.1;
  if (p.y < floor_) p.y = floor_ + (floor_ - p.y) * 0.4;
  vLife = (u < 0.0 || u > 1.0) ? 0.0 : (1.0 - u) * (1.0 - u);
  vec4 q = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * q;
  gl_PointSize = vLife > 0.0 ? clamp(uPx * 0.085 / max(-q.z, 0.2), 1.0, 26.0) : 0.0;
  if (vLife <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;
export const SPARK_FRAG = /* glsl */ `
in float vLife;
layout(location = 0) out vec4 outColour;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  outColour = vec4(mix(CORAL * 2.0, PAPER * 3.0, vLife) * a * a * vLife * 2.0, 1.0);
}
`;

export const DUST_VERT = /* glsl */ `
in vec3 aSeed;
uniform float uPx;
uniform float uDust;
out float vA;
void main() {
  vec3 box = vec3(70.0, 26.0, 70.0);
  vec3 p = aSeed * box;
  p.y += sin(uTime * 0.3 + aSeed.x * 40.0) * 0.8;
  p.xz += vec2(sin(uTime * 0.21 + aSeed.z * 30.0), cos(uTime * 0.17 + aSeed.x * 30.0)) * 1.2;
  vec3 c = vec3(cameraPosition.x, 12.0, cameraPosition.z);
  p = mod(p - c + box * 0.5, box) - box * 0.5 + c;
  vec4 q = viewMatrix * vec4(p, 1.0);
  float d = -q.z;
  vA = uDust * smoothstep(34.0, 12.0, d) * smoothstep(0.6, 3.0, d) * (0.3 + 0.7 * fract(aSeed.y * 7.3));
  gl_Position = projectionMatrix * q;
  gl_PointSize = clamp(uPx * 0.045 / max(d, 0.3), 1.0, 14.0);
}
`;
export const DUST_FRAG = /* glsl */ `
in float vA;
layout(location = 0) out vec4 outColour;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  outColour = vec4(PAPER * smoothstep(1.0, 0.1, d) * vA * 0.5, 1.0);
}
`;

export const HALO_VERT = /* glsl */ `
out vec2 vQ;
void main() {
  vQ = position.xy;
  vec4 c = viewMatrix * vec4(0.0, swell(vec2(0.0)) + 2.0, 0.0, 1.0);
  c.xy += position.xy * vec2(88.0, 46.0);
  gl_Position = projectionMatrix * c;
}
`;
export const HALO_FRAG = /* glsl */ `
in vec2 vQ;
layout(location = 0) out vec4 outColour;
void main() {
  float d = length(vQ);
  float a = pow(max(1.0 - d, 0.0), 2.6);
  outColour = vec4((CORAL * 0.75 + PINK * 0.5 * pow(a, 3.0)) * a * uDawn * (1.0 - uFlood) * 0.85, 1.0);
}
`;

export const FLARE_VERT = /* glsl */ `
uniform vec3 uGem;
uniform float uFlare;
out vec2 vQ;
void main() {
  vQ = position.xy;
  vec4 c = viewMatrix * vec4(uGem + vec3(0.0, 0.12, 0.0), 1.0);
  c.xy += position.xy * 5.2 * (0.6 + 0.4 * uFlare);
  c.z += 1.4;
  gl_Position = projectionMatrix * c;
}
`;
export const FLARE_FRAG = /* glsl */ `
in vec2 vQ;
uniform float uFlare;
layout(location = 0) out vec4 outColour;
void main() {
  float d = length(vQ);
  float core = exp(-d * d * 420.0) * 4.0;
  float glow = pow(max(1.0 - d, 0.0), 4.0) * 0.28;
  float streak = exp(-abs(vQ.y) * 90.0) * pow(max(1.0 - abs(vQ.x), 0.0), 5.0) * 0.9;
  outColour = vec4((PAPER * core + mix(CORAL, PINK, 0.4) * (glow + streak)) * uFlare, 1.0);
}
`;

/* ------------------------------------------------------------------ */
/* Finishing.                                                            */
/* ------------------------------------------------------------------ */

export const POST_VERT = /* glsl */ `
precision highp float;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const DOWN_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out vec4 outColour;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uFirst;
vec3 tap(vec2 o) { return min(texture(uTex, vUv + o * uTexel).rgb, vec3(24.0)); }
void main() {
  vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2));
  vec3 d = tap(vec2(-2, 0)), e = tap(vec2(0)), f = tap(vec2(2, 0));
  vec3 g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
  vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1, -1)), m = tap(vec2(1, -1));
  vec3 s = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  if (uFirst > 0.5) {
    float v = max(s.r, max(s.g, s.b));
    s *= smoothstep(0.55, 1.5, v);
  }
  outColour = vec4(s, 1.0);
}
`;

export const UP_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out vec4 outColour;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uGain;
void main() {
  vec3 s = texture(uTex, vUv).rgb * 4.0;
  s += (texture(uTex, vUv + vec2(uTexel.x, 0.0)).rgb + texture(uTex, vUv - vec2(uTexel.x, 0.0)).rgb
      + texture(uTex, vUv + vec2(0.0, uTexel.y)).rgb + texture(uTex, vUv - vec2(0.0, uTexel.y)).rgb) * 2.0;
  s += texture(uTex, vUv + uTexel).rgb + texture(uTex, vUv - uTexel).rgb
     + texture(uTex, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture(uTex, vUv + vec2(-uTexel.x, uTexel.y)).rgb;
  outColour = vec4(s / 16.0 * uGain, 1.0);
}
`;

export const FINISH_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out vec4 outColour;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomAmt;
uniform float uRush;     // speed smear towards the edges
uniform float uSplit;    // lens fringing
uniform float uVignette;
uniform float uGrain;
uniform float uSeed;
uniform float uFade;     // 1 is black
uniform vec2 uCentre;

vec3 scene(vec2 uv) {
  vec2 d = (uv - uCentre) * uSplit * dot(uv - uCentre, uv - uCentre);
  return vec3(texture(uScene, uv + d).r, texture(uScene, uv).g, texture(uScene, uv - d).b);
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/* Straight through until it is nearly white, then a soft shoulder, so the brand
   colours arrive on screen as themselves. */
vec3 shoulder(vec3 c) {
  float m = max(c.r, max(c.g, c.b));
  const float a = 0.82;
  if (m <= a) return c;
  float t = a + (1.0 - a) * (1.0 - exp(-(m - a) / (1.0 - a) * 0.62));
  vec3 k = c * (t / m);
  return mix(k, vec3(t), smoothstep(1.0, 9.0, m) * 0.75);
}
void main() {
  vec3 c;
  if (uRush > 0.002) {
    vec2 v = (vUv - uCentre) * uRush;
    float j = hash(gl_FragCoord.xy + uSeed) ;
    c = vec3(0.0);
    for (int i = 0; i < 9; i++) c += scene(vUv - v * (float(i) + j) / 9.0);
    c /= 9.0;
  } else {
    c = scene(vUv);
  }
  c += texture(uBloom, vUv).rgb * uBloomAmt;
  vec2 q = (vUv - 0.5) * vec2(1.05, 1.0);
  c *= 1.0 - uVignette * smoothstep(0.25, 0.95, length(q));
  c = shoulder(c);
  c = mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  c += (hash(gl_FragCoord.xy + uSeed * 91.7) - 0.5) * uGrain;
  outColour = vec4(c * (1.0 - uFade), 1.0);
}
`;
