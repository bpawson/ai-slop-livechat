// Home, the last band (#final): the crowd field. A real 3D volume of real chat lines from all eight crowds, each
// signed in its crowd's colour, behind "Give your next video a crowd.", with Slop in front. WebGL 2, no library: one
// canvas-drawn text atlas, one instanced quad per line, a perspective camera, depth fog.
//
//   crowdField(stage, { data, final });   // stage: <div class="field-stage"> inside #final (index.html)
//
// Motion: the lines drift slowly toward the camera and loop, with a small bob; the camera follows the mouse and the
// scroll through critically smoothed targets (exponential smoothing on frame time, never raw deltas), and hovering or
// focusing "Try it free" leans it in. On touch only the scroll tilts it. Reduced motion (the OS setting or the site's
// data-motion="reduce"): one still frame, no listeners.
// Words stay readable: the fragment shader keeps a clear, fading margin around every piece of text in the band (the
// headline, the line under it, both buttons), so no line is ever drawn over them, and the field fades out completely
// before the band ends: the footer below is never under it.
// Cost: WebGL 2 is probed once on this canvas; a software renderer (no GPU) counts as none and the band keeps its
// poster (one frame of this field). It builds at idle, caps the pixel ratio at 1.5, draws only while it is on screen
// and the tab is visible, and crossfades in over the poster. localStorage slop_field=force allows a software renderer
// (for headless screenshots only).

const reducedNow = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";
const SOFTWARE = /swiftshader|llvmpipe|software/i;
const FOV = 52 * Math.PI / 180, NEAR = 1.1, FAR = 17, SPEED = 0.3; // world units; the drift is SPEED units a second
const KEEP = 16, FADE = 34; // css px: the clear margin around text, then the fade back in
const MAXKEEP = 14; // clear zones: on a phone one per line of text, so the field fills the ragged ends of short lines

function webgl2(canvas) {
  let gl = null;
  try { gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "default" }); } catch { gl = null; }
  if (!gl) return null;
  let name = "";
  try {
    name = String(gl.getParameter(gl.RENDERER) || "");
    if (/^webkit webgl$/i.test(name.trim())) { const d = gl.getExtension("WEBGL_debug_renderer_info"); if (d) name = String(gl.getParameter(d.UNMASKED_RENDERER_WEBGL) || name); }
  } catch { /* unknown: treat as a GPU */ }
  let force = false;
  try { force = localStorage.getItem("slop_field") === "force"; } catch { /* storage blocked */ }
  if (SOFTWARE.test(name) && !force) { gl.getExtension("WEBGL_lose_context")?.loseContext(); return null; }
  return gl;
}

// ---- the atlas: every line drawn once, as a chat bubble in the site's shape (the tail corner is the small one) ----
function atlas(lines, phone) {
  // crowd-coloured names on the site's neutral card (the root's tokens, not the band's tinted ladder)
  const root = getComputedStyle(document.documentElement), tok = (n, d) => root.getPropertyValue(n).trim() || d;
  const fill = tok("--panel", "#212228"), ink = tok("--text", "#f1f2f7");
  const S = phone ? 0.9 : 1, F = Math.round(24 * S), pad = Math.round(14 * S), gutter = 4, h = Math.ceil(F * 1.85);
  const Wt = phone ? 1024 : 2048, meas = document.createElement("canvas").getContext("2d");
  const nf = `700 ${F}px "Noto Sans", sans-serif`, tf = `500 ${F}px "Noto Sans", "Noto Color Emoji", sans-serif`;
  const boxes = [];
  let x = gutter, y = gutter;
  for (const l of lines) {
    meas.font = nf; const nw = meas.measureText(l.user).width; meas.font = tf; const tw = meas.measureText(l.text).width;
    const w = Math.min(Wt - 2 * gutter, Math.ceil(pad * 2 + nw + 9 * S + tw));
    if (x + w + gutter > Wt) { x = gutter; y += h + gutter * 2; }
    boxes.push({ l, x, y, w, h, nw });
    x += w + gutter * 2;
  }
  const Ht = Math.ceil((y + h + gutter) / 4) * 4;
  const c = document.createElement("canvas"); c.width = Wt; c.height = Ht;
  const g = c.getContext("2d");
  g.textBaseline = "middle";
  for (const b of boxes) {
    g.globalAlpha = 0.95; g.fillStyle = fill; g.strokeStyle = "rgba(255, 255, 255, .12)"; g.lineWidth = 2;
    g.beginPath(); g.roundRect ? g.roundRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, [b.h / 2, b.h / 2, b.h / 2, 6 * S]) : g.rect(b.x, b.y, b.w, b.h); g.fill(); g.globalAlpha = 1; g.stroke();
    g.font = nf; g.fillStyle = b.l.accent || "#fff"; g.fillText(b.l.user, b.x + pad, b.y + b.h / 2 + S);
    g.font = tf; g.fillStyle = ink; g.fillText(b.l.text, b.x + pad + b.nw + 9 * S, b.y + b.h / 2 + S);
  }
  return { canvas: c, boxes, W: Wt, H: Ht, h };
}

