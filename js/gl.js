// Thin WebGL2 layer: float textures from a pool, one full-screen pass per call, uniforms by name.
// Texture row 0 is the top of the picture everywhere; only the final draw to the screen flips.

const VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

export const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;
`;

export class GPU {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser has no WebGL 2, which the simulation needs.');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error("This device's graphics chip can't render to float textures, which the simulation needs.");
    this.floatLinear = !!gl.getExtension('OES_texture_float_linear');
    this.FMT = {
      f16: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, 8], r16: [gl.R16F, gl.RED, gl.HALF_FLOAT, 2], u8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 4],
      f32: [gl.RGBA32F, gl.RGBA, gl.FLOAT, 16], r32: [gl.R32F, gl.RED, gl.FLOAT, 4], ui16: [gl.RGBA16UI, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, 8],
    };
    this.vao = gl.createVertexArray(); this.progs = new Map(); this.free = new Map(); this.bytes = 0;
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE); this.lost = false;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; this.onlost?.(); });
  }

  tex(w, h, fmt = 'f16', data = null) {
    const gl = this.gl, key = `${w}x${h}${fmt}`, pool = this.free.get(key);
    if (pool?.length && !data) { const t = pool.pop(); t.live = true; return t; }
    const [internal, format, type, bpp] = this.FMT[fmt], t = { id: gl.createTexture(), w, h, fmt, live: true, bpp };
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.id);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    const f = fmt === 'ui16' || (fmt.endsWith('32') && !this.floatLinear) ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.bytes += w * h * bpp;
    return t;
  }

  image(src) {                                   // ImageBitmap, canvas, video or VideoFrame, 8 bits
    const t = this.tex(src.displayWidth || src.videoWidth || src.width, src.displayHeight || src.videoHeight || src.height, 'u8');
    this.update(t, src); return t;
  }
  update(t, src) {
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.id);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
  }

  release(...ts) {
    for (const t of ts) { if (!t || !t.live) continue; t.live = false; const k = `${t.w}x${t.h}${t.fmt}`; (this.free.get(k) || this.free.set(k, []).get(k)).push(t); }
  }
  drop(...ts) { for (const t of ts) if (t?.id) { this.gl.deleteTexture(t.id); this.bytes -= t.w * t.h * t.bpp; t.id = null; t.live = false; } }
  trim() { for (const list of this.free.values()) { list.forEach(t => { this.gl.deleteTexture(t.id); this.bytes -= t.w * t.h * t.bpp; }); } this.free.clear(); }

  program(fs, vs = VS) {
    const key = vs === VS ? fs : vs + fs;
    let p = this.progs.get(key);
    if (p) return p;
    const gl = this.gl, id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('Shader: ' + gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => i + 1 + ': ' + l).join('\n').slice(0, 6000));
      gl.attachShader(id, s);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Link: ' + gl.getProgramInfoLog(id));
    p = { id, u: {} };
    for (let i = 0, n = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) || 0; i < n; i++) { const a = gl.getActiveUniform(id, i), name = a.name.replace('[0]', ''); p.u[name] = { loc: gl.getUniformLocation(id, a.name), type: a.type }; }
    this.progs.set(key, p); return p;
  }

  bind(p, uniforms) {
    const gl = this.gl; let unit = 0;
    gl.useProgram(p.id);
    for (const [name, v] of Object.entries(uniforms)) {
      const u = p.u[name];
      if (!u || v == null) continue;
      switch (u.type) {
        case gl.SAMPLER_2D: case gl.UNSIGNED_INT_SAMPLER_2D: gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v.id); gl.uniform1i(u.loc, unit++); break;
        case gl.FLOAT: Array.isArray(v) || ArrayBuffer.isView(v) ? gl.uniform1fv(u.loc, v) : gl.uniform1f(u.loc, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, true, v); break;                       // row-major arrays
        case gl.INT: case gl.BOOL: Array.isArray(v) ? gl.uniform1iv(u.loc, v) : gl.uniform1i(u.loc, v); break;
        case gl.INT_VEC4: gl.uniform4iv(u.loc, v); break;
        case gl.UNSIGNED_INT: gl.uniform1ui(u.loc, v); break;
        default: throw new Error('uniform type ' + u.type + ' ' + name);
      }
    }
  }

  target(out) {                                  // texture, array of textures, or null for the screen
    const gl = this.gl;
    if (!out) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); return; }
    const list = Array.isArray(out) ? out : [out];
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo ||= gl.createFramebuffer());
    for (let i = 0; i < 4; i++) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, list[i]?.id || null, 0);
    gl.drawBuffers(list.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    gl.viewport(0, 0, list[0].w, list[0].h);
  }

  // One full-screen pass. `strips` splits heavy passes so a phone's GPU watchdog never sees a long draw.
  run(fs, uniforms, out, { strips = 1 } = {}) {
    const gl = this.gl, p = this.program(fs);
    this.target(out); this.bind(p, uniforms); gl.bindVertexArray(this.vao); gl.disable(gl.BLEND);
    if (strips > 1 && out) {
      const h = (Array.isArray(out) ? out[0] : out).h, w = (Array.isArray(out) ? out[0] : out).w; gl.enable(gl.SCISSOR_TEST);
      for (let i = 0; i < strips; i++) { const a = Math.floor(h * i / strips), b = Math.floor(h * (i + 1) / strips); gl.scissor(0, a, w, b - a); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush(); }
      gl.disable(gl.SCISSOR_TEST);
    } else gl.drawArrays(gl.TRIANGLES, 0, 3);
    return out;
  }

  read(t, x = 0, y = 0, w = t.w, h = t.h) {
    const gl = this.gl; this.target(t);
    const u8 = t.fmt === 'u8', a = u8 ? new Uint8ClampedArray(w * h * 4) : new Float32Array(w * h * 4);
    gl.readPixels(x, y, w, h, gl.RGBA, u8 ? gl.UNSIGNED_BYTE : gl.FLOAT, u8 ? new Uint8Array(a.buffer) : a);
    return a;
  }
  // Resolves when the GPU has finished what was queued, without blocking the page.
  async finish() {
    const gl = this.gl, s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    for (;;) { const r = gl.clientWaitSync(s, 0, 0); if (r === gl.ALREADY_SIGNALED || r === gl.CONDITION_SATISFIED || r === gl.WAIT_FAILED || gl.isContextLost()) break; await new Promise(f => setTimeout(f, 4)); }
    gl.deleteSync(s);
  }
}

// ---------- shared building blocks ----------
const BLUR = HEAD + `uniform sampler2D uT; uniform vec3 uSigma; uniform vec2 uDir; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy), m = textureSize(uT, 0) - 1, d = ivec2(uDir); float s = max(max(uSigma.x, uSigma.y), uSigma.z); int R = int(ceil(3.5 * s));
  vec3 k = 0.5 / max(uSigma * uSigma, 1e-4), acc = vec3(0.0), sw = vec3(0.0); float a = 0.0;
  for (int i = -R; i <= R; i++) { vec4 t = texelFetch(uT, clamp(p + d * i, ivec2(0), m), 0); vec3 w = exp(-float(i * i) * k); acc += w * t.rgb; sw += w; a += w.r * t.a; }
  o = vec4(acc / sw, a / sw.r); }`;

const SHRINK = HEAD + `uniform sampler2D uT; uniform vec2 uOut; out vec4 o;
void main(){ vec2 S = vec2(textureSize(uT, 0)), r = S / uOut, a = (gl_FragCoord.xy - 0.5) * r; ivec2 n = ivec2(ceil(r * 0.5)); vec4 s = vec4(0.0);
  for (int y = 0; y < n.y; y++) for (int x = 0; x < n.x; x++) s += textureLod(uT, (a + (vec2(x, y) + 0.5) * r / vec2(n)) / S, 0.0);
  o = s / float(n.x * n.y); }`;

export function shrink(g, t, w, h, fmt = t.fmt) { w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); return g.run(SHRINK, { uT: t, uOut: [w, h] }, g.tex(w, h, fmt)); }

// Gaussian blur with a separate sigma per channel (pixels). Returns a new texture; releases `t` if asked.
export function blur(g, t, sigma, { free = false, vertical = sigma } = {}) {
  const three = v => typeof v === 'number' ? [v, v, v] : v, s = three(sigma), a = g.tex(t.w, t.h, t.fmt), b = g.tex(t.w, t.h, t.fmt), strips = Math.max(...s) * t.w * t.h > 4e7 ? 4 : 1;
  g.run(BLUR, { uT: t, uSigma: s, uDir: [1, 0] }, a, { strips }); if (free) g.release(t);
  g.run(BLUR, { uT: a, uSigma: three(vertical), uDir: [0, 1] }, b, { strips }); g.release(a);
  return b;
}
// Very wide blur: done on a reduced copy, returned small (sample it with linear filtering).
export function wideBlur(g, t, sigma) {
  const f = Math.max(1, sigma / 4), s = f > 1 ? shrink(g, t, t.w / f, t.h / f) : t, r = blur(g, s, sigma * s.w / t.w);
  if (s !== t) g.release(s);
  return r;
}
