// Ordinary pictures in, JPEG out. Phones that shoot "Ultra HDR" hide a second small picture in the file, the gain
// map, saying how much brighter than white each highlight really was. That is used when it is there.

const ascii = (b, a, n) => String.fromCharCode(...b.subarray(a, a + n));

function segments(b) {
  const out = []; let p = 2;
  while (p + 4 < b.length && b[p] === 0xff) { const m = b[p + 1]; if (m === 0xda || m === 0xd9) break; const n = b[p + 2] << 8 | b[p + 3]; out.push({ m, at: p + 4, n: n - 2 }); p += 2 + n; }
  return out;
}
const tiff = (b, at) => { const dv = new DataView(b.buffer, b.byteOffset + at), le = dv.getUint16(0) === 0x4949; return { u16: o => dv.getUint16(o, le), u32: o => dv.getUint32(o, le) }; };

function exifInfo(b, seg) {
  const base = seg.at + 6, t = tiff(b, base), info = { orient: 1, date: '' };
  const walk = off => { for (let i = 0, n = t.u16(off); i < n; i++) { const e = off + 2 + 12 * i, id = t.u16(e); if (id === 0x112) info.orient = t.u16(e + 8); if (id === 0x9003 || (id === 0x132 && !info.date)) info.date = ascii(b, base + t.u32(e + 8), 19); if (id === 0x8769) walk(t.u32(e + 8)); } };
  try { walk(t.u32(4)); } catch { /* damaged metadata: ignore */ }
  return info;
}

function gainMap(b, segs) {
  const mpf = segs.find(s => s.m === 0xe2 && ascii(b, s.at, 4) === 'MPF\0');
  if (!mpf) return null;
  const base = mpf.at + 4, t = tiff(b, base);
  for (let off = t.u32(4), i = 0, n = t.u16(off); i < n; i++) {
    const e = off + 2 + 12 * i;
    if (t.u16(e) !== 0xb002) continue;
    for (let k = 1, c = t.u32(e + 4) / 16, at = t.u32(e + 8); k < c; k++) {
      const size = t.u32(at + 16 * k + 4), start = base + t.u32(at + 16 * k + 8);
      if (start + size > b.length || b[start] !== 0xff || b[start + 1] !== 0xd8) continue;
      const part = b.subarray(start, start + size), x = segments(part).filter(s => s.m === 0xe1).map(s => new TextDecoder().decode(part.subarray(s.at, s.at + s.n))).find(s => s.includes('hdrgm'));
      if (!x) continue;
      const get = (name, def) => { const a = x.match(new RegExp(`hdrgm:${name}="([^"]+)"`)); if (a) return +a[1]; const s = x.match(new RegExp(`<hdrgm:${name}>([\\s\\S]*?)</hdrgm:${name}>`)); if (!s) return def; const v = [...s[1].matchAll(/<rdf:li>([^<]+)/g)].map(q => +q[1]); return v.length ? v : +s[1]; };
      if (/BaseRenditionIsHDR="True"/i.test(x)) return null;
      return { data: part, min: get('GainMapMin', 0), max: get('GainMapMax', 1), gamma: get('Gamma', 1), offsetSDR: get('OffsetSDR', 1 / 64), offsetHDR: get('OffsetHDR', 1 / 64) };
    }
  }
  return null;
}

const LIMIT = 4096;
async function fitted(blob, opts = {}) {
  let bm = await createImageBitmap(blob, opts);
  const f = LIMIT / Math.max(bm.width, bm.height);
  if (f < 1) { const s = await createImageBitmap(bm, { resizeWidth: Math.round(bm.width * f), resizeHeight: Math.round(bm.height * f), resizeQuality: 'high' }); bm.close(); bm = s; }
  return bm;
}

export async function readPicture(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let info = { orient: 1, date: '' }, gm = null;
  if (b[0] === 0xff && b[1] === 0xd8) {
    const segs = segments(b), ex = segs.find(s => s.m === 0xe1 && ascii(b, s.at, 4) === 'Exif');
    if (ex) info = exifInfo(b, ex);
    try { gm = gainMap(b, segs); } catch { gm = null; }
  }
  let bitmap; try { bitmap = await fitted(blob); } catch { throw new Error("This browser can't open that kind of picture."); }
  let hdr = null;
  if (gm) {
    let m = await createImageBitmap(new Blob([gm.data], { type: 'image/jpeg' }), { imageOrientation: 'none', colorSpaceConversion: 'none' });
    if (info.orient > 1) m = turned(m, info.orient);
    hdr = { ...gm, data: null, bitmap: m };
  }
  return { bitmap, hdr, date: info.date };
}
function turned(m, o) {
  const swap = o > 4, c = new OffscreenCanvas(swap ? m.height : m.width, swap ? m.width : m.height), x = c.getContext('2d'), w = c.width, h = c.height;
  x.setTransform(...{ 2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, h], 4: [1, 0, 0, -1, 0, h], 5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, w, 0], 7: [0, -1, -1, 0, w, h], 8: [0, -1, 1, 0, 0, h] }[o]);
  x.drawImage(m, 0, 0); return c;
}

// JPEG with the capture date and a note on how it was made. Location is never written.
export async function writeJPEG(px, w, h, { date = '', note = 'Film Physics' } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95)); c.width = c.height = 0;
  if (!blob) throw new Error('This device ran out of memory while saving.');
  const enc = new TextEncoder(), sw = enc.encode(note.replace(/[^\x20-\x7e]/g, '') + '\0'), dt = /^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d/.test(date) ? enc.encode(date.slice(0, 19) + '\0') : null;
  const n0 = dt ? 3 : 1, ifd0 = 8, ifd0End = ifd0 + 2 + 12 * n0 + 4, swAt = ifd0End, dtAt = swAt + sw.length + (sw.length & 1), exAt = dtAt + 20, dt2 = exAt + 18, total = dt ? dt2 + 20 : dtAt;
  const b = new Uint8Array(10 + total), v = new DataView(b.buffer); v.setUint16(0, 0xffe1); v.setUint16(2, 8 + total); b.set(enc.encode('Exif\0\0'), 4);
  const T = 10, ent = (o, id, type, count, val) => { v.setUint16(T + o, id); v.setUint16(T + o + 2, type); v.setUint32(T + o + 4, count); v.setUint32(T + o + 8, val); };
  v.setUint16(T, 0x4d4d); v.setUint16(T + 2, 42); v.setUint32(T + 4, ifd0); v.setUint16(T + ifd0, n0);
  ent(ifd0 + 2, 0x131, 2, sw.length, swAt); b.set(sw, T + swAt);
  if (dt) { ent(ifd0 + 14, 0x132, 2, 20, dtAt); ent(ifd0 + 26, 0x8769, 4, 1, exAt); b.set(dt, T + dtAt); v.setUint16(T + exAt, 1); ent(exAt + 2, 0x9003, 2, 20, dt2); b.set(dt, T + dt2); }
  return new Blob([blob.slice(0, 2), b, blob.slice(2)], { type: 'image/jpeg' });
}
