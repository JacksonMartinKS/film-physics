// DNG reader: TIFF tags, uncompressed or lossless-JPEG image data, and the camera's own colour and
// lens-shading metadata. No dependencies. Works on Bayer DNGs and on demosaiced (linear) DNGs.

const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

function readIFDs(buf) {
  const dv = new DataView(buf), bom = dv.getUint16(0), le = bom === 0x4949;
  if (!(le || bom === 0x4d4d) || dv.getUint16(2, le) !== 42) throw new Error("This isn't a DNG file.");
  const u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le), i32 = o => dv.getInt32(o, le);
  const one = {
    1: o => dv.getUint8(o), 3: u16, 4: u32, 13: u32, 6: o => dv.getInt8(o), 8: o => dv.getInt16(o, le), 9: i32,
    5: o => u32(o) / (u32(o + 4) || 1), 10: o => i32(o) / (i32(o + 4) || 1), 11: o => dv.getFloat32(o, le), 12: o => dv.getFloat64(o, le),
  };
  const ifd = off => {
    const t = {}, n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + 12 * i, id = u16(e), type = u16(e + 2), count = u32(e + 4), sz = SIZE[type] || 1;
      const p = sz * count > 4 ? u32(e + 8) : e + 8;
      if (p + sz * count > buf.byteLength) continue;
      if (type === 2) t[id] = new TextDecoder().decode(new Uint8Array(buf, p, count)).replace(/\0.*$/s, '');
      else if (type === 7 || (type === 1 && count > 4)) t[id] = new Uint8Array(buf, p, count);
      else if (one[type]) { t[id] = new Array(count); for (let k = 0; k < count; k++) t[id][k] = one[type](p + k * sz); }
    }
    return t;
  };
  const root = ifd(u32(4)), all = [root];
  for (const o of root[330] || []) all.push(ifd(o));
  const exif = root[34665] ? ifd(root[34665][0]) : {};
  return { root, all, exif, le };
}

// Lossless JPEG (ITU T.81 process 14), as used inside DNG tiles and strips.
function losslessJPEG(b) {
  let p = 2, w = 0, h = 0, nc = 0, pred = 1, prec = 16, shift = 0;
  const tabs = [], comps = [];
  for (;;) {
    while (b[p] === 0xff && b[p + 1] === 0xff) p++;
    const m = b[p + 1], len = b[p + 2] << 8 | b[p + 3], s = p + 4;
    if (m === 0xc4) {
      let q = s;
      while (q < p + 2 + len) {
        const id = b[q++] & 15, cnt = b.subarray(q, q + 16), lut = new Uint16Array(65536);
        q += 16;
        for (let l = 1, code = 0; l <= 16; l++, code <<= 1)
          for (let k = 0; k < cnt[l - 1]; k++, code++) lut.fill(l << 8 | b[q++], code << 16 - l, code + 1 << 16 - l);
        tabs[id] = lut;
      }
    } else if (m === 0xc3) {
      prec = b[s]; h = b[s + 1] << 8 | b[s + 2]; w = b[s + 3] << 8 | b[s + 4]; nc = b[s + 5];
    } else if (m === 0xda) {
      for (let i = 0; i < nc; i++) comps.push(tabs[b[s + 2 + 2 * i] >> 4]);
      pred = b[s + 1 + 2 * nc]; shift = b[s + 3 + 2 * nc] & 15; p += 2 + len;
      break;
    } else if (m === 0xd9 || p >= b.length) throw new Error('This DNG uses a kind of compression this page can\'t read.');
    p += 2 + len;
  }
  const row = w * nc, d = new Uint16Array(row * h);
  let acc = 0, n = 0;
  const fill = () => {
    while (n <= 16) {
      let c = p < b.length ? b[p++] : 0;
      if (c === 255) { if (b[p] === 0) p++; else { p--; c = 0; } }
      acc = (acc << 8 | c) >>> 0; n += 8;
    }
  };
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < nc; c++, i++) {
    fill();
    const e = comps[c][acc >>> n - 16 & 65535], l = e >> 8, t = e & 255;
    n -= l; acc &= n ? 0xffffffff >>> 32 - n : 0;
    let v = 0;
    if (t === 16) v = 32768;
    else if (t) { fill(); v = acc >>> n - t; n -= t; acc &= n ? 0xffffffff >>> 32 - n : 0; if (v < 1 << t - 1) v += 1 - (1 << t); }
    let g;
    if (!y) g = x ? d[i - nc] : 1 << prec - shift - 1;
    else if (!x) g = d[i - row];
    else {
      const a = d[i - nc], u = d[i - row], ul = d[i - row - nc];
      g = pred === 1 ? a : pred === 2 ? u : pred === 3 ? ul : pred === 4 ? a + u - ul : pred === 5 ? a + (u - ul >> 1) : pred === 6 ? u + (a - ul >> 1) : a + u >> 1;
    }
    d[i] = v + g;
  }
  if (shift) for (let i = 0; i < d.length; i++) d[i] <<= shift;
  return { rows: h, cols: row, d };
}