const VS = `#version 300 es
in vec2 aCorner;
in vec3 iPos; in vec2 iSize; in vec4 iUV; in vec2 iShade;
uniform mat4 uPV;
out vec2 vUV; out vec2 vShade;
void main() {
  vec3 p = iPos + vec3((aCorner.x - 0.5) * iSize.x, (0.5 - aCorner.y) * iSize.y, 0.0);
  gl_Position = uPV * vec4(p, 1.0);
  vUV = mix(iUV.xy, iUV.zw, aCorner);
  vShade = iShade;
}`;
const FS = `#version 300 es
precision mediump float;
uniform sampler2D uTex;
uniform vec4 uKeep[${MAXKEEP}];
uniform int uKeepN;
uniform float uFade;
in vec2 vUV; in vec2 vShade;
out vec4 o;
void main() {
  vec4 c = texture(uTex, vUV);
  float k = 1.0;
  for (int i = 0; i < ${MAXKEEP}; i++) {
    if (i >= uKeepN) break;
    vec4 r = uKeep[i];
    vec2 d = max(max(r.xy - gl_FragCoord.xy, gl_FragCoord.xy - r.zw), 0.0);
    k = min(k, smoothstep(0.0, uFade, length(d)));
  }
  o = vec4(c.rgb * vShade.y, c.a) * vShade.x * k; // premultiplied: x = depth fade, y = fog (further back is darker)
}`;

