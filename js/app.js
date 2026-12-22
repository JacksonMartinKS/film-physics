import { GPU } from './gl.js';
import { Photo } from './film.js';
import { InstantPrint } from './instant.js';
import { LOOKS, LENSES, FORMATS, STOCKS, TUBES, MOVIES, DEFAULTS } from './looks.js';
import { Viewer } from './viewer.js';
import { Strip, partsOf, partInfo } from './strip.js';
import { readPicture, writeJPEG } from './jpeg.js';
import { openClip, runClip, canUseClips, timing, makeEngine, sizeFor } from './video-io.js';
import { ingest } from './tube.js';
import { Live } from './live.js';

const $ = id => document.getElementById(id), store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
const VIDEO_LOOKS = [...TUBES, ...MOVIES];
const S = { mode: 'photo', look: LOOKS.some(l => l.id === store.get('fp-look')) ? store.get('fp-look') : 'tungsten', vlook: 'fresh', part: 'print', a: { ...DEFAULTS }, vev: 0, short: 1080, items: [], cur: null, clip: null, live: null };
let g, photo, instant, viewer, movie, strip, plain = null, comparing = false;

const look = () => LOOKS.find(l => l.id === S.look), vlook = () => VIDEO_LOOKS.find(l => l.id === S.vlook);

// ---------- graphics ----------
function start() {
  let c = $('view');
  if (g) { const n = c.cloneNode(); c.replaceWith(n); c = n; }                    // after a lost context the canvas can't be reused
  g = new GPU(c); photo = new Photo(g); movie = new Photo(g); instant = new InstantPrint(photo); plain = null;
  viewer = new Viewer(g, c, () => { $('viewer').classList.toggle('zoomed', viewer.zoom > 1.01); sharpen(); });
  viewer.resize(); holdToCompare(c);
  g.onlost = () => { if (!saving) setTimeout(recover, 200); };
}
async function recover() { start(); if (S.cur?.data) { load(S.cur.data); await render(); } }

// The viewer takes the picture's own shape, within what fits on screen.
const shape = (r = isSquare() ? 1 : photo.full ? photo.full[0] / photo.full[1] : 1.5) => $('viewer').style.setProperty('--shape', r);
const isSquare = () => look().medium === 'instant';
function draw(l, a, long, view, seed = 7) { return l.medium === 'instant' ? instant.render(l, a, { size: Math.round(long * 0.9), view, seed }) : photo.render(l, a, { long, view, seed }); }
const viewOf = part => partInfo(part).view;

let busy = false, dirty = false, slow = 0, idle;
function previewLong() { const c = $('view'), need = Math.max(c.width, c.height); return Math.min(Math.max(need, 900), slow > 220 ? 1000 : slow > 110 ? 1400 : 1800); }
async function render() {
  if (S.mode !== 'photo' || S.live || !S.cur?.data) return;
  if (busy) { dirty = true; return; }
  busy = true; clearTimeout(idle);
  try {
    do { dirty = false; const t0 = performance.now(), long = Math.min(previewLong(), maxLong()); viewer.show(draw(look(), S.a, long, viewOf(S.part))); if (comparing) showPlain(); await g.finish(); const ms = performance.now() - t0; slow = slow ? 0.6 * slow + 0.4 * ms : ms; await new Promise(r => requestAnimationFrame(r)); } while (dirty);
  } finally { busy = false; }
  sharpen();
}
const maxLong = () => isSquare() ? Math.min(...photo.full) / 0.9 : Math.max(...photo.full);
// Zoomed in past the preview: work it out again at the size on screen, up to every pixel in the file.
function sharpen() {
  clearTimeout(idle); if (!viewer?.tex || S.mode !== 'photo' || S.live) return;
  viewer.fullLong = Math.min(maxLong(), 4096);
  idle = setTimeout(async () => {
    const have = Math.max(viewer.tex.w, viewer.tex.h), want = Math.min(viewer.fullLong, Math.max(viewer.need, 900));
    if (busy || viewer.zoom < 1.05 || want < have * 1.15) return;
    busy = true; try { viewer.show(draw(look(), S.a, want > 2600 ? viewer.fullLong : want, viewOf(S.part))); await g.finish(); photo.forget(2000); g.trim(); } finally { busy = false; }
    if (dirty) render();
  }, 260);
}

function load(data) {
  comparing = false; setCompare(); g.release(plain); plain = null; instant.clear();
  if (data.raw) photo.loadRaw(data.raw); else photo.loadImage(data.bitmap, data.hdr);
}
function showPlain() { if (!plain) plain = photo.plain(Math.min(1600, Math.max(...photo.full)), 2 ** S.a.ev, isSquare(), S.a.shift); viewer.draw(plain); }