function readPixels(buf, t, le) {
  const W = t[256][0], H = t[257][0], spp = (t[277] || [1])[0], bits = (t[258] || [16])[0], comp = (t[259] || [1])[0];
  const tiled = !!t[322], tw = tiled ? t[322][0] : W, th = tiled ? t[323][0] : (t[278] || [H])[0];
  const off = tiled ? t[324] : t[273], cnt = tiled ? t[325] : t[279], across = Math.ceil(W / tw), out = new Uint16Array(W * H * spp);
  if (comp !== 1 && comp !== 7) throw new Error(comp === 52546 ? 'This DNG is compressed with JPEG XL, which this page can\'t read yet.' : 'This DNG uses a kind of compression this page can\'t read.');
  off.forEach((o, i) => {
    const x0 = (i % across) * tw, y0 = Math.floor(i / across) * th, cols = tw * spp, take = Math.min(tw, W - x0) * spp;
    let d, rows;
    if (comp === 7) ({ d, rows: rows } = (r => ({ d: r.d, rows: r.rows * r.cols / cols }))(losslessJPEG(new Uint8Array(buf, o, cnt[i]))));
    else if (bits === 16) {
      rows = Math.min(th, H - y0); const dv = new DataView(buf, o, cnt[i]); d = new Uint16Array(rows * cols);
      for (let k = 0; k < d.length; k++) d[k] = dv.getUint16(2 * k, le);
    } else throw new Error(`This DNG stores ${bits}-bit uncompressed data, which this page can't read.`);
    for (let y = 0; y < rows && y0 + y < H; y++) out.set(d.subarray(y * cols, y * cols + take), ((y0 + y) * W + x0) * spp);
  });
  return { W, H, spp, data: out };
}

function parseOpcodes(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), out = [];
  for (let i = 0, n = dv.getUint32(0), o = 4; i < n; i++) { const size = dv.getUint32(o + 12); out.push({ id: dv.getUint32(o), dv: new DataView(b.buffer, b.byteOffset + o + 16, size) }); o += 16 + size; }
  return out;
}

// The camera's lens-shading correction, as an RGB grid.
function shadingGrid(tag, cfa) {
  if (!tag) return null;
  let grid = null; const seen = [0, 0, 0];
  for (const { id, dv } of parseOpcodes(tag)) {
    if (id !== 9) continue;
    const top = dv.getUint32(0), left = dv.getUint32(4), rows = dv.getUint32(32), cols = dv.getUint32(36), planes = dv.getUint32(72);
    const spacing = [dv.getFloat64(40), dv.getFloat64(48)], origin = [dv.getFloat64(56), dv.getFloat64(64)];
    if (grid && (grid.rows !== rows || grid.cols !== cols)) return null;
    grid ||= { rows, cols, spacing, origin, rgb: new Float32Array(rows * cols * 3) };
    const chans = cfa ? [cfa[(top % 2) * 2 + left % 2]] : [0, 1, 2];
    for (const c of chans) { seen[c]++; for (let k = 0; k < rows * cols; k++) grid.rgb[k * 3 + c] += dv.getFloat32(76 + 4 * (k * planes + (cfa ? 0 : Math.min(c, planes - 1)))); }
  }
  if (!grid || !seen.every(Boolean)) return null;
  for (let k = 0; k < grid.rgb.length; k++) grid.rgb[k] /= seen[k % 3];
  return grid;
}

