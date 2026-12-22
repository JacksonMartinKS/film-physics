// What the sensor clipped, and what those lights must have looked like.
//
// A clipped photosite only says "at least this bright". Two things fill in the rest:
//  - Partly clipped (say a tail light: red clipped, green and blue not): the light's colour is read from the
//    unclipped glow around it, so the channels that still work give the missing one by ratio.
//  - Fully clipped: a lens scatters a small, fixed share of a light close around it, fading with the square of the
//    distance. Measuring that glow and dividing by the share gives the light's total output. The share was measured on
//    a Pixel 9 Pro, from small lamps in RAW files that did not clip: the cleanest put 4.2% of their light 40 to 106
//    micrometres out (on a 36 mm frame). Haze and lit surroundings raise it for other lamps, so rebuilt lights may be
//    up to a few times too bright, or too dim through a cleaner lens.
// Everything unclipped is left exactly as recorded.

export const GLOW = { ring: [26, 106], background: [176, 282], k: 0.042 / (2 * Math.PI * Math.log(106 / 40)) };     // micrometres on a 36 mm frame
// Share of a round light's output found in the ring outside its clipped edge, less the background level further out.
function glowShare(a) {
  const f = r => a < 1 ? 1 / (r * r) : Math.log(r * r / (r * r - a * a)) / (a * a), over = ([p, q], w) => { let t = 0; for (let i = 0; i < 40; i++) { const r = a + p + (q - p) * (i + 0.5) / 40; t += w(r) * (q - p) / 40; } return t; };
  const area = b => Math.PI * ((a + b[1]) ** 2 - (a + b[0]) ** 2), ring = over(GLOW.ring, r => 2 * Math.PI * r * f(r)), far = over(GLOW.background, r => 2 * Math.PI * r * f(r));
  return GLOW.k * (ring - far * area(GLOW.ring) / area(GLOW.background));
}

