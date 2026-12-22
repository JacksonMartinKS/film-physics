// Instant print: exposure -> chemistry spread by rollers -> dyes racing to the surface -> a print you look at
// by reflected light. `minutes` and `temp` can change freely without redoing the exposure.
import { HEAD, blur, shrink } from './gl.js';
import { COMMON, ndtri, mulMV, rng, smoothNoise, toHalf } from './film.js';
import { inv3 } from './dng.js';
import { INSTANT as C, LENSES } from './looks.js';

const v3 = f => [0, 1, 2].map(f), R = 8.314, T0 = 293.15;
const speedup = (temp, energy) => Math.exp(-energy / R * (1 / (temp + 273.15) - 1 / T0));
const risen = (p, trap, rise, t) => { const a = trap * p + rise; return rise / a * (1 - Math.exp(-a * t)); };
export const DYE_MAX = mulMV(inv3(C.dyes), [C.blackDensity, C.blackDensity, C.blackDensity]);
export function rates(temp, minutes) {
  return { rise: v3(c => C.rise[c] * speedup(temp, C.energyRise[c])), trap: v3(c => C.trap * C.rise[c] * speedup(temp, C.energyTrap[c])),
    fog: C.fog.map(f => f * speedup(temp, C.energyFog)), veil: C.veil * Math.exp(-minutes * speedup(temp, C.energyVeil) / C.veilMinutes) };
}
// Layer speeds are set once, so mid grey prints as neutral 18% grey after 15 minutes at 20 C.
const LN_MID = (() => {
  const k = rates(20, 15), dye = mulMV(inv3(C.dyes), v3(c => Math.log10(C.white[c] / 0.18) - k.veil * C.veilColour[c]));
  return v3(c => {
    let lo = 0, hi = 1; const want = dye[c] / DYE_MAX[c];
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (risen(m, k.trap[c], k.rise[c], 15) > want) lo = m; else hi = m; }
    const p = Math.min(Math.max(((lo + hi) / 2 - k.fog[c]) / (1 - k.fog[c]), 1e-6), 1 - 1e-6);
    return Math.log(0.18 * (C.sens[c * 3] + C.sens[c * 3 + 1] + C.sens[c * 3 + 2])) - C.latitude * ndtri(p);
  });
})();

const CROP = HEAD + `uniform sampler2D uT; uniform vec2 uOrigin; out vec4 o; void main(){ o = texelFetch(uT, ivec2(gl_FragCoord.xy + uOrigin), 0); }`;
const EXPOSE = COMMON + `uniform sampler2D uT; uniform mat3 uS; uniform vec3 uMid; uniform float uLat; out vec4 o;
void main(){ vec3 E = uS * texelFetch(uT, ivec2(gl_FragCoord.xy), 0).rgb; o = vec4(ndtr((log(max(E, vec3(1e-7))) - uMid) / uLat), 1.0); }`;
// Dye that has reached the surface, per layer; alpha = how well the chemistry covered this spot.
const RISE = COMMON + `uniform sampler2D uP, uLine; uniform vec3 uTrap, uRise, uFog, uMax; uniform float uMin, uMM, uLen, uReach, uFinger, uEdgeMM, uEdgeLoss, uGap, uTurn; uniform vec4 uSpeck[8]; uniform int uSpecks; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec2 S = vec2(textureSize(uP, 0)); float x = gl_FragCoord.x * uMM, y = (S.y - gl_FragCoord.y) * uMM;      // y runs from the pod
  vec4 l = texture(uLine, vec2(gl_FragCoord.x / S.x, 0.5)); float gap = 1.0 + uGap * l.r, supply = gap * (1.0 - uEdgeLoss * exp(-min(x, uLen - x) / uEdgeMM));
  float cov = ndtr((uReach * supply * uLen + uFinger * l.g - y) / 0.12), h = gap * (1.0 - 0.1 * y / uLen);
  for (int i = 0; i < uSpecks; i++) { float d = mod(y - uSpeck[i].y + 0.5 * uTurn, uTurn) - 0.5 * uTurn, e = x - uSpeck[i].x; cov *= 1.0 - 0.95 * exp(-(e * e + d * d) / 0.405); }
  vec3 pe = texelFetch(uP, p, 0).rgb; pe += (1.0 - pe) * uFog; vec3 r = uRise / (h * h), a = uTrap * pe + r;
  o = vec4(uMax * r / a * (1.0 - exp(-a * uMin)) * cov, cov); }`;