function warpCoefficients(tag) {
  if (!tag) return null;
  for (const { id, dv } of parseOpcodes(tag)) if (id === 1) {
    const n = dv.getUint32(0), k = [], use = n > 1 ? 1 : 0;           // the green plane if there are three
    for (let i = 0; i < 6; i++) k.push(dv.getFloat64(4 + 48 * use + 8 * i));
    return { k, centre: [dv.getFloat64(4 + 48 * n), dv.getFloat64(12 + 48 * n)] };
  }
  return null;
}

export const inv3 = m => {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / det);
};
const mul3 = (a, b) => [0, 1, 2].flatMap(r => [0, 1, 2].map(c => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]));
const RGB_TO_XYZ = [0.412453, 0.357580, 0.180423, 0.212671, 0.715160, 0.072169, 0.019334, 0.119193, 0.950227];

export function readDNG(buf) {
  const { root, all, exif, le } = readIFDs(buf);
  const main = all.filter(t => t[262] && (t[262][0] === 32803 || t[262][0] === 34892)).sort((a, b) => b[256][0] - a[256][0])[0];
  if (!main) throw new Error('No RAW image was found in this file.');
  const isCFA = main[262][0] === 32803;
  let { W, H, spp, data } = readPixels(buf, main, le);
  const lin = main[50712];
  if (lin) for (let i = 0; i < data.length; i++) data[i] = lin[Math.min(data[i], lin.length - 1)];

  // Crop to the usable area, keeping the 2x2 colour pattern aligned.
  const aa = main[50829] || [0, 0, H, W], co = main[50719] || [0, 0], cs = main[50720];
  let top = aa[0], left = aa[1], h = aa[2] - aa[0], w = aa[3] - aa[1];
  if (cs) { const y = Math.round(co[1]) & ~1, x = Math.round(co[0]) & ~1; top += y; left += x; h = Math.min(h - y, Math.round(cs[1])); w = Math.min(w - x, Math.round(cs[0])); }
  h &= ~1; w &= ~1;
  const area = [(left - aa[1]) / (aa[3] - aa[1]), (top - aa[0]) / (aa[2] - aa[0]), w / (aa[3] - aa[1]), h / (aa[2] - aa[0])];   // crop, as a fraction of the sensor area
  if (top || left || h !== H || w !== W) {
    const o = new Uint16Array(w * h * spp);
    for (let y = 0; y < h; y++) o.set(data.subarray(((top + y) * W + left) * spp, ((top + y) * W + left + w) * spp), y * w * spp);
    data = o; W = w; H = h;
  }

  const cfa = isCFA ? [...(main[33422] || [0, 1, 1, 2])].slice(0, 4) : null;
  const white = (main[50717] || [65535])[0], bl = main[50714] || [0], dim = main[50713] || [1, 1];
  const black = [0, 1, 2, 3].map(i => bl.length === 1 ? bl[0] : isCFA ? bl[(Math.floor(i / 2) % dim[0]) * dim[1] + (i % 2) % dim[1]] : bl[i % bl.length]);

  // Camera colour -> sRGB primaries, from the DNG's daylight colour matrix.
  const illum = [(root[50778] || [21])[0], (root[50779] || [0])[0]], rank = c => { const i = [21, 22, 20, 23, 1, 4, 9, 10].indexOf(c); return i < 0 ? 99 : i; };
  const second = root[50722] && rank(illum[1]) < rank(illum[0]);
  const cm = second ? root[50722] : root[50721], ab = root[50727] || [1, 1, 1], cc = root[second ? 50724 : 50723] || [1, 0, 0, 0, 1, 0, 0, 0, 1];
  let mul = [2, 1, 1.5], matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (cm) {
    const cam = mul3(mul3(cc, cm).map((v, i) => v * ab[Math.floor(i / 3)]), RGB_TO_XYZ), sum = [0, 1, 2].map(r => cam[r * 3] + cam[r * 3 + 1] + cam[r * 3 + 2]);
    matrix = inv3(cam.map((v, i) => v / sum[Math.floor(i / 3)])); mul = sum.map(s => 1 / s);
  }
  return {
    W, H, area, isCFA, data, cfa, black, white, mul, matrix,
    baseline: (root[50730] || main[50730] || [0])[0], orient: (root[274] || [1])[0],
    shading: shadingGrid(main[51009], cfa), warp: warpCoefficients(main[51022]),
    date: exif[36867] || root[306] || '', camera: root[50708] || root[272] || '',
  };
}
