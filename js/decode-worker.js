import { readDNG } from './dng.js';
import { rebuildLights } from './lights.js';

// Packs the Bayer mosaic into half-size RGBA quads: one texel holds one red, two green and one blue site.
function toQuads(d, W, H) {
  const w = W >> 1, h = H >> 1, q = new Uint16Array(w * h * 4);
  for (let y = 0, o = 0; y < h; y++) for (let x = 0, a = 2 * y * W, b = a + W; x < w; x++, a += 2, b += 2, o += 4) { q[o] = d[a]; q[o + 1] = d[a + 1]; q[o + 2] = d[b]; q[o + 3] = d[b + 1]; }
  return { q, w, h };
}

self.onmessage = e => {
  const { id, buffer } = e.data;
  try {
    const t0 = performance.now(), raw = readDNG(buffer), t1 = performance.now();
    let quads, w, h, site = raw.cfa;
    if (raw.isCFA) ({ q: quads, w, h } = toQuads(raw.data, raw.W, raw.H));
    else {                                             // already demosaiced: R, G, G, B per pixel
      w = raw.W; h = raw.H; site = [0, 1, 1, 2]; quads = new Uint16Array(w * h * 4);
      raw.black = [raw.black[0], raw.black[1], raw.black[1], raw.black[2]];
      for (let i = 0, o = 0; o < quads.length; i += 3, o += 4) { quads[o] = raw.data[i]; quads[o + 1] = quads[o + 2] = raw.data[i + 1]; quads[o + 3] = raw.data[i + 2]; }
    }
    const lights = rebuildLights(quads, w, h, site, raw.black, raw.white), t2 = performance.now();
    const { data, ...meta } = raw;
    self.postMessage({ id, raw: { ...meta, cfa: site, quads, qw: w, qh: h, lights, ms: [t1 - t0, t2 - t1] } }, [quads.buffer, lights.points.buffer]);
  } catch (err) { self.postMessage({ id, error: err.message || String(err) }); }
};
