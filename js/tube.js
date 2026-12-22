// Video engines. Both take frames one at a time and produce a finished picture every `sub` frames:
//   Tube   light charges a plate, a beam scans the charge off, electronics draw the signal
//   Movie  a rotating shutter collects light onto film, then the photo model develops each frame
import { HEAD, shrink, blur } from './gl.js';
import { COMMON, UNPHONE } from './film.js';
import { LOOKS, DEFAULTS } from './looks.js';

const INGEST = HEAD + `uniform sampler2D uT; uniform int uRot; uniform vec2 uOut; out vec4 o;
vec2 turn(vec2 uv){ return uRot == 90 ? vec2(uv.y, 1.0 - uv.x) : uRot == 180 ? 1.0 - uv : uRot == 270 ? vec2(1.0 - uv.y, uv.x) : uv; }
void main(){ vec2 S = vec2(textureSize(uT, 0)), Su = (uRot == 90 || uRot == 270) ? S.yx : S, r = Su / uOut; ivec2 n = clamp(ivec2(ceil(r * 0.5)), 1, 4); vec4 s = vec4(0.0);
  for (int y = 0; y < n.y; y++) for (int x = 0; x < n.x; x++) s += texture(uT, turn((gl_FragCoord.xy - 0.5 + (vec2(x, y) + 0.5) / vec2(n)) / uOut)); o = s / float(n.x * n.y); }`;
export function ingest(g, src, rot, w, h) { return g.run(INGEST, { uT: src, uRot: rot, uOut: [w, h] }, g.tex(w, h, 'u8')); }

const STEP = COMMON + `uniform sampler2D uF, uQ, uS; uniform vec3 uRead; uniform float uGain, uGamma, uBoost, uSub, uBeam, uFull, uDark, uBurn, uKeep; uniform vec2 uBand; uniform bool uSlide, uFirst; layout(location=0) out vec4 oQ; layout(location=1) out vec4 oS;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec3 v = texelFetch(uF, p, 0).rgb; vec4 Q = texelFetch(uQ, p, 0), S = texelFetch(uS, p, 0);
  vec3 t = clamp((v - 0.8) / 0.2, 0.0, 1.0), L = pow(toLinear(v) * (1.0 + uBoost * t * t) * uGain + 1e-9, vec3(uGamma)) / uSub;       // phone video clips highlights: near-white is assumed brighter
  if (uFirst) Q = vec4(L * uSub, 0.0);
  float y = gl_FragCoord.y; bool here = y > uBand.x && y < uBand.y; float before = here && uSlide ? (y - uBand.x) / (uBand.y - uBand.x) : 1.0;   // the beam arrives part-way through this slice of light
  vec3 q = Q.rgb + L * before; float burn = Q.a * uKeep;
  if (here) { float over = max(max(q.r, max(q.g, q.b)) - uFull, 0.0); burn = min(burn + uBurn * over, 1.5); q = min(q, uFull);
    vec3 r = min(q * uRead * (1.0 - uDark * 0.03 / (q + 0.03)), uBeam); q -= r; S = vec4(r, over); q += L * (1.0 - before); }
  oQ = vec4(q, burn); oS = S; }`;
const GLOW = HEAD + `uniform sampler2D uQ, uS; uniform vec3 uBurn; out vec4 o; void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec4 s = texelFetch(uS, p, 0); vec3 S = s.rgb + texelFetch(uQ, p, 0).a * uBurn; o = vec4(max(max(S.r, max(S.g, S.b)) - 0.9, 0.0) + 0.15 * s.a, 0.0, 0.0, 1.0); }`;
const SIGNAL = COMMON + `uniform sampler2D uQ, uS, uG; uniform vec3 uBurn, uCast; uniform float uHalo, uVig, uBlack; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec2 Z = vec2(textureSize(uS, 0)), uv = gl_FragCoord.xy / Z, d = 2.0 * uv - 1.0;
  vec3 x = texelFetch(uS, p, 0).rgb + texelFetch(uQ, p, 0).a * uBurn + uHalo * texture(uG, uv).r; x *= 1.0 - 0.5 * uVig * dot(d, d);
  vec3 y = mix(x, 0.75 + 0.25 * (1.0 - exp(-(x - 0.75) / 0.25)), step(0.75, x)); y = clamp((uBlack + (1.0 - uBlack) * pow(clamp(y, 0.0, 1.0), vec3(1.0 / 2.2))) * uCast, 0.0, 1.0);
  float Y = dot(y, vec3(0.299, 0.587, 0.114)); o = vec4(Y, (y.r - Y) * 0.713, (y.b - Y) * 0.564, 1.0); }`;