// q: RGBA16 quads (one value per colour site), site: channel of each, returns points to overwrite.
export function rebuildLights(q, w, h, cfa, black, white) {
  const px = 36000 / Math.max(w, h), R = GLOW.ring.map(u => u / px), B = GLOW.background.map(u => u / px);
  const lim = black.map(b => b + 0.98 * (white - b)), k = black.map(b => 1 / (white - b)), N = w * h;
  const kind = new Uint8Array(N), lab = new Int32Array(N), stack = [];
  const idx = [];
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    let c = 0;
    if (q[j] >= lim[0]) c |= 1 << cfa[0];
    if (q[j + 1] >= lim[1]) c |= 1 << cfa[1];
    if (q[j + 2] >= lim[2]) c |= 1 << cfa[2];
    if (q[j + 3] >= lim[3]) c |= 1 << cfa[3];
    if (c) { kind[i] = c; idx.push(i); }
  }
  if (!idx.length) return { points: new Float32Array(0), count: 0, lights: 0, brightest: 0 };

  // connected lights
  let n = 0;
  for (const s of idx) {
    if (lab[s]) continue;
    lab[s] = ++n; stack.push(s);
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const o = Y * w + X;
        if (kind[o] && !lab[o]) { lab[o] = n; stack.push(o); }
      }
    }
  }

  // distance to, and identity of, the nearest light (3-4 chamfer, in thirds of a pixel)
  const FAR = 60000, dist = new Uint16Array(N).fill(FAR);
  for (const i of idx) dist[i] = 0;
  const relax = (i, o, c) => { const d = dist[o] + c; if (d < dist[i]) { dist[i] = d; lab[i] = lab[o]; } };
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (!dist[i]) continue;
    if (x) relax(i, i - 1, 3);
    if (y) { relax(i, i - w, 3); if (x) relax(i, i - w - 1, 4); if (x < w - 1) relax(i, i - w + 1, 4); }
  }
  for (let y = h - 1, i = N - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--, i--) {
    if (!dist[i]) continue;
    if (x < w - 1) relax(i, i + 1, 3);
    if (y < h - 1) { relax(i, i + w, 3); if (x < w - 1) relax(i, i + w + 1, 4); if (x) relax(i, i + w - 1, 4); }
  }

  const rgb = [0, 0, 0], per = [0, 0, 0]; for (const c of cfa) per[c]++;
  const read = j => { rgb[0] = rgb[1] = rgb[2] = 0; for (let s = 0; s < 4; s++) rgb[cfa[s]] += (q[j + s] - black[s]) * k[s] / per[cfa[s]]; };
  const F = () => new Float64Array(n + 1), inN = F(), inS = F(), outN = F(), outS = F(), outSS = F(), size = F(), full = F(), known = F(), edge = F();
  const col = [F(), F(), F()], colW = F();
  const r0 = R[0] * 3, r1 = R[1] * 3, b0 = B[0] * 3, b1 = B[1] * 3;
  for (let i = 0; i < N; i++) {
    const d = dist[i];
    if (!d || d >= b1) continue;
    const near = d < r1, bg = d >= b0;
    if (!near && !bg) continue;
    read(i * 4);
    const L = lab[i], s = Math.max(rgb[0], 0) + Math.max(rgb[1], 0) + Math.max(rgb[2], 0);
    if (near) {
      if (d >= r0) { inN[L]++; inS[L] += s; }
      const wt = s * s; colW[L] += wt; for (let c = 0; c < 3; c++) col[c][L] += wt * Math.max(rgb[c], 0) / (s || 1);
    } else { outN[L]++; outS[L] += s; outSS[L] += s * s; }
  }
  for (let L = 1; L <= n; L++) {
    const m = Math.max(col[0][L], col[1][L], col[2][L]);
    for (let c = 0; c < 3; c++) col[c][L] = m > 0 ? Math.max(col[c][L] / m, 0.002) : 1;
  }

  // brightness along each light's own colour (1 = its strongest channel just clips)
  const scale = new Float32Array(idx.length);
  idx.forEach((i, t) => {
    read(i * 4);
    const L = lab[i], K = kind[i]; size[L]++;
    let low = 0, best = -1;
    for (let c = 0; c < 3; c++) {
      if (K >> c & 1) low = Math.max(low, rgb[c] / col[c][L]);
      else if (col[c][L] > 0.04 && (best < 0 || col[c][L] > col[best][L])) best = c;
    }
    if (best >= 0) { scale[t] = Math.max(low, rgb[best] / col[best][L]); known[L] += scale[t]; if (scale[t] > edge[L]) edge[L] = scale[t]; }
    else { scale[t] = -low; full[L]++; }
  });
  const level = F(); let brightest = 0;
  for (let L = 1; L <= n; L++) {
    if (!full[L] || !inN[L]) continue;
    const no = Math.max(outN[L], 1), mean = outS[L] / no, sd2 = Math.max(outSS[L] / no - mean * mean, 0);
    const err = Math.sqrt(sd2 * (inN[L] + inN[L] * inN[L] / no)), c = col[0][L] + col[1][L] + col[2][L];
    const total = Math.max(inS[L] - mean * inN[L] - 2 * err, 0) / c / glowShare(Math.sqrt(size[L] / Math.PI) * px);
    // A lens can't focus an arbitrarily bright core into a few pixels beside a dim rim.
    level[L] = Math.min(Math.max(total - known[L], 0) / full[L], Math.max(edge[L], 1) * (1 + 4 * full[L]), 4096);
  }
  const points = new Float32Array(idx.length * 5);
  idx.forEach((i, t) => {
    const L = lab[i], s = scale[t] < 0 ? Math.max(-scale[t], level[L]) : scale[t];
    if (s > brightest) brightest = s;
    points[t * 5] = i % w; points[t * 5 + 1] = Math.floor(i / w);
    for (let c = 0; c < 3; c++) points[t * 5 + 2 + c] = s * col[c][L];
  });
  return { points, count: idx.length, lights: n, brightest };
}