// ---------- opening files ----------
let worker, jobs = new Map(), jobId = 0;
function decode(buffer) {
  worker ||= Object.assign(new Worker(new URL('./decode-worker.js', import.meta.url), { type: 'module' }), { onmessage: e => { const j = jobs.get(e.data.id); jobs.delete(e.data.id); e.data.error ? j.no(new Error(e.data.error)) : j.ok(e.data.raw); }, onerror: () => { for (const j of jobs.values()) j.no(new Error("This file couldn't be read.")); jobs.clear(); worker = null; } });
  return new Promise((ok, no) => { jobs.set(++jobId, { ok, no }); worker.postMessage({ id: jobId, buffer }, [buffer]); });
}
async function read(item) {
  const head = new Uint8Array(await item.file.slice(0, 4).arrayBuffer()), tiff = (head[0] === 0x49 && head[1] === 0x49 && head[2] === 42) || (head[0] === 0x4d && head[1] === 0x4d && head[3] === 42);
  if (tiff) {
    const raw = await decode(await item.file.arrayBuffer());
    if (raw.quads.length === 0) throw new Error('This RAW file is empty.');
    item.date = raw.date; const n = raw.lights.lights, mp = (raw.W * raw.H / 1e6).toFixed(0);
    item.note = `RAW, ${mp} MP. ` + (n ? `${n} clipped light${n > 1 ? 's' : ''} rebuilt from the glow around ${n > 1 ? 'them' : 'it'}.` : 'Nothing clipped.');
    return { raw };
  }
  const p = await readPicture(item.file); item.date = p.date;
  item.note = item.sample ? 'Sample scene' : p.hdr ? 'JPEG with a highlight map, which shows what is a light. How bright each light was is a guess.' : 'JPEG: how bright the lights really were is a guess. RAW is better.';
  return p;
}
async function pick(item) {
  if (S.live) closeLive();
  S.cur = item; paintQueue(); say('busy', item.sample ? 'Opening the sample' : 'Reading ' + item.file.name);
  try {
    const old = S.items.filter(i => i !== item && i.data); old.forEach(i => { i.data.bitmap?.close?.(); i.data = null; });
    item.data ||= await read(item); if (S.cur !== item) return;
    load(item.data); viewer.reset(); shape(); viewer.resize();
    note(item.note); say(); await render(); await thumbs();
    $('save').disabled = $('compare').hidden = false; $('compare').hidden = false;
  } catch (e) { say(); item.error = true; S.items = S.items.filter(i => i !== item); paintQueue(); toast(e.message); if (!S.items.length && !item.sample) openSample(); }
  buttons();
}
export async function openFiles(files) {
  const list = [...files]; if (!list.length) return;
  const video = list.find(f => f.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|3gp)$/i.test(f.name));
  if (video) { if (S.mode !== 'video') setMode('video', false); return openVideo(video); }
  if (S.mode !== 'photo') setMode('photo', false);
  S.items = list.map(file => ({ file, name: file.name.replace(/\.[^.]+$/, '') || 'photo' }));
  await pick(S.items[0]);
}
async function openSample() {
  const r = await fetch('img/sample.jpg'); if (!r.ok) return;
  S.items = []; await pick({ sample: true, name: 'sample', file: new File([await r.blob()], 'sample.jpg', { type: 'image/jpeg' }) });
}

