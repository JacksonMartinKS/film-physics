// Photo pipeline: scene light -> lens -> film layers -> development -> print. Everything runs on the GPU in
// linear light, in film units (micrometres), so one model holds at any size.
import { HEAD, shrink, blur, wideBlur } from './gl.js';
import { STOCKS, LENSES, FORMATS } from './looks.js';

// ---------- maths shared with the shaders ----------
export function ndtr(x) {
  const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.5 * z);
  const r = 0.5 * t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x > 0 ? 1 - r : r;
}
export function ndtri(p) { let a = -9, b = 9; for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (ndtr(m) < p) a = m; else b = m; } return (a + b) / 2; }
const v3 = f => [0, 1, 2].map(f), sum = a => a.reduce((x, y) => x + y, 0);
export const mulMV = (m, v) => v3(r => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2]);
export function rng(seed) { let s = seed >>> 0 || 1; return () => { s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const normal = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
// Smooth unit-variance noise along a line of n samples, with features about `scale` samples wide.
export function smoothNoise(n, scale, r) {
  const k = Math.max(4, Math.ceil(n / scale) + 4), a = Array.from({ length: k }, () => normal(r)), o = new Float32Array(n);
  for (let i = 0; i < n; i++) { const u = i / n * (k - 4) + 1, j = Math.floor(u), f = u - j, p = a.slice(j - 1, j + 3); o[i] = p[1] + 0.5 * f * (p[2] - p[0] + f * (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3] + f * (3 * (p[1] - p[2]) + p[3] - p[0]))); }
  const m = sum([...o]) / n, s = Math.sqrt(sum([...o].map(v => (v - m) ** 2)) / n) || 1;
  return o.map(v => (v - m) / s);
}

const COMMON = HEAD + `
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
float ndtr(float x){ float z = abs(x) * 0.70710678, t = 1.0 / (1.0 + 0.5 * z);
  float r = 0.5 * t * exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x > 0.0 ? 1.0 - r : r; }
vec3 ndtr(vec3 x){ return vec3(ndtr(x.x), ndtr(x.y), ndtr(x.z)); }
uvec4 pcg(uvec4 v){ v = v * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; v ^= v >> 16u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; return v; }
vec4 uniform4(uvec4 s){ return (vec4(pcg(s) >> 8u) + 0.5) / 16777216.0; }
vec4 normal4(uvec4 s){ vec4 u = uniform4(s); vec2 r = sqrt(-2.0 * log(u.xy)), a = 6.2831853 * u.zw; return vec4(r * cos(a), r * sin(a)); }
vec3 toLinear(vec3 v){ return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(0.04045, v)); }
vec3 toSRGB(vec3 x){ x = clamp(x, 0.0, 1.0); return mix(x * 12.92, 1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, x)); }
`;
// Phones brighten midtones and squeeze highlights before saving a picture. This undoes it: the curve was measured from
// five night scenes shot as RAW and JPEG at once on a Pixel 9 Pro (agreement within 0.15 stops up to about two thirds
// of white). Axes are log2 of linear brightness. A clipped light is taken as `lamp` times white: about 30 in the RAWs.
export const UNPHONE = `
const float PV[11] = float[11](-7.0, -6.0, -5.0, -4.0, -3.0, -2.5, -2.0, -1.5, -1.0, -0.5, 0.0), PX[11] = float[11](-6.60, -5.80, -5.00, -4.15, -3.60, -3.24, -2.69, -2.09, -1.50, -0.50, 0.90);
vec3 unphone(vec3 v, float lamp){ vec3 x = toLinear(v); float Y = dot(x, LUMA), l = log2(max(Y, 1e-5)), y = l + 0.4; for (int i = 0; i < 10; i++) if (l >= PV[i]) y = mix(PX[i], PX[i + 1], clamp((l - PV[i]) / (PV[i + 1] - PV[i]), 0.0, 1.0));
  float t = clamp((max(v.r, max(v.g, v.b)) - 0.92) / 0.08, 0.0, 1.0); return x * exp2(y - l) * (1.0 + (lamp / 1.87 - 1.0) * t * t); }
`;
export { COMMON };

// ---------- 0. scene light ----------
const UNPACK = HEAD + `uniform usampler2D uQ; uniform vec4 uBlack; uniform float uWhite; uniform vec4 uSite; out vec4 o;
void main(){ vec4 v = (vec4(texelFetch(uQ, ivec2(gl_FragCoord.xy), 0)) - uBlack) / (uWhite - uBlack); vec3 c = vec3(0.0), n = vec3(0.0);
  for (int i = 0; i < 4; i++) { int k = int(uSite[i]); c[k] += v[i]; n[k] += 1.0; } o = vec4(c / n, 0.0); }`;
const POINT_VS = `#version 300 es
layout(location=0) in vec2 aPos; layout(location=1) in vec3 aCol; uniform vec2 uSize; flat out vec3 vCol;
void main(){ vCol = aCol; gl_PointSize = 1.0; gl_Position = vec4((aPos + 0.5) / uSize * 2.0 - 1.0, 0.0, 1.0); }`;
const POINT_FS = HEAD + `flat in vec3 vCol; out vec4 o; void main(){ o = vec4(min(vCol, vec3(6e4)), 1.0); }`;

// Full-size colour from the Bayer mosaic: gradient-corrected bilinear (Malvar, He and Cutler 2004). Where a
// site was clipped, the rebuilt light from the half-size pass is used instead.
const DEMOSAIC = HEAD + `uniform usampler2D uQ; uniform sampler2D uHalf; uniform vec4 uBlack; uniform float uWhite; uniform vec4 uSite; out vec4 o; ivec2 S;
float m(ivec2 p){ p = abs(p); p = S - 1 - abs(S - 1 - p); int i = (p.y & 1) * 2 + (p.x & 1); return (float(texelFetch(uQ, p >> 1, 0)[i]) - uBlack[i]) / (uWhite - uBlack[i]); }
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); S = textureSize(uQ, 0) * 2; vec4 h = texelFetch(uHalf, p >> 1, 0); if (h.a > 0.0) { o = h; return; }
  int me = int(uSite[(p.y & 1) * 2 + (p.x & 1)]); float c = m(p);
  float n = m(p + ivec2(0,-1)), s = m(p + ivec2(0,1)), w = m(p + ivec2(-1,0)), e = m(p + ivec2(1,0));
  float nn = m(p + ivec2(0,-2)), ss = m(p + ivec2(0,2)), ww = m(p + ivec2(-2,0)), ee = m(p + ivec2(2,0));
  float d = m(p + ivec2(-1,-1)) + m(p + ivec2(1,-1)) + m(p + ivec2(-1,1)) + m(p + ivec2(1,1));
  vec3 r;
  if (me == 1) { float horiz = (5.0*c + 4.0*(w+e) - ww - ee - d + 0.5*(nn+ss)) / 8.0, vert = (5.0*c + 4.0*(n+s) - nn - ss - d + 0.5*(ww+ee)) / 8.0;
    int side = int(uSite[(p.y & 1) * 2 + ((p.x + 1) & 1)]); r = side == 0 ? vec3(horiz, c, vert) : vec3(vert, c, horiz); }
  else { float g = (4.0*c + 2.0*(n+s+w+e) - nn - ss - ww - ee) / 8.0, x = (6.0*c + 2.0*d - 1.5*(nn+ss+ww+ee)) / 8.0; r = me == 0 ? vec3(c, g, x) : vec3(x, g, c); }
  o = vec4(max(r, 0.0), 0.0); }`;

const SCENE = COMMON + `uniform sampler2D uCam, uShade; uniform bool uHasShade, uHasWarp; uniform float uK[6]; uniform vec2 uCentre; uniform vec4 uArea; uniform vec2 uSensor;
uniform vec3 uMul; uniform mat3 uM; uniform float uGain; uniform int uTurn; uniform vec4 uGrid; out vec4 o;
// Bicubic for detail. Next to anything brighter than white it switches to bilinear, which never overshoots and keeps
// the total light the same.
vec3 bicubic(vec2 uv){ vec2 S = vec2(textureSize(uCam, 0)), p = uv * S - 0.5, i = floor(p), f = p - i; ivec2 M = ivec2(S) - 1; vec3 acc = vec3(0.0), top = vec3(0.0);
  vec4 wx = vec4(((2.0 - f.x) * f.x - 1.0) * f.x, (3.0 * f.x - 5.0) * f.x * f.x + 2.0, ((4.0 - 3.0 * f.x) * f.x + 1.0) * f.x, (f.x - 1.0) * f.x * f.x) * 0.5;
  vec4 wy = vec4(((2.0 - f.y) * f.y - 1.0) * f.y, (3.0 * f.y - 5.0) * f.y * f.y + 2.0, ((4.0 - 3.0 * f.y) * f.y + 1.0) * f.y, (f.y - 1.0) * f.y * f.y) * 0.5;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { vec3 v = texelFetch(uCam, clamp(ivec2(i) + ivec2(x, y) - 1, ivec2(0), M), 0).rgb; acc += wx[x] * wy[y] * v; top = max(top, v); }
  return max(top.r, max(top.g, top.b)) > 1.0 ? texture(uCam, uv).rgb : max(acc, 0.0); }
void main(){ vec2 uv = gl_FragCoord.xy / vec2(uSensor);               // upright picture
  if (uTurn == 3) uv = 1.0 - uv; else if (uTurn == 6) uv = vec2(uv.y, 1.0 - uv.x); else if (uTurn == 8) uv = vec2(1.0 - uv.y, uv.x);
  vec3 c;
  if (uHasWarp) { vec2 S = vec2(textureSize(uCam, 0)) / uArea.zw, u = uArea.xy + uv * uArea.zw, far = max(uCentre, 1.0 - uCentre) * S; float m = length(far); vec2 d = (u - uCentre) * S / m; float r2 = dot(d, d);
    float f = uK[0] + r2 * (uK[1] + r2 * (uK[2] + r2 * uK[3])); vec2 t = vec2(uK[4] * 2.0 * d.x * d.y + uK[5] * (r2 + 2.0 * d.x * d.x), uK[5] * 2.0 * d.x * d.y + uK[4] * (r2 + 2.0 * d.y * d.y));
    u = uCentre + (d * f + t) * m / S; uv = (u - uArea.xy) / uArea.zw; c = bicubic(uv); }
  else c = texture(uCam, uv).rgb;
  if (uHasShade) { vec2 G = vec2(textureSize(uShade, 0)), g = ((uArea.xy + uv * uArea.zw) - uGrid.zw) / uGrid.xy; c *= texture(uShade, (g + 0.5) / G).rgb; }
  o = vec4(clamp(uM * (c * uMul), 0.0, 3e4 / uGain) * uGain, 1.0); }`;

const FROM_IMAGE = COMMON + UNPHONE + `uniform sampler2D uT, uMap; uniform bool uHasMap, uMeasured; uniform vec3 uMin, uMax, uGamma, uOffS, uOffH, uBal; out vec4 o;
void main(){ vec2 uv = gl_FragCoord.xy / vec2(textureSize(uT, 0)); vec3 v = texelFetch(uT, ivec2(gl_FragCoord.xy), 0).rgb, x;
  if (uMeasured) x = max((toLinear(v) + uOffS) * exp2(mix(uMin, uMax, pow(texture(uMap, uv).rgb, 1.0 / uGamma))) - uOffH, 0.0);        // the file holds the scene's real light
  else { float lamp = 13.0;
    // A phone's own gain map stops at two or three times white, but it does tell a lamp (at that limit) from white paper.
    if (uHasMap) { vec3 g = pow(texture(uMap, uv).rgb, 1.0 / uGamma); lamp = mix(1.87, 30.0, smoothstep(0.80, 0.98, max(g.r, max(g.g, g.b))) * clamp(max(uMax.r, max(uMax.g, uMax.b)), 0.0, 1.0)); }
    x = unphone(v, lamp); }
  o = vec4(x * uBal, 1.0); }`;

const PLAIN = COMMON + `uniform sampler2D uT; uniform float uGain; uniform vec2 uOrigin; out vec4 o; void main(){ o = vec4(toSRGB(texelFetch(uT, ivec2(gl_FragCoord.xy + uOrigin), 0).rgb * uGain), 1.0); }`;

// ---------- 1. lens ----------
const LENS = COMMON + `uniform sampler2D uT; uniform float uGain, uVig, uFringe; out vec4 o;
void main(){ vec2 S = vec2(textureSize(uT, 0)), uv = gl_FragCoord.xy / S, d = (uv - 0.5) * S; float r2 = dot(d, d) / (0.25 * dot(S, S)), a = 1.0 / sqrt(1.0 - uVig) - 1.0, v = 1.0 / (1.0 + a * r2);
  vec3 c = texture(uT, uv).rgb; if (uFringe > 0.0) { c.r = texture(uT, 0.5 + (uv - 0.5) * (1.0 - uFringe)).r; c.b = texture(uT, 0.5 + (uv - 0.5) * (1.0 + uFringe)).b; }
  o = vec4(min(c * uGain * v * v, vec3(3e4)), 1.0); }`;
const ADD = HEAD + `uniform sampler2D uA, uB, uC, uD; uniform vec4 uW; uniform vec3 uTintB; out vec4 o;
void main(){ vec2 uv = gl_FragCoord.xy / vec2(textureSize(uA, 0)); vec3 c = uW.x * texelFetch(uA, ivec2(gl_FragCoord.xy), 0).rgb;
  if (uW.y != 0.0) c += uW.y * uTintB * texture(uB, uv).rgb; if (uW.z != 0.0) c += uW.z * texture(uC, uv).rgb; if (uW.w != 0.0) c += uW.w * texture(uD, uv).rgb; o = vec4(min(c, vec3(3e4)), 1.0); }`;
// Ghosts: defocused copies of the picture, scaled about the centre (negative = upside down), blurred by the
// shape of the aperture. (scale, blur radius as a share of the diagonal, share of the energy)
const GHOST = HEAD + `uniform sampler2D uT; uniform float uBlades; out vec4 o;
const vec3 G[5] = vec3[5](vec3(-0.22, 0.004, 0.28), vec3(-0.55, 0.010, 0.24), vec3(-0.95, 0.022, 0.20), vec3(0.40, 0.007, 0.16), vec3(-1.45, 0.045, 0.12));
void main(){ vec2 S = vec2(textureSize(uT, 0)), uv = gl_FragCoord.xy / S; float diag = length(S); vec3 acc = vec3(0.0);
  for (int g = 0; g < 5; g++) { vec2 c = 0.5 + (uv - 0.5) / G[g].x; float R = max(1.0, G[g].y * diag); vec3 s = vec3(0.0); float n = 0.0;
    for (int i = 0; i < 144; i++) { float a = float(i) * 2.39996323, r = sqrt((float(i) + 0.5) / 144.0); if (uBlades > 2.5) { float w = 6.2831853 / uBlades; r *= cos(0.5 * w) / cos(mod(a - 0.3, w) - 0.5 * w); }
      vec2 q = c + r * R * vec2(cos(a), sin(a)) / S / abs(G[g].x); if (all(greaterThan(q, vec2(0.0))) && all(lessThan(q, vec2(1.0)))) s += textureLod(uT, q, 0.0).rgb; n += 1.0; }
    acc += G[g].z * s / n; }
  o = vec4(acc, 1.0); }`;
// Diffraction spikes. Far from the centre, each straight blade edge sends light out at right angles to itself
// with density (wavelength x f-number) / (2 pi^2 x^2) per unit length. Summed along those lines only.
const SPIKES = HEAD + `uniform sampler2D uT; uniform float uBlades, uReach; uniform vec3 uLN; out vec4 o;
void main(){ vec2 S = vec2(textureSize(uT, 0)), p = gl_FragCoord.xy; vec3 acc = vec3(0.0); int n = int(uBlades), arms = n % 2 == 0 ? n : 2 * n, L = int(uReach);
  for (int a = 0; a < arms; a++) { float th = 0.3 + 3.14159265 / uBlades + 6.2831853 * float(a) / float(arms); vec2 d = vec2(cos(th), sin(th)); vec3 s = vec3(0.0);
    for (int i = 2; i < L; i++) { float x = float(i); s += max(textureLod(uT, (p - d * x) / S, 0.0).rgb - 1.0, 0.0) / (x * x); }
    acc += s; }
  o = vec4(acc * uLN * 0.0506606 * 4.0 / float(arms), 1.0); }`;

// ---------- 2. exposure of the layers ----------
const LAYERS = HEAD + `uniform sampler2D uT; uniform mat3 uS; uniform vec3 uW; out vec4 o; void main(){ o = vec4(uS * texelFetch(uT, ivec2(gl_FragCoord.xy), 0).rgb * uW, 1.0); }`;
const THROUGH = HEAD + `uniform sampler2D uT; uniform vec3 uW; out vec4 o; void main(){ o = vec4(dot(texelFetch(uT, ivec2(gl_FragCoord.xy), 0).rgb, uW), 0.0, 0.0, 1.0); }`;
const BOUNCE = HEAD + `uniform sampler2D uT, uKernel; uniform int uR; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy), M = textureSize(uT, 0) - 1; float s = 0.0;
  for (int y = -uR; y <= uR; y++) for (int x = -uR; x <= uR; x++) { if (x * x + y * y > uR * uR) continue; ivec2 q = p + ivec2(x, y); if (any(lessThan(q, ivec2(0))) || any(greaterThan(q, M))) continue; s += texelFetch(uKernel, ivec2(x, y) + uR, 0).r * texelFetch(uT, q, 0).r; }
  o = vec4(s, 0.0, 0.0, 1.0); }`;

// Where light lands after bouncing off the back of the base. Fresnel reflection at the base/air surface jumps
// to 100% past the critical angle, which makes the ring; the pressure plate behind fills in its middle.
export function bounceKernel(umPx, base, n, plate = 0.10, spread = 1) {
  const r0 = 2 * base * Math.tan(Math.asin(1 / n)) / umPx, R = Math.ceil(4 * r0) + 1, N = 2 * R + 1, ss = 4, k = new Float32Array(N * N);
  let total = 0;
  for (let j = 0; j < N * ss; j++) for (let i = 0; i < N * ss; i++) {
    const x = (i + 0.5) / ss - R - 0.5, y = (j + 0.5) / ss - R - 0.5, tan = Math.hypot(x, y) * umPx / (2 * base), cos = 1 / Math.sqrt(1 + tan * tan), st = n * tan * cos;
    let f = 1;
    if (st < 1) { const ct = Math.sqrt(1 - st * st); f = 0.5 * (((n * cos - ct) / (n * cos + ct)) ** 2 + ((cos - n * ct) / (cos + n * ct)) ** 2); }
    const v = (f + (1 - f) ** 2 * plate) * cos ** (4 + spread);
    k[(j / ss | 0) * N + (i / ss | 0)] += v; total += v;
  }
  for (let i = 0; i < k.length; i++) k[i] /= total;
  return { k, R, N, r0 };
}

// ---------- 3. development ----------
const DEVELOP = COMMON + `uniform sampler2D uE, uH, uLine; uniform vec3 uHalo, uDmax, uFog, uFogFrac, uN0, uN1, uLeakW; uniform vec2 uShare, uLnMid; uniform float uLat, uGrain, uLeak, uMM, uMottle; uniform bool uReversal, uMono; uniform int uEdge; uniform uint uSeed; out vec4 o;
// Share of n grains that develop when each does so with probability p: a binomial draw. Counted exactly when
// few are expected, otherwise a normal draw corrected for skew. z is a standard normal random number.
float grains(float p, float n, float z){ if (uGrain <= 0.0) return p;
  float q = min(p, 1.0 - p), v;
  if (n * q < 5.0) { n = max(1.0, floor(n + 0.5)); float u = ndtr(p > 0.5 ? -z : z), pmf = pow(1.0 - q, n), c = pmf, k = 0.0; while (c < u && k < n && k < 24.0) { pmf *= (n - k) / (k + 1.0) * q / (1.0 - q); c += pmf; k += 1.0; } v = p > 0.5 ? 1.0 - k / n : k / n; }
  else v = clamp(p + sqrt(p * (1.0 - p) / n) * z + (1.0 - 2.0 * p) * (z * z - 1.0) / (6.0 * n), 0.0, 1.0);
  return p + uGrain * (v - p); }
vec3 grains(vec3 p, vec3 n, vec3 z){ return vec3(grains(p.x, n.x, z.x), grains(p.y, n.y, z.y), grains(p.z, n.z, z.z)); }
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec2 S = vec2(textureSize(uE, 0)), uv = gl_FragCoord.xy / S;
  vec3 E = texelFetch(uE, p, 0).rgb + uHalo * texture(uH, uv).r;
  if (uLeak > 0.0) { float along = uEdge < 2 ? uv.y : uv.x, d = (uEdge == 0 ? uv.x * S.x : uEdge == 1 ? (1.0 - uv.x) * S.x : uEdge == 2 ? uv.y * S.y : (1.0 - uv.y) * S.y) * uMM; vec2 l = texture(uLine, vec2(along, 0.5)).rg; E += uLeakW * uLeak * l.r * exp(-d / l.g); }
  vec3 x = log(max(E, vec3(1e-7))), D = vec3(0.0); uvec4 seed = uvec4(uvec2(p), uSeed, 0u); vec4 a = normal4(seed), b = normal4(seed + uvec4(0, 0, 0, 1)); vec3 z0 = a.xyz, z1 = vec3(a.w, b.xy); if (uMono) { z0 = z0.xxx; z1 = z1.xxx; }
  float mot = 1.0 + uMottle * (texture(uLine, vec2(uv.x * 0.93 + uv.y * 0.31, 0.5)).b + texture(uLine, vec2(uv.y * 0.89 - uv.x * 0.27, 0.5)).a) * 0.7;
  for (int i = 0; i < 2; i++) { vec3 q = ndtr((x - uLnMid[i]) / uLat); if (uReversal) q = 1.0 - (q + (1.0 - q) * uFogFrac * mot); D += uShare[i] * uDmax * grains(clamp(q, 0.0, 1.0), i == 0 ? uN0 : uN1, i == 0 ? z0 : z1); }
  if (!uReversal) D += uFog * mot;
  o = vec4(D, 1.0); }`;

// ---------- 4. print or slide, and the intermediate views ----------
const PRINT = COMMON + `uniform sampler2D uD, uH, uL; uniform mat3 uDyes; uniform vec3 uOff, uC, uBal, uBlk, uMask, uDmax, uHalo; uniform float uPaper, uPaperMax, uBlack, uSat; uniform bool uReversal, uMono; uniform int uView; out vec4 o;
vec3 dither(){ return (uniform4(uvec4(uvec2(gl_FragCoord.xy), 7u, 9u)).xyz - 0.5) / 255.0; }
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec2 uv = gl_FragCoord.xy / vec2(textureSize(uD, 0)); vec3 c;
  if (uView == 1) c = toSRGB(texture(uL, uv).rgb);
  else if (uView >= 2 && uView <= 4) { int k = 4 - uView; float d = texelFetch(uD, p, 0)[k] / uDmax[k]; c = vec3(uReversal ? 1.0 - d : d); }                    // blue, green, red layer: share of grains developed
  else if (uView == 5) c = toSRGB(vec3(texture(uH, uv).r * uHalo.r * 2.0));
  else { vec3 Ds = uDyes * texelFetch(uD, p, 0).rgb + uOff;
    if (uView == 6) c = toSRGB(pow(vec3(10.0), -(uDyes * texelFetch(uD, p, 0).rgb + uMask)));
    else { vec3 r = uReversal ? pow(vec3(10.0), -(Ds - uBal)) : pow(vec3(10.0), -uPaperMax * ndtr((uC - Ds) / uPaper)); r = max(uBlack + (r - uBlk) * (1.0 - uBlack) / (1.0 - uBlk), 0.0); if (uMono) r = r.xxx; else r = mix(vec3(dot(r, LUMA)), r, uSat); c = toSRGB(r); } }
  o = vec4(c + dither(), 1.0); }`;

const EXPECTED_MASK = [0.25, 0.65, 0.95], FROM_BACK = [1, 0.30, 0.04];

export class Photo {
  constructor(g) { this.g = g; this.kernels = new Map(); this.blank = g.tex(1, 1, 'f16', new Uint16Array(4)); this.quadVAO = null; }

  // ----- scene light, from a decoded DNG -----
  loadRaw(raw) {
    const g = this.g, gl = g.gl; this.unload(); this.raw = raw;
    const base = { uBlack: raw.black, uWhite: raw.white, uSite: raw.cfa };
    this.quads = g.tex(raw.qw, raw.qh, 'ui16', raw.quads);
    const half = this.half = g.tex(raw.qw, raw.qh, 'f16'); g.run(UNPACK, { uQ: this.quads, ...base }, half);
    if (raw.lights.count) {
      const p = g.program(POINT_FS, POINT_VS), vao = gl.createVertexArray(), vb = gl.createBuffer();
      g.target(half); gl.useProgram(p.id); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, raw.lights.points, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
      gl.uniform2f(p.u.uSize.loc, raw.qw, raw.qh); gl.drawArrays(gl.POINTS, 0, raw.lights.count); gl.bindVertexArray(null); gl.deleteBuffer(vb); gl.deleteVertexArray(vao);
    }
    const s = raw.shading;
    if (s) { const a = new Float32Array(s.rows * s.cols * 4); for (let i = 0; i < s.rows * s.cols; i++) { a[i * 4] = s.rgb[i * 3]; a[i * 4 + 1] = s.rgb[i * 3 + 1]; a[i * 4 + 2] = s.rgb[i * 3 + 2]; a[i * 4 + 3] = 1; } this.shade = g.tex(s.cols, s.rows, 'f16', toHalf(a)); }
    const big = Math.max(raw.qw, raw.qh) > 3000 || !raw.isCFA;       // 50 MP files are read two by two, giving 12 MP
    this.full = big ? [raw.qw, raw.qh] : [raw.qw * 2, raw.qh * 2]; this.binned = big;
    this.turn = [3, 6, 8].includes(raw.orient) ? raw.orient : 1;
    if (this.turn >= 6) this.full.reverse();
  }
  // ----- or from an ordinary picture -----
  loadImage(bitmap, hdr = null) { this.unload(); this.g.maxSize; this.pic = this.g.image(bitmap); this.full = [this.pic.w, this.pic.h]; if (hdr) this.hdr = { ...hdr, tex: this.g.image(hdr.bitmap) }; }
  loadLinear(data, w, h) { this.unload(); const a = new Float32Array(w * h * 4); for (let i = 0; i < w * h; i++) { a[i * 4] = data[i * 3]; a[i * 4 + 1] = data[i * 3 + 1]; a[i * 4 + 2] = data[i * 3 + 2]; a[i * 4 + 3] = 1; } this.linear = this.g.tex(w, h, 'f16', toHalf(a)); this.full = [w, h]; }
  // Movie frames: a texture of scene light owned by the caller.
  useTexture(t) { this.linear = null; this.unload(); this.linear = t; this.full = t ? [t.w, t.h] : [1, 1]; }
  unload() { const g = this.g; g.drop(this.quads, this.half, this.shade, this.pic, this.hdr?.tex, this.linear); this.quads = this.half = this.shade = this.pic = this.hdr = this.linear = this.raw = null; this.id = (this.id || 0) + 1; this.clearScenes(); }
  clearScenes() { if (this.scenes?.size) { for (const s of this.scenes.values()) this.g.release(s); this.g.trim(); } this.scenes = new Map(); }

  // Linear scene light at a given long side, for a film balanced to `bal` (sensor space for RAW).
  scene(long, bal, imageBal) {
    const [W, H] = this.full, f = Math.min(1, long / Math.max(W, H)), w = Math.round(W * f), h = Math.round(H * f), key = [w, h, ...bal].join();
    if (this.scenes.has(key)) return this.scenes.get(key);
    const g = this.g; let t;
    if (this.raw) {
      const raw = this.raw, needFull = !this.binned && Math.max(w, h) > Math.max(raw.qw, raw.qh); let cam = this.half;
      if (needFull) cam = g.run(DEMOSAIC, { uQ: this.quads, uHalf: this.half, uBlack: raw.black, uWhite: raw.white, uSite: raw.cfa }, g.tex(raw.qw * 2, raw.qh * 2, 'f16'), { strips: 4 });
      const m = raw.mul.map((v, i) => v * bal[i]), lo = Math.min(...m), s = raw.shading, side = this.turn >= 6, W1 = side ? cam.h : cam.w, H1 = side ? cam.w : cam.h;
      t = g.run(SCENE, { uCam: cam, uShade: this.shade || this.blank, uHasShade: !!s, uHasWarp: !!raw.warp, uK: raw.warp?.k || [1, 0, 0, 0, 0, 0], uCentre: raw.warp?.centre || [0.5, 0.5], uArea: raw.area, uSensor: [W1, H1], uMul: m.map(v => v / lo), uM: raw.matrix, uGain: 2 ** raw.baseline, uTurn: this.turn, uGrid: s ? [s.spacing[1], s.spacing[0], s.origin[1], s.origin[0]] : [1, 1, 0, 0] }, g.tex(W1, H1, 'f16'), { strips: 4 });
      if (needFull) g.release(cam);
    } else if (this.pic) {
      const m = this.hdr, v = x => Array.isArray(x) ? x : [x, x, x], measured = Math.max(...v(m?.max ?? 0)) > 4;      // a file that really holds the scene's light needs no guessing
      t = g.run(FROM_IMAGE, { uT: this.pic, uMap: m?.tex || this.blank, uHasMap: !!m, uMin: v(m?.min ?? 0), uMax: v(m?.max ?? 0), uGamma: v(m?.gamma ?? 1), uOffS: v(m?.offsetSDR ?? 0), uOffH: v(m?.offsetHDR ?? 0), uBal: measured ? bal.map(b => b / Math.min(...bal)) : imageBal, uMeasured: measured }, g.tex(this.pic.w, this.pic.h, 'f16'));
    } else t = this.linear;
    if (t.w !== w || t.h !== h) { const s = shrink(g, t, w, h); if (t !== this.linear) g.release(t); t = s; }
    if (t !== this.linear) this.scenes.set(key, t);
    return t;
  }
  forget(long) { for (const [k, t] of this.scenes) if (Math.max(t.w, t.h) > long) { this.g.release(t); this.scenes.delete(k); } }

  // The light as recorded, with no film: straight to the screen, clipped at white.
  plain(long, gain = 1, crop = 0, shift = 0) {
    const g = this.g, s = this.scene(long, [1, 1, 1], [1, 1, 1]), m = Math.min(s.w, s.h), w = crop ? m : s.w, h = crop ? m : s.h, k = (1 + shift) / 2;
    return g.run(PLAIN, { uT: s, uGain: gain, uOrigin: [Math.round((s.w - w) * k), Math.round((s.h - h) * k)] }, g.tex(w, h, 'u8'));
  }

  // Centre-weighted log-average exposure, as a film camera would meter it (stops).
  meter() {
    const g = this.g, s = this.scene(256, [1, 1, 1], [1, 1, 1]), t = shrink(g, s, 32, 32, 'f16'), a = g.read(t); g.release(t);
    let n = 0, d = 0;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { const i = (y * 32 + x) * 4, w = Math.exp(-(((x - 15.5) / 16) ** 2 + ((y - 15.5) / 16) ** 2)); n += w * Math.log(0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2] + 1e-4); d += w; }
    return Math.max(-4, Math.min(3, Math.log2(0.18 / Math.exp(n / d))));
  }

  // ----- lens -----
  lens(scene, cfg, gain, um) {
    const g = this.g, diag = Math.hypot(scene.w, scene.h);
    let t = g.run(LENS, { uT: scene, uGain: gain, uVig: cfg.vignette || 0, uFringe: cfg.fringe || 0 }, g.tex(scene.w, scene.h, 'f16'));
    if ((cfg.soft || 0) / um > 0.3) t = blur(g, t, cfg.soft / um, { free: true });
    if (cfg.mist) {
      const b = [0.004, 0.02, 0.07].map(f => wideBlur(g, t, f * diag)), m = cfg.mist;
      const a = g.run(ADD, { uA: t, uB: b[0], uC: b[1], uD: b[2], uW: [1 - m, 0.5 * m, 0.3 * m, 0.2 * m], uTintB: [1, 1, 1] }, g.tex(t.w, t.h, 'f16')); g.release(t, ...b); t = a;
    }
    const k = Math.min(1, 1024 / Math.max(t.w, t.h)), q = (cfg.fnum && cfg.blades > 2) || cfg.reflect ? shrink(g, t, t.w * k, t.h * k) : null;
    let sp = null, gh = null, hz = null;
    if (cfg.fnum && cfg.blades > 2) { const u = um * t.w / q.w; sp = g.run(SPIKES, { uT: q, uBlades: cfg.blades, uReach: 320, uLN: [0.62, 0.54, 0.46].map(l => l * cfg.fnum / u) }, g.tex(q.w, q.h, 'f16'), { strips: 8 }); }
    if (cfg.reflect) { const s = blur(g, shrink(g, q, q.w * 0.6, q.h * 0.6), 1, { free: true }); gh = g.run(GHOST, { uT: s, uBlades: cfg.blades ?? 6 }, g.tex(s.w, s.h, 'f16'), { strips: 6 }); g.release(s); hz = wideBlur(g, q, 0.15 * Math.hypot(q.w, q.h)); }
    if (sp || gh) {
      const R = cfg.reflect || 0, n = cfg.surfaces || 0, veil = 0.2 * (1 - (1 - R) ** n);
      const a = g.run(ADD, { uA: t, uB: gh || this.blank, uC: hz || this.blank, uD: sp || this.blank, uW: [1, n * (n - 1) / 2 * R * R, veil, sp ? 1 : 0], uTintB: cfg.tint || [1, 1, 1] }, g.tex(t.w, t.h, 'f16')); g.release(t, sp, gh, hz); t = a;
    }
    g.release(q);
    return t;
  }

  bounce(light, through, s, um, fast) {
    const g = this.g, r0 = 2 * s.base * Math.tan(Math.asin(1 / s.index)) / um, f = Math.min(1, (fast ? 3 : 5.5) / r0), w = Math.max(8, Math.round(light.w * f)), h = Math.max(8, Math.round(light.h * f)), u = um * light.w / w;
    const key = `${s.base},${s.index},${u.toFixed(3)}`;
    let k = this.kernels.get(key);
    if (!k) { const b = bounceKernel(u, s.base, s.index), a = new Float32Array(b.N * b.N * 4); for (let i = 0; i < b.k.length; i++) a[i * 4] = b.k[i]; k = { R: b.R, tex: g.tex(b.N, b.N, 'f32', a) }; this.kernels.set(key, k); }
    const a = g.run(THROUGH, { uT: light, uW: through }, g.tex(light.w, light.h, 'f16')), q = shrink(g, a, w, h), out = g.run(BOUNCE, { uT: q, uKernel: k.tex, uR: k.R }, g.tex(w, h, 'f16'), { strips: Math.max(1, Math.ceil(w * h * k.R * k.R / 4e7)) });
    g.release(a, q);
    return out;
  }

  // Constants of the print that don't depend on the picture: grey balance, black point, grain counts.
  static setup(look, a, um) {
    const s = STOCKS[look.stock], rev = look.process === 'reversal', back = look.backwards ? FROM_BACK.map(v => 0.3 * v) : [1, 1, 1], push = a.push, age = a.age;
    const lat = s.latitude * (1 + 0.02 * age) / (1 + 0.15 * push), stack = s.stack * Math.min(1.6, Math.max(0.4, 1 - 0.1 * push));
    const fog = v3(l => 0.03 * Math.max(push, 0) * s.dmax[l] / 2.3 + 0.012 * age * (s.grains[0][1] * s.layerGrain[l] / 10) ** 3), fogFrac = fog.map((f, l) => f / s.dmax[l]), row = v3(l => s.sens[l * 3] + s.sens[l * 3 + 1] + s.sens[l * 3 + 2]);
    let mid = 0.18 * 2 ** 1.3;
    if (rev) { let lo = Math.log(1e-3), hi = Math.log(1e3); const x = Math.log(0.18 * row[1]); for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2, P = sum(s.grains.map(([sh, , sp]) => sh * ndtr((x - m + Math.log(sp)) / lat))); if (s.dmax[1] * (1 - P) > 0.8) hi = m; else lo = m; } mid = Math.exp((lo + hi) / 2); }
    mid *= 2 ** (0.05 * age) / 2 ** (0.3 * push);
    const lnMid = s.grains.map(([, , sp]) => Math.log(mid / sp)), share = s.grains.map(x => x[0]);
    const dye = x => v3(l => sum(share.map((sh, i) => { const P = x === null ? 0 : ndtr((x[l] - lnMid[i]) / lat); return sh * s.dmax[l] * (rev ? 1 - (P + (1 - P) * fogFrac[l]) : P); })) + (rev ? 0 : fog[l]));
    const off = rev ? (s.slide ? [0, 0, 0] : s.mask) : s.slide && !s.mono ? s.mask.map((m, i) => m - EXPECTED_MASK[i]) : [0, 0, 0];
    const dens = d => mulMV(s.dyes, d).map((v, i) => v + off[i]), grey = dens(dye(v3(l => Math.log(0.18 * 2 ** -push * row[l] * back[l])))), mean = sum(grey) / 3, neut = a.cast == null ? look.neutral ?? s.neutral : 1 - a.cast;
    const bal = grey.map(v => neut * (v - mean) + mean - 0.85), z = ndtri(-Math.log10(0.18) / s.paperMax), c0 = grey.map(v => z * s.paper + v), cm = sum(c0) / 3, c = c0.map(v => neut * v + (1 - neut) * cm);
    const view = D => rev ? D.map((d, i) => 10 ** -(d - bal[i])) : D.map((d, i) => 10 ** (-s.paperMax * ndtr((c[i] - d) / s.paper)));
    const blk = view(dens(dye(null))), n = s.grains.map(([, d]) => v3(l => Math.max(0.25, stack * um * um / (Math.PI * (d * s.layerGrain[l] / 2) ** 2))));
    return { s, rev, back, lat, fog, fogFrac, lnMid, share, off, bal, c, blk, n };
  }

  render(look, a, { long, view = 0, seed = 7, fast = false }) {
    const g = this.g, s = STOCKS[look.stock], frame = FORMATS[a.format].mm * 1000;
    long = Math.min(long, Math.round(frame / 3));                         // 3 micrometres a pixel is already finer than film resolves
    const scene = this.scene(long, s.balance, s.imageBalance), um = frame / Math.max(scene.w, scene.h), P = Photo.setup(look, a, um);
    const base = LENSES[a.lens || look.lens], cfg = { ...base, ...(base.fnum ? { fnum: a.fnum, blades: a.blades } : {}), ...(base.mist ? { mist: a.mist } : {}) };
    let L = this.lens(scene, cfg, 2 ** (a.ev + (look.ev || 0) - a.push), um);
    const { w, h } = L;
    if (long > 2600) this.forget(2600);                                      // at full size, hand each buffer back as soon as it has been used
    let E = g.run(LAYERS, { uT: L, uS: s.sens, uW: P.back }, g.tex(L.w, L.h, 'f16'));
    const sc = (look.backwards ? [...s.scatter].reverse() : s.scatter).map(v => v / um);
    if (Math.max(...sc) > 0.3) E = blur(g, E, sc, { free: true });
    const amount = a.bounce ?? s.bounce, H = this.bounce(L, s.haloThrough, s, um, fast), halo = s.haloLayers.map(v => v * amount);
    const line = this.lines(fast ? 7 : seed, { w, h }, frame, a);
    if (view !== 1) { g.release(L); L = null; }
    let D = g.run(DEVELOP, { uE: E, uH: H, uLine: line, uHalo: halo, uDmax: s.dmax, uFog: P.fog, uFogFrac: P.fogFrac, uN0: P.n[0], uN1: P.n[1], uShare: P.share, uLnMid: P.lnMid, uLat: P.lat, uGrain: a.grain, uLeak: a.leak ? 0.18 * 2 ** (6 * a.leak) : 0, uLeakW: s.mono ? [1, 1, 1] : FROM_BACK, uEdge: ['left', 'right', 'top', 'bottom'].indexOf(a.leakEdge), uMM: um / 1000, uMottle: a.age ? 0.15 : 0, uReversal: P.rev, uMono: !!s.mono, uSeed: seed }, g.tex(w, h, 'f16'), { strips: 4 });
    g.release(E);
    if (s.scan / um > 0.3) D = blur(g, D, s.scan / um, { free: true });
    const out = g.run(PRINT, { uD: D, uH: H, uL: L || this.blank, uDyes: s.dyes, uOff: P.off, uC: P.c, uBal: P.bal, uBlk: P.blk, uMask: s.mask, uDmax: s.dmax, uHalo: halo, uPaper: s.paper, uPaperMax: s.paperMax, uBlack: s.black, uSat: s.sat, uReversal: P.rev, uMono: !!s.mono, uView: view }, g.tex(w, h, 'u8'), { strips: 2 });
    g.release(D, H, L);
    return out;
  }

  // One-dimensional random profiles: where the camera back leaks and how far in, and blotches for old film.
  lines(seed, L, frame, a) {
    const key = [seed, L.w, L.h, a.leakEdge, frame].join(); if (this.lineKey === key) return this.line;
    const n = 1024, r = rng(seed), mm = (['left', 'right'].includes(a.leakEdge) ? L.h : L.w) * frame / Math.max(L.w, L.h) / 1000, gaps = smoothNoise(n, 9 / mm * n, r), reach = smoothNoise(n, 6 / mm * n, r), b1 = smoothNoise(n, n / 60, r), b2 = smoothNoise(n, n / 60, r), d = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { d[i * 4] = 1 / (1 + Math.exp(-1.6 * gaps[i] - 0.4)); d[i * 4 + 1] = 2 + 3.5 / (1 + Math.exp(-reach[i])); d[i * 4 + 2] = b1[i]; d[i * 4 + 3] = b2[i]; }
    if (this.line) this.g.drop(this.line);
    this.lineKey = key; return this.line = this.g.tex(n, 1, 'f16', toHalf(d));
  }
}

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function toHalf(a) {
  const o = new Uint16Array(a.length);
  for (let i = 0; i < a.length; i++) { f32[0] = a[i]; const x = u32[0], s = x >>> 16 & 0x8000, e = (x >>> 23 & 255) - 112, m = x >>> 13 & 1023; o[i] = e <= 0 ? (e < -10 ? s : s | (m | 1024) >> 1 - e) : e > 30 ? s | 0x7bff : s | e << 10 | m; }
  return o;
}
