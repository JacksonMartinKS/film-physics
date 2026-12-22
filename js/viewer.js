// Shows a finished texture in the page's canvas, with pinch, wheel and drag to look closer.
import { HEAD } from './gl.js';

const FIT = HEAD + `uniform sampler2D uT; uniform vec2 uCanvas, uCentre; uniform float uScale; uniform vec3 uBack; out vec4 o;
void main(){ vec2 S = vec2(textureSize(uT, 0)), p = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y), q = (p - 0.5 * uCanvas) / uScale + uCentre * S;
  vec2 e = clamp(min(q, S - q) * uScale + 0.5, 0.0, 1.0); float in_ = e.x * e.y; if (in_ <= 0.0) { o = vec4(uBack, 1.0); return; }
  int n = clamp(int(ceil(0.5 / uScale)), 1, 6); vec3 s = vec3(0.0);
  for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) s += textureLod(uT, clamp(q + ((vec2(x, y) + 0.5) / float(n) - 0.5) / uScale, vec2(0.5), S - 0.5) / S, 0.0).rgb;
  o = vec4(mix(uBack, s / float(n * n), in_), 1.0); }`;

export class Viewer {
  constructor(g, canvas, onzoom) {
    this.g = g; this.canvas = canvas; this.onzoom = onzoom; this.zoom = 1; this.centre = [0.5, 0.5]; this.tex = null; this.pointers = new Map(); this.back = [0.11, 0.11, 0.11];
    const at = e => { const r = canvas.getBoundingClientRect(), k = canvas.width / r.width; return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; };
    canvas.addEventListener('pointerdown', e => { if (this.locked) return; this.pointers.set(e.pointerId, at(e)); if (this.zoom > 1 || this.pointers.size > 1) canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
      const old = this.pointers.get(e.pointerId); if (!old || !this.tex) return;
      const now = at(e), pts = [...this.pointers.values()];
      if (pts.length === 1) { if (this.zoom > 1) this.pan(now[0] - old[0], now[1] - old[1]); }
      else { const other = [...this.pointers].find(([k]) => k !== e.pointerId)[1], d0 = Math.hypot(old[0] - other[0], old[1] - other[1]), d1 = Math.hypot(now[0] - other[0], now[1] - other[1]); this.pan((now[0] - old[0]) / 2, (now[1] - old[1]) / 2); this.scaleAt(d1 / Math.max(d0, 1), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2); }
      this.pointers.set(e.pointerId, now); this.draw();
    });
    const up = e => { this.pointers.delete(e.pointerId); };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(t, up);
    canvas.addEventListener('wheel', e => { if (this.locked || !this.tex || !(e.ctrlKey || this.zoom > 1 || e.deltaY < 0)) return; e.preventDefault(); this.scaleAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), ...at(e)); this.draw(); }, { passive: false });
    canvas.addEventListener('dblclick', e => { if (this.locked || !this.tex) return; if (this.zoom > 1) this.reset(); else { const target = 1 / this.fit; this.scaleAt(Math.max(3, Math.min(target * (this.fullLong || this.tex.w) / Math.max(this.tex.w, this.tex.h), 12)), ...at(e)); } this.draw(); });
  }
  get fit() { const c = this.canvas, t = this.tex; return Math.min(c.width / t.w, c.height / t.h); }
  get scale() { return this.fit * this.zoom; }
  // Pixels of picture needed along its long side for the current zoom.
  get need() { return this.tex ? this.scale * Math.max(this.tex.w, this.tex.h) : 0; }
  reset() { this.zoom = 1; this.centre = [0.5, 0.5]; this.onzoom?.(); }
  pan(dx, dy) { const t = this.tex; this.centre[0] -= dx / this.scale / t.w; this.centre[1] -= dy / this.scale / t.h; this.clamp(); }
  scaleAt(f, x, y) {
    const z = Math.min(Math.max(this.zoom * f, 1), 24), t = this.tex, c = this.canvas, before = this.scale; this.zoom = z; const after = this.scale;
    this.centre[0] += (x - c.width / 2) * (1 / before - 1 / after) / t.w; this.centre[1] += (y - c.height / 2) * (1 / before - 1 / after) / t.h; this.clamp(); this.onzoom?.();
  }
  clamp() { const t = this.tex, c = this.canvas, s = this.scale; for (const [i, a, b] of [[0, c.width, t.w], [1, c.height, t.h]]) { const half = a / s / b / 2; this.centre[i] = half >= 0.5 ? 0.5 : Math.min(Math.max(this.centre[i], half), 1 - half); } }
  resize() { const r = this.canvas.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 3), w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d)); if (w !== this.canvas.width || h !== this.canvas.height) { this.canvas.width = w; this.canvas.height = h; } this.draw(); }
  show(tex) { const old = this.tex; this.tex = tex; if (old && old !== tex) this.g.release(old); this.clamp(); this.draw(); }
  draw(tex = this.tex) {
    if (!tex || this.g.lost) return; const c = this.canvas, fit = Math.min(c.width / tex.w, c.height / tex.h);
    this.g.run(FIT, { uT: tex, uCanvas: [c.width, c.height], uCentre: this.centre, uScale: fit * this.zoom, uBack: this.back }, null);
  }
}