export function crowdField(stage, { data, final }) {
  const cv = stage?.querySelector("canvas");
  if (!cv || !final || !window.WebGL2RenderingContext) return null;
  const phone = matchMedia("(max-width: 760px)").matches;
  const PER = phone ? 17 : 22, DPR = Math.min(1.5, devicePixelRatio || 1); // phones: more lines, most of them in the side lanes

  // the crowd: real lines per crowd from the hero clip's chat, no spam, no repeats, short enough to read
  const lines = [];
  for (const st of Object.values(data.styles)) {
    const seen = new Set();
    for (const m of st.hero?.messages || []) {
      const t = m.text.trim(), n = [...t].length;
      if (m.kind === "spam" || seen.has(t) || n < 3 || n > 38) continue;
      seen.add(t); lines.push({ accent: st.accent, user: m.user, text: t });
      if (seen.size >= PER) break;
    }
  }
  if (!lines.length) return null;

  let gl = null, prog = null, inst = null, buf = null, loc = null, A = null, P = null, N = 0;
  let W = 0, H = 0, keep = new Float32Array(MAXKEEP * 4), keepN = 0, ox = 0, oy = 0, aspect = 1;
  // a fixed scatter (seeded), so the field is the same picture for everyone and the poster matches it: a tunnel of chat
  // around the camera, far lines converging on the vanishing point behind the headline, near ones streaming past
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

  function layout() {
    const a = stage.getBoundingClientRect();
    W = Math.max(1, Math.round(a.width * DPR)); H = Math.max(1, Math.round(a.height * DPR));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    aspect = W / H; cssH = Math.max(1, a.height);
    // the vanishing point sits behind the headline block (an off-axis frustum: the projection's centre shifts there)
    const head = final.querySelector(".final-grid > div")?.getBoundingClientRect() || a;
    ox = ((head.left + head.width / 2 - a.left) / a.width) * 2 - 1;
    oy = 1 - ((head.top + head.height / 2 - a.top) / a.height) * 2;
    // the clear zones, in device px with the origin at the bottom left (gl_FragCoord)
    // a phone's text runs the full width: hug each line of the headline and the lead instead of their whole boxes, so the
    // crowd shows in the space a short line leaves (buttons keep their boxes)
    const words = [...final.querySelectorAll(".final-grid h2, .final-grid p")], btns = [...final.querySelectorAll(".final-grid .btn")];
    const lineRects = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()]; };
    let rects = phone ? [...words.flatMap(lineRects), ...btns.map((el) => el.getBoundingClientRect())] : [];
    if (!phone || rects.length > MAXKEEP) rects = [...words, ...btns].map((el) => el.getBoundingClientRect());
    const blocks = rects.filter((r) => r.width && r.height).slice(0, MAXKEEP);
    keepN = blocks.length; keep = new Float32Array(MAXKEEP * 4);
    blocks.forEach((r, i) => keep.set([(r.left - a.left - KEEP) * DPR, (a.bottom - r.bottom - KEEP) * DPR, (r.right - a.left + KEEP) * DPR, (a.bottom - r.top + KEEP) * DPR], i * 4));
    if (gl) gl.viewport(0, 0, W, H);
  }

  function build() {
    gl = webgl2(cv);
    if (!gl) return false;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    loc = Object.fromEntries(["uPV", "uTex", "uKeep", "uKeepN", "uFade"].map((n) => [n, gl.getUniformLocation(prog, n)]));
    A = atlas(lines, phone);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, A.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(loc.uTex, 0);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const aC = gl.getAttribLocation(prog, "aCorner"); gl.enableVertexAttribArray(aC); gl.vertexAttribPointer(aC, 2, gl.FLOAT, false, 0, 0);
    // per line: position (3), size (2), atlas rect (4), shade (2) = 11 floats
    N = A.boxes.length; inst = new Float32Array(N * 11);
    buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
    let off = 0;
    for (const [name, n] of [["iPos", 3], ["iSize", 2], ["iUV", 4], ["iShade", 2]]) {
      const l = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, 44, off); gl.vertexAttribDivisor(l, 1);
      off += n * 4;
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    // the lines in the volume: a golden-angle spread around the axis, depths spread far more than near
    P = A.boxes.map((b, i) => {
      const th = i * 2.399963 + rnd() * 0.5, R = 0.42 + rnd() * 0.75;
      const q = { b, th, R, z: NEAR + 0.4 + Math.pow(rnd(), 0.8) * (FAR - NEAR - 0.4), ph: rnd() * Math.PI * 2, sp: 0.85 + rnd() * 0.3, d: 0 };
      // a phone: three lines in five run down the two side lanes, spread over the band's whole height, where the words
      // are not (the shader still clears every line near text, so none ever crosses it)
      if (phone && i % 5 < 3) { q.lx = (i % 2 ? 1 : -1) * (0.7 + rnd() * 0.34); q.ly = (rnd() * 2 - 1) * 1.05; }
      return q;
    });
    return true;
  }

  // ---- camera: smoothed toward its targets on frame time (no jitter at any frame rate) ----
  const cam = { x: 0, y: 0, z: 0, lean: 0 }, aim = { x: 0, y: 0, z: 0, lean: 0 };
  let t = 0, cssH = 1;
  const scrollP = () => { const r = stage.getBoundingClientRect(); return Math.max(0, Math.min(1, (innerHeight - r.top) / (r.height + innerHeight))); };
  const mat = new Float32Array(16);
  function matrix() { // an off-axis perspective (its centre behind the headline) x a camera that moves, never turns
    const f = 1 / Math.tan(FOV / 2), nr = 0.1, fr = 60;
    const P = [f / aspect, 0, 0, 0, 0, f, 0, 0, -ox, -oy, (fr + nr) / (nr - fr), -1, 0, 0, (2 * fr * nr) / (nr - fr), 0];
    mat.set(P);
    for (let r = 0; r < 4; r++) mat[12 + r] = P[r] * -cam.x + P[4 + r] * -cam.y + P[8 + r] * -cam.z + P[12 + r];
    return mat;
  }
  const smooth = (a, b, x) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  function draw() {
    const span = FAR - NEAR, half = 5 * Math.tan(FOV / 2) * 0.9; // the tunnel's radius: just past the view, 5 units in
    const wpp = 1.8 / cssH; // world units per atlas pixel: a bubble reads about 16 css px tall 5 units in, at any size
    // where each line is now: drifting toward the camera (the camera's own travel adds to it), looping into the far dark
    for (const q of P) q.d = NEAR + ((((q.z - t * SPEED * q.sp - cam.z - cam.lean - NEAR) % span) + span) % span);
    P.sort((a, b) => b.d - a.d); // back to front
    P.forEach((q, i) => {
      const b = q.b;
      const x = (q.lx ?? Math.cos(q.th) * q.R) * half * aspect, y = (q.ly ?? Math.sin(q.th) * q.R) * half + Math.sin(t * 0.55 + q.ph) * 0.05; // world: the camera moves past them
      const fade = smooth(NEAR, NEAR + 2.6, q.d) * smooth(FAR, FAR - 3.5, q.d) * 0.95; // no pop at either end, and the nearest fade before they get big
      const fog = 0.3 + 0.7 * Math.pow(1 - (q.d - NEAR) / span, 1.3); // further back is darker
      inst.set([x, y, cam.z - q.d, b.w * wpp, b.h * wpp, b.x / A.W, b.y / A.H, (b.x + b.w) / A.W, (b.y + b.h) / A.H, fade, fog], i * 11);
    });
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniformMatrix4fv(loc.uPV, false, matrix());
    gl.uniform4fv(loc.uKeep, keep); gl.uniform1i(loc.uKeepN, keepN); gl.uniform1f(loc.uFade, FADE * DPR);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);
  }

  let raf = 0, last = 0, visible = false, shown = false, still = reducedNow(), lost = false;
  const step = (dt) => {
    t += dt;
    const k = 1 - Math.exp(-dt * 2.6), kz = 1 - Math.exp(-dt * 4); // smoothing rates (per second)
    for (const key of ["x", "y", "lean"]) cam[key] += (aim[key] - cam[key]) * k;
    cam.z += (aim.z - cam.z) * kz;
  };
  function frame(now) {
    raf = 0;
    if (!visible || lost || document.hidden) return;
    const dt = Math.min(0.1, last ? (now - last) / 1000 : 0.016);
    last = now;
    aim.z = scrollP() * 2.2; // scrolling down pushes the camera into the crowd
    if (!fine) aim.y = (scrollP() - 0.5) * -0.35; // touch: the scroll tilts it gently
    step(dt); draw(); reveal();
    raf = requestAnimationFrame(frame);
  }
  const play = () => { if (!raf && visible && !still && !lost && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } };
  function reveal() {
    if (shown) return;
    shown = true;
    stage.classList.add("on"); // the canvas crossfades in over the poster
    setTimeout(() => stage.classList.add("live"), 700);
  }
  const fine = matchMedia("(pointer: fine)").matches;

  // the clear zones follow the words: the stage, the headline block and each button, and late webfonts
  function watch(fn) {
    const ro = new ResizeObserver(fn);
    for (const el of [stage, final.querySelector(".final-grid > div"), ...final.querySelectorAll(".final-grid .btn")]) if (el) ro.observe(el);
    document.fonts?.addEventListener?.("loadingdone", fn);
  }
  function start() {
    try { if (!build()) return; } catch (e) { console.warn("[field] off:", e); return; }
    document.documentElement.classList.add("has-field");
    layout();
    cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; stage.classList.remove("on", "live"); });
    if (still) { // one still frame, redrawn only when the layout changes
      t = 6; aim.z = cam.z = 0.6; draw(); reveal();
      watch(() => { layout(); draw(); });
      return;
    }
    watch(() => { layout(); if (!raf && visible) draw(); });
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) play(); }).observe(stage);
    document.addEventListener("visibilitychange", play);
    if (fine) {
      addEventListener("pointermove", (e) => {
        if (e.pointerType !== "mouse" || !visible) return;
        const r = stage.getBoundingClientRect();
        aim.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2)) * 0.45;
        aim.y = Math.max(-1, Math.min(1, -((e.clientY - r.top) / r.height - 0.5) * 2)) * 0.28;
      }, { passive: true });
      final.addEventListener("pointerleave", () => { aim.x = aim.y = 0; });
    }
    // the call to action leans the crowd in
    for (const b of final.querySelectorAll(".cta-row .btn")) for (const [on, off] of [["pointerenter", "pointerleave"], ["focus", "blur"]]) {
      b.addEventListener(on, () => { aim.lean = b.classList.contains("primary") ? 1.1 : 0.55; });
      b.addEventListener(off, () => { aim.lean = 0; });
    }
    draw();
  }
  // the atlas and the GPU work wait for idle (and the webfont, so the bubbles measure right)
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
  idle(() => document.fonts.load('700 24px "Noto Sans"').catch(() => {}).then(start), { timeout: 600 });
  return { layout };
}
