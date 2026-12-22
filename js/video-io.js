// Reading and writing clips. Decoding and encoding use the phone's own video hardware through WebCodecs;
// mediabunny handles the file format around it.
import { Tube, Movie, ingest } from './tube.js';
import { STOCKS } from './looks.js';

let MB; const lib = async () => MB ||= await import('../vendor/mediabunny/mediabunny.min.mjs');
export const canUseClips = () => 'VideoDecoder' in window && 'VideoEncoder' in window;

export async function openClip(file) {
  const { Input, ALL_FORMATS, BlobSource } = await lib(), input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  const track = await input.getPrimaryVideoTrack().catch(() => null);
  if (!track) throw new Error("There's no video in this file, or it's a kind this page can't read.");
  if (!await track.canDecode()) throw new Error(track.codec === 'hevc' ? "This browser can't decode H.265, the format Pixel phones record by default. Try Chrome on the phone itself, or turn off “Store videos efficiently” in the camera's settings." : `This browser can't decode this clip (${track.codec || 'unknown format'}).`);
  const stats = await track.computePacketStats(120), raw = (await input.getMetadataTags().catch(() => ({}))).raw || {}, tag = Object.entries(raw).find(([k]) => /capture\.fps/i.test(k))?.[1];
  let cap = typeof tag === 'number' ? tag : tag instanceof Uint8Array ? (tag.length === 4 ? new DataView(tag.buffer, tag.byteOffset).getFloat32(0) : parseFloat(new TextDecoder().decode(tag))) : parseFloat(tag?.value ?? tag);
  const fps = stats.averagePacketRate; if (!(cap > 1 && cap < 2000)) cap = 0;
  return { file, input, track, fps, captured: cap || fps, w: track.displayWidth, h: track.displayHeight, seconds: await track.computeDuration(), audio: await input.getPrimaryAudioTrack().catch(() => null), close: () => input.dispose() };
}

// Frame timing: how many source frames make one finished frame, and the speed that keeps real time.
export function timing(clip, preset) {
  const want = preset.look ? Movie.rate : Tube.rate, sub = Math.max(1, Math.round(clip.captured / want));
  return { sub, fps: clip.captured / sub, slowmo: clip.captured > 1.5 * clip.fps, frames: Math.floor(clip.seconds * clip.fps / sub) };
}
export function sizeFor(w, h, short) { const f = Math.min(1, short / Math.min(w, h)); return [Math.round(w * f / 2) * 2, Math.round(h * f / 2) * 2]; }
export const makeEngine = (g, w, h, preset, photo) => preset.look ? new Movie(g, w, h, preset, photo) : new Tube(g, w, h, preset);

// Runs a clip through an engine. `show(tex)` displays a finished frame; with `save`, frames are also encoded.
export async function runClip(g, clip, { preset, photo, short, ev, show, save = false, signal, progress, pace = false, settings }) {
  const M = await lib(), [w, h] = sizeFor(clip.w, clip.h, short), { sub, fps, slowmo } = timing(clip, preset), sink = new M.VideoSampleSink(clip.track), engine = makeEngine(g, w, h, preset, photo);
  let out, src, canvas, audio, src8 = null, ow = 0, oh = 0, n = 0, i = 0; const t0 = performance.now();
  const begin = async tex => {
    ow = tex.w & ~1; oh = tex.h & ~1;
    const codec = await M.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1', 'vp8'], { width: ow, height: oh });
    if (!codec) throw new Error("This browser can't write video at this size. Try a smaller one.");
    out = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
    canvas = new OffscreenCanvas(ow, oh); src = new M.VideoSampleSource({ codec, bitrate: Math.round(ow * oh * fps * 0.22), keyFrameInterval: 2 }); out.addVideoTrack(src, { frameRate: fps });
    if (clip.audio && !slowmo) { const c = clip.audio.codec; if (c && out.format.getSupportedAudioCodecs().includes(c)) { audio = new M.EncodedAudioPacketSource(c); out.addAudioTrack(audio); } }
    await out.start();
    if (audio) { const meta = { decoderConfig: await clip.audio.getDecoderConfig() }, limit = clip.seconds; (async () => { try { for await (const p of new M.EncodedPacketSink(clip.audio).packets()) { if (signal?.aborted || p.timestamp > limit) break; if (p.timestamp >= 0) await audio.add(p, meta); } } catch { /* picture still saves */ } audio.close(); })(); }
  };
  try {
    for await (const s of sink.samples()) {
      if (signal?.aborted) { s.close(); break; }
      const vf = s.toVideoFrame(), rot = s.rotation; s.close();
      if (!src8 || src8.w !== vf.displayWidth || src8.h !== vf.displayHeight) { g.drop(src8); src8 = g.image(vf); } else g.update(src8, vf);
      vf.close();
      const f = ingest(g, src8, rot, w, h), k = i % sub; engine.push(f, k, sub, ev(), preset.look ? STOCKS[engine.look.stock] : null); g.release(f); i++;
      if (k !== sub - 1) continue;
      const tex = engine.finish(settings?.());
      if (save) {
        if (!out) await begin(tex);
        const px = g.read(tex, 0, 0, ow, oh), frame = new M.VideoSample(px, { format: 'RGBX', codedWidth: ow, codedHeight: oh, timestamp: n / fps, duration: 1 / fps, colorSpace: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'rgb', fullRange: true } });
        await src.add(frame); frame.close();
      }
      show(tex); n++; progress?.(i / (clip.seconds * clip.fps), n);
      if (pace) { const wait = t0 + n / fps * 1000 - performance.now(); if (wait > 1) await new Promise(r => setTimeout(r, wait)); else await g.finish(); } else await g.finish();
    }
    if (!save || signal?.aborted) { if (out) await out.cancel(); return null; }
    if (!out) throw new Error('This clip is too short: it needs at least ' + sub + ' frames.');
    src.close(); await out.finalize();
    return { blob: new Blob([out.target.buffer], { type: 'video/mp4' }), frames: n, fps, w: ow, h: oh, slowmo, sound: !!audio };
  } finally { engine.free(); g.drop(src8); }
}