const LOOK = COMMON + `uniform sampler2D uD, uP, uL; uniform mat3 uDyes; uniform vec3 uVeil, uWhite, uBare, uFrame, uMax; uniform float uPxMM; uniform vec2 uInset; uniform int uView; out vec4 o;
float box(vec2 p, vec2 a, vec2 b, float s){ vec2 q = 1.0 / (1.0 + exp(-(p - a) / s)) * (1.0 / (1.0 + exp((p - b) / s))); return q.x * q.y; }
void main(){ vec2 p = gl_FragCoord.xy - uInset, S = vec2(textureSize(uD, 0)); vec3 c; vec4 rnd = uniform4(uvec4(uvec2(gl_FragCoord.xy), 7u, 9u));
  if (all(greaterThanEqual(p, vec2(0.0))) && all(lessThan(p, S))) { ivec2 i = ivec2(p); vec4 d = texelFetch(uD, i, 0);
    if (uView == 1) c = toSRGB(texture(uL, p / S).rgb);
    else if (uView >= 2 && uView <= 4) c = vec3(texelFetch(uP, i, 0)[4 - uView]);
    else if (uView >= 5 && uView <= 7) { vec3 k = vec3(0.0); k[7 - uView] = d[7 - uView]; c = toSRGB(uWhite * pow(vec3(10.0), -(uDyes * k))); }
    else { c = uWhite * pow(vec3(10.0), -(uDyes * d.rgb + uVeil * d.a)); c = mix(uBare, c, d.a); if (uInset.x > 0.0) c *= 0.88 + 0.12 * box(p, vec2(0.0), S, 0.12 * uPxMM); c = toSRGB(c); } }
  else { c = uFrame * (1.0 + 0.012 * (rnd.x - 0.5)); float e = box(p, vec2(0.0), S, 0.10 * uPxMM); c = toSRGB(c * (1.0 - 0.10 * e)); }
  o = vec4(c + (rnd.xyz - 0.5) / 255.0, 1.0); }`;

export class InstantPrint {
  constructor(photo) { this.photo = photo; this.g = photo.g; }
  clear() { this.g.release(this.P, this.L); this.P = this.L = null; this.key = ''; }

  // `size` is the side of the square picture area in pixels.
  render(look, a, { size, view = 0, seed = 7 }) {
    const g = this.g, ph = this.photo, [W, H] = ph.full, n = Math.min(size, Math.min(W, H)), mm = C.imageMM / n;
    const lens = LENSES[a.lens || look.lens], key = [n, a.ev, a.lens, a.shift, a.mist, a.fnum, a.blades, ph.id].join();
    if (this.key !== key || !this.P) {
      this.clear();
      const s = ph.scene(n * Math.max(W, H) / Math.min(W, H), [1, 1, 1], [1, 1, 1]), m = Math.min(s.w, s.h), k = (1 + a.shift) / 2;
      const sq = g.run(CROP, { uT: s, uOrigin: [Math.round((s.w - m) * k), Math.round((s.h - m) * k)] }, g.tex(m, m, 'f16'));
      const cfg = { ...lens, ...(lens.fnum ? { fnum: a.fnum, blades: a.blades } : {}), ...(lens.mist ? { mist: a.mist } : {}) };
      if (n > 1800) { ph.forget(1800); g.trim(); }
      this.L = ph.lens(sq, cfg, 2 ** a.ev, mm * 1000); g.release(sq);
      this.P = g.run(EXPOSE, { uT: this.L, uS: C.sens, uMid: LN_MID, uLat: C.latitude }, g.tex(m, m, 'f16')); this.key = key;
    }
    const S = this.P.w, px = C.imageMM / S, k = rates(a.temp, a.minutes), r = rng(seed), N = 1024;
    if (!this.line || this.seed !== seed) {
      const gap = smoothNoise(N, 12 / C.imageMM * N, r), fin = smoothNoise(N, 1.5 / C.imageMM * N, r), d = new Float32Array(N * 4);
      for (let i = 0; i < N; i++) { d[i * 4] = gap[i]; d[i * 4 + 1] = fin[i]; }
      this.g.drop(this.line); this.line = g.tex(N, 1, 'f16', toHalf(d)); this.seed = seed;
      this.specks = Array.from({ length: 8 }, () => [(0.05 + 0.9 * r()) * C.imageMM, r() * C.rollerMM, 0, 0]).flat();
    }
    let D = g.run(RISE, { uP: this.P, uLine: this.line, uTrap: k.trap, uRise: k.rise, uFog: k.fog, uMax: DYE_MAX, uMin: a.minutes, uMM: px, uLen: C.imageMM, uReach: C.reach, uFinger: C.fingerMM, uEdgeMM: C.edgeMM, uEdgeLoss: C.edgeLoss, uGap: C.gapVar, uTurn: C.rollerMM, uSpeck: this.specks, uSpecks: Math.round(a.dirt) }, g.tex(S, S, 'f16'));
    D = blur(g, D, C.spread.map(v => v / 1000 / px), { free: true });
    const b = a.border ? Math.round(C.borderMM / px) : 0;
    const out = g.run(LOOK, { uD: D, uP: this.P, uL: this.L, uDyes: C.dyes, uVeil: C.veilColour.map(v => v * k.veil), uWhite: C.white, uBare: C.bare, uFrame: C.frame, uMax: DYE_MAX, uPxMM: 1 / px, uInset: [b, b], uView: view }, g.tex(S + 2 * b, S + 2 * b, 'u8'));
    g.release(D);
    return out;
  }
}
