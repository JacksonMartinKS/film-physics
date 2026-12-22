// The phone's camera as a live picture source.
export class Live {
  constructor(g) { this.g = g; this.facing = 'environment'; this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true }); }
  async start(onframe) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no camera access here. The page must be opened over https.');
    try { this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: this.facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } }); }
    catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'Camera access is off for this page. Turn it on in the browser\'s site settings, then try again.' : 'No camera was found.'); }
    this.video.srcObject = this.stream; await this.video.play(); this.on = true; this.tex = null;
    const step = async () => {
      if (!this.on) return;
      const v = this.video;
      if (v.videoWidth) {
        if (!this.tex || this.tex.w !== v.videoWidth || this.tex.h !== v.videoHeight) { this.g.drop(this.tex); this.tex = this.g.image(v); } else this.g.update(this.tex, v);
        onframe(this.tex); await this.g.finish();
      }
      if (this.on) v.requestVideoFrameCallback ? v.requestVideoFrameCallback(step) : requestAnimationFrame(step);
    };
    step();
  }
  // A full-size still from the sensor where the browser can take one, otherwise the current video frame.
  async still() {
    const track = this.stream.getVideoTracks()[0];
    if ('ImageCapture' in window) { try { return await new ImageCapture(track).takePhoto(); } catch { /* fall through */ } }
    const c = document.createElement('canvas'); c.width = this.video.videoWidth; c.height = this.video.videoHeight; c.getContext('2d').drawImage(this.video, 0, 0);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.98));
  }
  async record(canvas) {
    const s = canvas.captureStream(30);
    try { this.mic = await navigator.mediaDevices.getUserMedia({ audio: true }); s.addTrack(this.mic.getAudioTracks()[0]); } catch { this.mic = null; }
    const type = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    this.rec = new MediaRecorder(s, { mimeType: type, videoBitsPerSecond: 12e6 }); const parts = []; this.rec.ondataavailable = e => e.data.size && parts.push(e.data);
    this.done = new Promise(r => this.rec.onstop = () => { this.mic?.getTracks().forEach(t => t.stop()); r(new Blob(parts, { type: type.split(';')[0] })); }); this.rec.start(1000);
  }
  async endRecord() { this.rec.stop(); this.rec = null; return this.done; }
  stop() { this.on = false; if (this.rec) this.rec.stop(); this.rec = null; this.stream?.getTracks().forEach(t => t.stop()); this.stream = null; this.video.srcObject = null; this.g.drop(this.tex); this.tex = null; }
}