// ---------- saving ----------
let saving = false;
async function full(item, sizes) {
  for (const long of sizes) {
    try {
      if (g.lost) { start(); load(item.data); }
      viewer.show(viewer.tex); g.trim();
      const l = Math.min(long, maxLong()), t = draw(look(), S.a, l, 0); photo.forget(2000); instant.clear();
      const px = g.read(t), w = t.w, h = t.h; g.drop(t); g.trim();
      if (g.lost || g.gl.isContextLost() || g.gl.getError() === g.gl.OUT_OF_MEMORY) throw new Error('memory');
      return { px, w, h, reduced: l < Math.min(sizes[0], maxLong()) - 1 };
    } catch (e) { if (long === sizes.at(-1)) throw new Error('This device ran out of graphics memory. Close other tabs and try again.'); g.lost = true; await new Promise(r => setTimeout(r, 300)); }
  }
}
function nameFor(item) { const a = S.a, bits = [S.look]; if (a.ev) bits.push('ev' + (a.ev > 0 ? '+' : '') + a.ev.toFixed(1)); if (a.lens) bits.push(a.lens); if (a.push && !isSquare()) bits.push('push' + a.push); if (isSquare() && a.temp !== 20) bits.push(a.temp + 'C'); if (a.format !== 'full' && !isSquare()) bits.push(a.format); return `${item.name}_${bits.join('_')}.jpg`.replace(/[^\w.+-]+/g, '_'); }
async function makeFile(item) {
  const r = await full(item, [4096, 3000, 2200]), l = look(), blob = await writeJPEG(r.px, r.w, r.h, { date: item.date, note: `Film Physics, ${l.name}` });
  return { file: new File([blob], nameFor(item), { type: 'image/jpeg' }), w: r.w, h: r.h, reduced: r.reduced };
}
function download(file) { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
const shareable = files => { try { return !!navigator.canShare?.({ files }); } catch { return false; } };
const shareAction = files => shareable(files) ? ['Share', () => navigator.share({ files }).catch(() => {})] : null;

async function save(all) {
  if (saving) return; saving = true; buttons();
  while (busy) await new Promise(r => setTimeout(r, 30)); busy = true;
  const list = all ? [...S.items] : [S.cur], done = []; let small = 0, failed = 0; const keep = S.cur;
  try {
    for (const [i, item] of list.entries()) {
      say('busy', list.length > 1 ? `Saving ${i + 1} of ${list.length}` : 'Saving', list.length > 1 ? i / list.length : null); await new Promise(r => setTimeout(r, 40));
      try { if (item !== S.cur) { S.cur.data && (S.cur.data = null); S.cur = item; item.data = await read(item); load(item.data); } const f = await makeFile(item); download(f.file); done.push(f); small += f.reduced; if (list.length > 1) await new Promise(r => setTimeout(r, 350)); } catch (e) { failed++; if (list.length === 1) throw e; }
    }
    const f = done[0]; if (f) toast((done.length > 1 ? `Saved ${done.length} photos to Downloads` : `Saved ${f.file.name}, ${f.w} × ${f.h}`) + (small ? '. Made smaller to fit this device\'s graphics memory' : '') + (failed ? `. ${failed} couldn't be read` : ''), shareAction(done.map(d => d.file)));
  } catch (e) { toast(e.message); }
  busy = saving = false; say();
  if (S.cur !== keep || !S.cur.data) await pick(keep); else await render();
  buttons();
}

// ---------- clips ----------
let run = null;
async function stopRun() { if (!run) return; run.abort.abort(); await run.done.catch(() => {}); run = null; }
async function openVideo(file) {
  if (!canUseClips()) return toast("This browser can't process clips. Chrome on Android or a computer can.");
  await stopRun(); if (S.live) closeLive(); say('busy', 'Reading ' + file.name);
  try { S.clip?.close(); S.clip = null; S.clip = await openClip(file); S.clip.name = file.name.replace(/\.[^.]+$/, ''); say(); clipNote(); preview(); }
  catch (e) { say(); toast(e.message); }
  buttons();
}
function clipNote() {
  const c = S.clip; if (!c) return; const t = timing(c, vlook());
  note(t.sub >= 4 ? `${Math.round(c.captured)} frames a second: ${t.sub} slices of light for each finished frame.` : `${Math.round(c.captured)} frames a second. Slow-motion clips work better: they record how things move within a frame.`);
}
const settingsForMovie = () => ({ bounce: S.a.bounce, age: S.a.age, push: S.a.push, lens: S.a.lens });
function direct(tex) { const c = $('view'); if (c.width !== tex.w || c.height !== tex.h) { c.width = tex.w; c.height = tex.h; } viewer.zoom = 1; viewer.centre = [0.5, 0.5]; viewer.show(tex); }
async function preview() {
  await stopRun(); if (!S.clip || S.mode !== 'video') return;
  const abort = new AbortController(), _ = shape(S.clip.w / S.clip.h); viewer.locked = true;
  const loop = async () => { while (!abort.signal.aborted) await runClip(g, S.clip, { preset: vlook(), photo: movie, short: 540, ev: () => S.vev, show: direct, signal: abort.signal, pace: true, settings: settingsForMovie }); };
  run = { abort, done: loop().catch(e => { if (!abort.signal.aborted) toast(e.message); }) };
}
async function saveClip() {
  await stopRun(); const abort = new AbortController(), p = vlook(), t = timing(S.clip, p), t0 = performance.now(); saving = true; buttons();
  say('busy', 'Working on it', 0, () => abort.abort()); let lock; try { lock = await navigator.wakeLock?.request('screen'); } catch { /* fine without */ }
  const job = runClip(g, S.clip, { preset: p, photo: movie, short: S.short, ev: () => S.vev, show: direct, save: true, signal: abort.signal, settings: settingsForMovie, progress: (f, n) => { const left = (performance.now() - t0) / f * (1 - f) / 1000; say('busy', n > 4 ? `Frame ${n} of ${t.frames}, about ${left > 90 ? Math.round(left / 60) + ' min' : Math.max(1, Math.round(left)) + ' s'} left` : 'Working on it', f, () => abort.abort()); } });
  run = { abort, done: job };
  try {
    const r = await job;
    if (r) { const file = new File([r.blob], `${S.clip.name}_${p.id}.mp4`.replace(/[^\w.+-]+/g, '_'), { type: 'video/mp4' }); download(file); toast(`Saved ${file.name}, ${r.w} × ${r.h}` + (S.clip.audio && !r.sound ? (r.slowmo ? '. Slow-motion sound is left out: it would not match' : '. The sound could not be copied') : ''), shareAction([file])); }
  } catch (e) { toast(g.lost ? 'This device ran out of graphics memory. Try the smaller size.' : e.message); }
  lock?.release?.().catch(() => {}); run = null; saving = false; say(); buttons(); if (g.lost) start(); preview();
}

// ---------- live camera ----------
async function openLive() {
  await stopRun(); const cam = new Live(g); cam.facing = S.facing || 'environment'; S.live = cam; viewer.reset(); viewer.locked = true; let engine = null, key = '', s = 0;
  note(''); say();
  try {
    await cam.start(tex => {
      if (S.live !== cam) return;
      shape(S.mode === 'photo' && isSquare() ? 1 : tex.w / tex.h);
      if (S.mode === 'video') {
        const p = vlook(), [w, h] = sizeFor(tex.w, tex.h, 720), k = [p.id, w, h].join();
        if (k !== key) { engine?.free(); engine = makeEngine(g, w, h, p, movie); key = k; }
        const f = ingest(g, tex, 0, w, h); engine.push(f, s, 1, S.vev, p.look ? STOCKS[engine.look.stock] : null); g.release(f); direct(engine.finish(settingsForMovie()));
      } else {
        const l = look(), sq = l.medium === 'instant'; movie.useTexture(null); const [w, h] = sizeFor(tex.w, tex.h, 640), f = ingest(g, tex, 0, w, h);
        movie.pic = f; movie.full = [w, h];
        const inst = liveInstant ||= new InstantPrint(movie);
        inst.g = g; movie.id = (movie.id || 0) + 1;
        const o = sq ? inst.render(l, { ...S.a, border: false }, { size: 640 }) : movie.render(l, S.a, { long: Math.max(w, h), seed: ++frames, fast: true });
        movie.pic = null; g.release(f); direct(o);
      }
    });
    cam.end = () => { engine?.free(); engine = null; liveInstant?.clear(); };
  } catch (e) { S.live = null; toast(e.message); }
  buttons();
}
let liveInstant = null, frames = 0;
function closeLive() { const cam = S.live; if (!cam) return; S.live = null; cam.stop(); cam.end?.(); viewer.locked = false; $('shutter').classList.remove('on'); buttons(); viewer.resize(); if (S.mode === 'photo') { if (S.cur?.data) { shape(); note(S.cur.note); viewer.resize(); render(); } } else if (S.clip) { clipNote(); preview(); } }
const stamp = () => { const n = new Date(), p = x => String(x).padStart(2, '0'); return `${n.getFullYear()}${p(n.getMonth() + 1)}${p(n.getDate())}_${p(n.getHours())}${p(n.getMinutes())}${p(n.getSeconds())}`; };
async function shutter() {
  const cam = S.live; if (!cam) return;
  if (S.mode === 'photo') { say('busy', 'Taking the photo'); try { const b = await cam.still(), name = `photo_${stamp()}.jpg`; closeLive(); await openFiles([new File([b], name, { type: b.type || 'image/jpeg' })]); } catch { say(); toast("The photo couldn't be taken."); } return; }
  if (!cam.rec) { await cam.record($('view')); $('shutter').classList.add('on'); $('shutter').setAttribute('aria-label', 'Stop recording'); $('flip').disabled = $('stopLive').disabled = true; }
  else { const b = await cam.endRecord(); $('shutter').classList.remove('on'); buttons(); const f = new File([b], `video_${stamp()}_${S.vlook}.${b.type.includes('mp4') ? 'mp4' : 'webm'}`, { type: b.type }); download(f); toast('Saved ' + f.name, shareAction([f])); }
}

// ---------- small interface pieces ----------
function say(kind, text = '', frac = null, cancel = null) { const b = $('busy'); b.hidden = kind !== 'busy'; if (b.hidden) return; $('busyText').textContent = text; const p = $('busyBar'); p.hidden = frac == null; if (frac != null) p.value = frac; $('cancel').hidden = !cancel; $('cancel').onclick = cancel; }
function note(t) { const n = $('note'); clearTimeout(note.t); n.textContent = t || ''; n.hidden = !t; if (t) note.t = setTimeout(() => n.hidden = true, 7000); }
function toast(text, action) { const t = $('toast'); clearTimeout(toast.t); t.textContent = text; if (action) { const b = document.createElement('button'); b.type = 'button'; b.textContent = action[0]; b.onclick = () => { t.hidden = true; action[1](); }; t.append(b); } t.hidden = false; toast.t = setTimeout(() => t.hidden = true, action ? 9000 : 6000); }
function buttons() {
  const v = S.mode === 'video', own = v ? !!S.clip : !!S.cur && !S.cur.sample;
  $('open').textContent = v ? 'Open clip' : 'Open photo'; $('save').textContent = v ? 'Save clip' : 'Save photo'; $('save').disabled = saving || (v ? !S.clip : !S.cur?.data);
  if (!v && S.items.length > 1) { $('open').textContent = 'Open'; $('save').textContent = 'Save'; }
  $('open').classList.toggle('ghost', own); $('save').classList.toggle('ghost', !own); $('saveAll').hidden = v || S.items.length < 2; $('saveAll').disabled = saving; $('saveAll').textContent = `Save all ${S.items.length}`;
  $('open').disabled = $('camera').disabled = saving; $('barMain').hidden = !!S.live; $('barLive').hidden = !S.live; $('stopLive').disabled = $('flip').disabled = false;
  $('emptyVideo').hidden = !v || !!S.clip || !!S.live;
  $('shutter').classList.toggle('rec', v); $('shutter').setAttribute('aria-label', v ? 'Record' : 'Take photo'); $('compare').hidden = v || !!S.live || !S.cur?.data; $('strip').hidden = $('say').hidden = v || !!S.live; $('queue').hidden = v || !!S.live || S.items.length < 2;
}
function setCompare() { const b = $('compare'); b.setAttribute('aria-pressed', String(comparing)); b.textContent = comparing ? 'With film' : 'Without film'; }
function compare(on) { if (on === comparing || !S.cur?.data || S.live || S.mode !== 'photo') return; comparing = on; setCompare(); on ? showPlain() : viewer.draw(); }
function holdToCompare(c) {
  let t; const off = () => { clearTimeout(t); if (t && holdToCompare.on) compare(false); holdToCompare.on = false; t = null; };
  c.addEventListener('pointerdown', () => { if (viewer.zoom > 1.01) return; t = setTimeout(() => { holdToCompare.on = true; compare(true); }, 220); });
  c.addEventListener('pointermove', e => { if (t && !holdToCompare.on && Math.hypot(e.movementX, e.movementY) > 4) { clearTimeout(t); t = null; } });
  for (const e of ['pointerup', 'pointercancel', 'pointerleave']) c.addEventListener(e, off); c.addEventListener('contextmenu', e => e.preventDefault());
}
function paintCanvas(c, tex) { const px = g.read(tex); c.width = tex.w; c.height = tex.h; c.getContext('2d').putImageData(new ImageData(px, tex.w, tex.h), 0, 0); }
function paintQueue() {
  const q = $('queue'); q.hidden = S.items.length < 2; q.replaceChildren(...S.items.map((it, i) => { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-pressed', String(it === S.cur)); b.setAttribute('aria-label', `Photo ${i + 1}: ${it.name}`); if (it.thumb) b.append(it.thumb); else b.textContent = i + 1; b.onclick = () => !saving && it !== S.cur && pick(it); return b; }));
}
let thumbRun = 0;
async function thumbs() {
  if (S.mode !== 'photo' || !S.cur?.data) return; const id = ++thumbRun, item = S.cur;
  for (const l of LOOKS) {
    while (busy) await new Promise(r => setTimeout(r, 25)); if (id !== thumbRun || S.cur !== item || g.lost) return;
    const c = document.querySelector(`#looks [data-look="${l.id}"] canvas`); if (!c) return;
    const inst = l.medium === 'instant', keep = [instant.P, instant.L, instant.key]; if (inst) { instant.P = instant.L = null; instant.key = ''; }
    const t = draw(l, { ...DEFAULTS, ev: S.a.ev, border: false }, inst ? 200 : 260, 0); paintCanvas(c, t); g.release(t); if (inst) { instant.clear(); [instant.P, instant.L, instant.key] = keep; }
    if (l.id === S.look && !item.sample && S.items.length > 1) { const k = document.createElement('canvas'); k.width = c.width; k.height = c.height; k.getContext('2d').drawImage(c, 0, 0); item.thumb = k; paintQueue(); }
    await new Promise(r => setTimeout(r, 0));
  }
}

function paintLooks() {
  const v = S.mode === 'video', list = v ? VIDEO_LOOKS : LOOKS, cur = v ? S.vlook : S.look;
  $('looks').setAttribute('aria-label', v ? 'Camera' : 'Film');
  $('looks').replaceChildren(...list.map(l => { const b = document.createElement('button'); b.type = 'button'; b.className = 'look'; b.dataset.look = l.id; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(l.id === cur)); b.innerHTML = `${v ? '' : '<canvas width="260" height="174"></canvas>'}<b>${l.name}</b><small>${l.short}</small>`; b.onclick = () => choose(l.id); return b; }));
  $('looks').classList.toggle('plain', v); describe();
}
function describe() { const l = S.mode === 'video' ? vlook() : look(); $('lookName').textContent = l.name; $('does').replaceChildren(...l.does.map(t => Object.assign(document.createElement('li'), { textContent: t }))); paintStrip(); paintControls(); }
function choose(id) {
  const v = S.mode === 'video'; if (v) S.vlook = id; else { S.look = id; store.set('fp-look', id); if (!partsOf(look()).includes(S.part)) S.part = 'print'; }
  for (const b of $('looks').children) b.setAttribute('aria-checked', String(b.dataset.look === id)); describe();
  const b = document.querySelector(`#looks [data-look="${id}"]`); b?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  if (v) { if (!S.live) { clipNote(); preview(); } } else { g.release(plain); plain = null; shape(); viewer.reset(); viewer.resize(); render(); }
}
function paintStrip() { if (S.mode !== 'photo') return; const l = look(); strip.set(l, S.a.bounce ?? STOCKS[l.stock]?.bounce ?? 0, S.part); $('say').textContent = partInfo(S.part).say || 'Tap a part of the film to see what it recorded. Hold the picture to see it without film.'; }

// ---------- settings ----------
const num = (v, d = 1) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
function slider(key, { label, min, max, step, text, hint, mini, get = () => S.a[key], put = v => S.a[key] = v, live = render }) {
  const d = document.createElement('div'); d.className = 'ctl'; const id = 'c-' + key;
  d.innerHTML = `<div class="ctl-top"><label for="${id}">${label}</label><output for="${id}"></output></div><input type="range" id="${id}" min="${min}" max="${max}" step="${step}">${hint ? `<p class="hint">${hint}</p>` : ''}`;
  const i = d.querySelector('input'), o = d.querySelector('output'), show = () => { const v = get(); i.value = v; o.textContent = text(+v); i.setAttribute('aria-valuetext', text(+v)); i.style.setProperty('--fill', (v - min) / (max - min) * 100 + '%'); };
  i.addEventListener('input', () => { put(+i.value); show(); live(); }); d.refresh = show; show();
  if (mini) { const b = document.createElement('button'); b.type = 'button'; b.className = 'mini'; b.textContent = mini[0]; b.onclick = () => mini[1](d); d.querySelector('.ctl-top').append(b); }
  return d;
}
function chips(label, options, get, put, hint) {
  const d = document.createElement('div'); d.className = 'ctl'; d.innerHTML = `${label ? `<div class="ctl-top"><span class="lab">${label}</span></div>` : ''}<div class="chips" role="group" aria-label="${label || 'Options'}"></div><p class="hint"></p>`;
  const c = d.querySelector('.chips'), show = () => { for (const b of c.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(get()))); d.querySelector('.hint').textContent = typeof hint === 'function' ? hint() : hint || ''; };
  for (const [v, name] of options) { const b = document.createElement('button'); b.type = 'button'; b.dataset.v = v; b.textContent = name; b.onclick = () => { put(v); show(); }; c.append(b); } show(); return d;
}
const openGroups = new Set();
function group(id, name, sub, kids) { const d = document.createElement('details'); d.className = 'group'; d.open = openGroups.has(id); d.innerHTML = `<summary>${name} <small>${sub}</small></summary>`; d.append(...kids); d.addEventListener('toggle', () => d.open ? openGroups.add(id) : openGroups.delete(id)); return d; }
const EV = { min: -3, max: 3, step: 0.1, text: v => v ? num(v) + ' stops' : '0' };
function lensGroup(l) {
  const cur = S.a.lens || l.lens, L = LENSES[cur], kids = [chips('', Object.entries(LENSES).map(([k, v]) => [k, v.name]), () => S.a.lens || l.lens, v => { S.a.lens = v === l.lens ? null : v; paintControls(); S.mode === 'photo' ? render() : 0; }, () => LENSES[S.a.lens || l.lens].about)];
  if (L.fnum) kids.push(slider('fnum', { label: 'Aperture', min: 5.6, max: 32, step: 0.1, text: v => 'f/' + (v < 10 ? v.toFixed(1) : Math.round(v)), hint: 'A higher number is a smaller hole, which spreads light further.' }), slider('blades', { label: 'Blades', min: 5, max: 9, step: 1, text: v => `${v} blades, ${v % 2 ? 2 * v : v} spikes`, hint: 'An odd number of blades gives twice as many spikes.' }));
  if (L.mist) kids.push(slider('mist', { label: 'Light scattered', min: 0.02, max: 0.6, step: 0.01, text: v => Math.round(v * 100) + '%' }));
  return group('lens', 'Lens', L.name, kids);
}
function paintControls() {
  const box = $('controls'), out = [];
  if (S.mode === 'video') {
    const p = vlook(); out.push(slider('vev', { ...EV, label: 'Exposure', get: () => S.vev, put: v => S.vev = v, live: () => {}, hint: p.look ? '' : 'More light also means longer trails, because the beam falls further behind.' }));
    if (!S.live) out.push(chips('Saved size', [[720, '720p'], [1080, '1080p']], () => S.short, v => S.short = +v, 'Smaller is faster. Clips are never enlarged.'));
    box.replaceChildren(...out); return;
  }
  const l = look(), a = S.a, st = STOCKS[l.stock];
  out.push(slider('ev', { ...EV, label: 'Exposure', live: () => { g.release(plain); plain = null; render(); }, hint: 'One stop is twice the light. This changes how much light hits the film, not the brightness of the result.', mini: ['Auto', d => { if (!photo.full) return; S.a.ev = Math.round(photo.meter() * 10) / 10; d.refresh(); g.release(plain); plain = null; render(); }] }));
  if (l.medium === 'instant') {
    out.push(slider('minutes', { label: 'Time since it came out', min: 0.1, max: 15, step: 0.1, text: v => v < 1 ? Math.round(v * 60) + ' s' : (v < 10 ? v.toFixed(1) : Math.round(v)) + ' min', mini: ['Watch', develop] }),
      slider('temp', { label: 'Temperature', min: 0, max: 40, step: 1, text: v => `${v} °C, ${Math.round(v * 1.8 + 32)} °F`, hint: 'Below about 13 °C the dyes escape before they are trapped. Above 28 °C the chemistry fogs.' }));
    const more = [slider('dirt', { label: 'Dirt on the rollers', min: 0, max: 6, step: 1, text: v => v ? `${v} speck${v > 1 ? 's' : ''}` : 'Clean', hint: 'Each speck leaves a mark that repeats once per turn of the roller, every 25 mm.' })];
    if (photo.full && photo.full[0] !== photo.full[1]) more.push(slider('shift', { label: 'Crop', min: -1, max: 1, step: 0.02, text: v => Math.abs(v) < 0.02 ? 'Centre' : `${Math.round(Math.abs(v) * 100)}% ${photo.full[0] > photo.full[1] ? (v < 0 ? 'left' : 'right') : (v < 0 ? 'up' : 'down')}`, live: () => { g.release(plain); plain = null; render(); } }));
    more.push(chips('Edge', [[true, 'Card border'], [false, 'Picture only']], () => S.a.border, v => { S.a.border = v === true; render(); }));
    out.push(lensGroup(l), group('print', 'Print', '', more));
  } else {
    const bounce = a.bounce ?? st.bounce;
    out.push(group('film', 'Film', FORMATS[a.format].name, [
      chips('Frame size', Object.entries(FORMATS).map(([k, f]) => [k, f.name]), () => S.a.format, v => { S.a.format = v; paintControls(); render(); }, () => `${FORMATS[S.a.format].mm} mm wide. Smaller film is enlarged more, so grain, halos and softness get bigger.`),
      slider('bounce', { label: 'Light bounced off the back', min: 0, max: 0.6, step: 0.005, get: () => S.a.bounce ?? st.bounce, put: v => S.a.bounce = v, text: v => (v * 100).toFixed(v < 0.1 ? 1 : 0) + '%', hint: 'Most film has a dark layer that keeps this near 1%. Take it away and you get halos.', live: () => { paintStrip(); render(); } }),
      slider('age', { label: 'Age', min: 0, max: 30, step: 1, text: v => v ? v + ' years' : 'Fresh', hint: 'Natural radiation fogs film slowly, the biggest grains first, and it loses speed and contrast.' }),
      slider('leak', { label: 'Light leak', min: 0, max: 1, step: 0.05, text: v => v ? Math.round(v * 100) + '%' : 'None', hint: 'Light sneaking in through the camera back reaches the red layer first, so leaks come out red to orange.' }),
      chips('Leak from', [['left', 'Left'], ['right', 'Right'], ['top', 'Top'], ['bottom', 'Bottom']], () => S.a.leakEdge, v => { S.a.leakEdge = v; if (!S.a.leak) { S.a.leak = 0.7; paintControls(); } render(); }),
    ]), group('dev', 'Development', a.push ? `pushed ${num(a.push)}` : '', [
      slider('push', { label: 'Push or pull', min: -2, max: 3, step: 0.5, text: v => v ? num(v) + ' stops' : 'Normal', hint: 'Underexpose, then develop for longer to make up for it: more contrast, more fog, coarser grain. Pulling is the reverse.' }),
      slider('cast', { label: 'Colour correction in printing', min: 0, max: 1, step: 0.01, get: () => S.a.cast == null ? (l.neutral ?? st.neutral) : 1 - S.a.cast, put: v => S.a.cast = 1 - v, text: v => Math.round(v * 100) + '%', hint: 'How far the printer is set to turn a grey card grey.' }),
    ]), lensGroup(l));
  }
  const r = document.createElement('button'); r.type = 'button'; r.className = 'btn ghost reset'; r.textContent = 'Reset settings'; r.onclick = () => { S.a = { ...DEFAULTS }; paintControls(); paintStrip(); render(); }; out.push(r);
  box.replaceChildren(...out);
}
let developing = 0;
async function develop() {
  const id = ++developing, t0 = performance.now(), T = 9000; S.part = 'print'; paintStrip();
  for (let k = 0; k < 1 && id === developing && S.look === 'instant';) { k = Math.min(1, (performance.now() - t0) / T); S.a.minutes = Math.round((0.1 + 14.9 * k ** 2.2) * 10) / 10; document.querySelector('#c-minutes')?.closest('.ctl').refresh(); await render(); }
}
function setMode(m, fresh = true) {
  if (saving) return; if (S.live) closeLive(); S.mode = m; for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-checked', String(b.dataset.mode === m));
  stopRun().then(() => { viewer.locked = m === 'video'; if (m === 'video') { if (S.clip) { clipNote(); preview(); } else if (fresh) { blank(); note(''); } } else { viewer.resize(); if (S.cur?.data) { shape(); viewer.resize(); render(); thumbs(); } else if (fresh) openSample(); } });
  paintLooks(); buttons();
}
function blank() { if (viewer.tex) { g.release(viewer.tex); viewer.tex = null; } g.target(null); g.gl.clearColor(0.11, 0.11, 0.11, 1); g.gl.clear(g.gl.COLOR_BUFFER_BIT); }

// ---------- wiring ----------
function wire() {
  $('open').onclick = () => $(S.mode === 'video' ? 'fileVideo' : 'filePhoto').click();
  for (const id of ['filePhoto', 'fileVideo']) $(id).onchange = e => { const f = [...e.target.files]; e.target.value = ''; openFiles(f); };
  $('camera').onclick = openLive; $('stopLive').onclick = closeLive; $('shutter').onclick = shutter;
  $('flip').onclick = async () => { S.facing = (S.live?.facing || 'environment') === 'environment' ? 'user' : 'environment'; const cam = S.live; S.live = null; cam?.stop(); cam?.end?.(); await openLive(); };
  $('save').onclick = () => S.mode === 'video' ? saveClip() : save(false); $('saveAll').onclick = () => save(true);
  $('compare').onclick = () => compare(!comparing);
  for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => b.dataset.mode !== S.mode && setMode(b.dataset.mode);
  strip = new Strip($('strip'), p => { S.part = p; paintStrip(); render(); });
  let n = 0; const drop = $('drop'); addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { n++; drop.hidden = false; } }); addEventListener('dragleave', () => { if (--n <= 0) { n = 0; drop.hidden = true; } }); addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); n = 0; drop.hidden = true; openFiles(e.dataTransfer.files); });
  let rt; new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { if (!viewer.locked) viewer.resize(); paintStrip(); }, 80); }).observe($('viewer'));
  $('view').addEventListener?.('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); compare(!comparing); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && S.live && !S.live.rec) closeLive(); });
}

async function main() {
  try { start(); } catch (e) { $('viewer').replaceChildren(Object.assign(document.createElement('p'), { className: 'busy', textContent: e.message })); $('bar').hidden = true; return; }
  wire(); paintLooks(); buttons();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (new URLSearchParams(location.search).has('shared') && 'caches' in window) {
    history.replaceState(null, '', location.pathname); const c = await caches.open('fp-shared'), files = [];
    for (const k of await c.keys()) { const r = await c.match(k); files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('x-name') || 'shared'), { type: r.headers.get('content-type') || '' })); await c.delete(k); }
    if (files.length) return openFiles(files);
  }
  if (S.mode === 'photo') await openSample();
}
window.filmPhysics = { S, openFiles, get gpu() { return g; }, get photo() { return photo; }, idle: () => !busy && !saving };
main();