const NOISE = COMMON + `uniform uint uSeed; out vec4 o; void main(){ o = vec4(normal4(uvec4(uvec2(gl_FragCoord.xy), uSeed, 3u)).xyz, 1.0); }`;
const SCREEN = COMMON + `uniform sampler2D uY, uC, uN; uniform float uShift, uSat, uNoise; out vec4 o;
vec2 chroma(float dx){ vec2 Z = vec2(textureSize(uC, 0)), uv = gl_FragCoord.xy / vec2(textureSize(uY, 0)); float x = (uv.x - dx) * Z.x - 0.5, i = floor(x), f = x - i; vec2 s = vec2(0.0);
  vec4 w = vec4(((2.0 - f) * f - 1.0) * f, (3.0 * f - 5.0) * f * f + 2.0, ((4.0 - 3.0 * f) * f + 1.0) * f, (f - 1.0) * f * f) * 0.5;
  for (int k = 0; k < 4; k++) s += w[k] * texture(uC, vec2((i + float(k) - 0.5) / Z.x, uv.y)).yz; return s; }
void main(){ vec2 uv = gl_FragCoord.xy / vec2(textureSize(uY, 0)); float Y = texelFetch(uY, ivec2(gl_FragCoord.xy), 0).r; Y = clamp(Y + texture(uN, uv).r * uNoise * 1.9 * (0.4 + 0.6 * (1.0 - Y)), 0.0, 1.0);
  float r = uSat * chroma(uShift).x, b = uSat * chroma(-0.5 * uShift).y; o = vec4(Y + 1.403 * r, Y - 0.714 * r - 0.344 * b, Y + 1.773 * b, 1.0); }`;
const COLLECT = COMMON + UNPHONE + `uniform sampler2D uF, uA; uniform float uW; uniform vec3 uBal; uniform vec2 uOff; uniform bool uFirst; out vec4 o;
void main(){ vec3 v = texture(uF, (gl_FragCoord.xy + uOff) / vec2(textureSize(uF, 0))).rgb; o = vec4((uFirst ? vec3(0.0) : texelFetch(uA, ivec2(gl_FragCoord.xy), 0).rgb) + uW * uBal * unphone(v, 13.0), 1.0); }`;

export class Tube {
  static rate = 30;
  constructor(g, w, h, preset) { this.g = g; this.w = w; this.h = h; this.p = preset; this.k = Math.min(w, h) / 1080; this.n = 0; this.frame = 0; this.Q = g.tex(w, h, 'f16'); this.S = g.tex(w, h, 'f16'); }
  push(f, s, sub, ev) {
    const g = this.g, p = this.p, Q = g.tex(this.w, this.h, 'f16'), S = g.tex(this.w, this.h, 'f16'), slide = sub >= 4;
    const band = slide ? [Math.round(this.h * s / sub), Math.round(this.h * (s + 1) / sub)] : s === sub - 1 ? [0, this.h] : [-2, -1];
    g.run(STEP, { uF: f, uQ: this.Q, uS: this.S, uRead: p.discharge, uGain: 2 ** ev, uGamma: p.gamma, uBoost: p.boost, uSub: sub, uBeam: p.beam, uFull: p.full, uDark: p.darkLag, uBurn: p.burnRate, uKeep: s === 0 ? p.burnKeep : 1, uBand: band, uSlide: slide, uFirst: this.n++ === 0 }, [Q, S]);
    g.release(this.Q, this.S); this.Q = Q; this.S = S;
  }
  finish() {
    const g = this.g, p = this.p, { w, h, k } = this;
    const a = g.run(GLOW, { uQ: this.Q, uS: this.S, uBurn: p.burn }, g.tex(w, h, 'f16')), G = blur(g, shrink(g, a, w / 4, h / 4), p.haloSize * k, { free: true }); g.release(a);
    const y = g.run(SIGNAL, { uQ: this.Q, uS: this.S, uG: G, uBurn: p.burn, uCast: p.cast, uHalo: p.halo, uVig: p.vignette, uBlack: p.black }, g.tex(w, h, 'f16'));
    const C = shrink(g, y, w / (p.chroma * k), h), Y = blur(g, y, [p.soft * k, 0, 0], { free: true, vertical: [p.soft * k * 0.5, 0, 0] });
    const n = g.run(NOISE, { uSeed: this.frame++ }, g.tex(Math.round(w / (2 * k)), Math.round(h / (2 * k)), 'f16')), N = blur(g, n, 1, { free: true, vertical: 0.3 });
    const o = g.run(SCREEN, { uY: Y, uC: C, uN: N, uShift: p.shift * k / w, uSat: p.sat, uNoise: p.noise }, g.tex(w, h, 'u8'));
    g.release(G, C, Y, N);
    return o;
  }
  free() { this.g.release(this.Q, this.S); }
}

export class Movie {
  static rate = 24;
  constructor(g, w, h, preset, photo) { this.g = g; this.w = w; this.h = h; this.p = preset; this.photo = photo; this.frame = 0; this.look = LOOKS.find(l => l.id === preset.look); this.A = null; }
  push(f, s, sub, ev, stock) {
    const g = this.g, open = Math.max(1, Math.round(sub / 2));
    this.ev = ev;
    if (s >= open) return;
    if (s === 0) { const r = () => (Math.random() + Math.random() + Math.random() - 1.5) * 2, u = 0.0011 * this.w; this.off = [r() * u * 0.6, r() * u]; }   // the film never stops in exactly the same place
    const A = g.run(COLLECT, { uF: f, uA: this.A || this.photo.blank, uW: 1 / open, uBal: stock.imageBalance, uOff: this.off, uFirst: s === 0 }, g.tex(this.w, this.h, 'f16'));
    g.release(this.A); this.A = A;
  }
  finish(settings = {}) { this.photo.useTexture(this.A); return this.photo.render(this.look, { ...DEFAULTS, format: this.p.format, ...settings, ev: this.ev }, { long: Math.max(this.w, this.h), seed: ++this.frame + 100, fast: true }); }
  free() { this.photo.useTexture(null); this.g.release(this.A); }
}
