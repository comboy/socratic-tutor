// A small WebGL viewer for the body model (components/body/server/anatomy.js writes it, components/body/web/body.js shows it): organs
// as shaded meshes, orbit / zoom / pan with mouse, wheel and fingers, and picking (which organ is
// under the pointer, from a second render where each organ is drawn in a colour that is its number).
// No library: the model is about a million triangles in one coordinate frame, and this is all it
// needs; three.js would be 700 KB more for a phone to load.
//
// createViewer(canvas, meta, buffer) -> viewer, or null when the browser has no WebGL.
//   meta: body.json; buffer: body.bin as an ArrayBuffer
//   viewer.set(id, { mode: 'full' | 'fog' | 'ghost' | 'hidden', color: '#rrggbb' })
//     over: true: it shows through what is see-through in front of it (a thin nerve or a small gland was lost in the haze)
//   viewer.select(id | null), viewer.look(name | organ id), viewer.onPick(fn(id, ev)), viewer.onHover(fn(id, x, y))
//   viewer.angle(yaw, pitch) (radians; 0, 0: from the front), viewer.fitTo(ids, { pad })
//   viewer.clear(px): the picture's lowest px pixels are under something: the view moved up and out, off them
//   viewer.cut(side | null, ids): the half on that side ('front', 'back', 'left', 'right', 'top',
//     'bottom') cut away, through the middle of those organs (all of them when none), to see inside
//   viewer.scale(id, factor, side): the organ drawn that much bigger or smaller about the middle of its
//     box, or of that side of it ('top', 'bottom', 'front', 'back', 'left', 'right': it stays put there)
//     (an animation's schematic change of size, a heart filling and squeezing; 1: as it is)
//   viewer.glow(ids): those organs light up for a moment (what a step of an animation changed)
//   viewer.onLost(fn, fnRestored): the browser took the GPU back / gave it back (draw anew then)
//   viewer.render(), viewer.destroy()
// Coordinates are BodyParts3D's: millimetres, +z up, -y the front of the body, +x the body's left.

const VS = `
attribute vec3 aPos; attribute vec3 aNor;
uniform mat4 uMVP; uniform vec3 uMin; uniform vec3 uSpan; uniform vec4 uScl;
varying vec3 vNor; varying vec3 vPos;
void main() {
  vec3 p = uMin + (aPos * 0.5 + 0.5) * uSpan;
  p = uScl.xyz + (p - uScl.xyz) * uScl.w;
  vPos = p; vNor = aNor;
  gl_Position = uMVP * vec4(p, 1.0);
}`;
const FS = `
precision mediump float;
varying vec3 vNor; varying vec3 vPos;
uniform vec4 uColor; uniform vec3 uEye; uniform float uRim; uniform float uLift; uniform vec4 uClip;
void main() {
  if (dot(vPos, uClip.xyz) > uClip.w) discard;
  vec3 n = normalize(vNor);
  vec3 v = normalize(uEye - vPos);
  if (dot(n, v) < 0.0) n = -n;
  vec3 key = normalize(vec3(0.35, -0.6, 0.75));
  float d = max(dot(n, key), 0.0);
  float head = max(dot(n, v), 0.0);
  float sky = 0.5 + 0.5 * n.z;
  float light = 0.28 + 0.16 * sky + 0.38 * d + 0.28 * head;
  float rim = pow(1.0 - head, 2.0) * uRim;
  vec3 c = uColor.rgb * light + vec3(uLift) + rim * vec3(0.9, 0.95, 1.0);
  float a = uColor.a * (1.0 + rim * 2.0);
  gl_FragColor = vec4(c, min(a, 1.0));
}`;
const PICK_FS = `
precision mediump float;
varying vec3 vPos;
uniform vec4 uColor; uniform vec4 uClip;
void main() { if (dot(vPos, uClip.xyz) > uClip.w) discard; gl_FragColor = uColor; }`;

// ---- 4×4 matrices, column-major as WebGL wants them
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), o = new Float32Array(16);
  o[0] = f / aspect; o[5] = f; o[10] = (far + near) / (near - far); o[11] = -1; o[14] = (2 * far * near) / (near - far);
  return o;
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function lookAt(eye, at, up) {
  const z = unit(sub(eye, at)), x = unit(cross(up, z)), y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}
const rgb = hex => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '')); const n = m ? parseInt(m[1], 16) : 0x999999; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

// the views the buttons offer: yaw (0: from the front), pitch
export const VIEWS = { front: [0, 0.08], back: [Math.PI, 0.08], left: [Math.PI / 2, 0.08], right: [-Math.PI / 2, 0.08], top: [0, 1.45] };

export function createViewer(canvas, meta, buffer, { background = null } = {}) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
  if (!gl) return null;
  const uint = gl.getExtension('OES_element_index_uint');
  const prog = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'aPos'); gl.bindAttribLocation(p, 1, 'aNor');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; for (const n of ['uMVP', 'uMin', 'uSpan', 'uScl', 'uColor', 'uEye', 'uRim', 'uLift', 'uClip']) u[n] = gl.getUniformLocation(p, n);
    return { p, u };
  };
  const shade = prog(VS, FS), pick = prog(VS, PICK_FS);
  const box = meta.box, min = box.slice(0, 3), span = [box[3] - box[0], box[4] - box[1], box[5] - box[2]];

  // ---- the organs' buffers; normals computed here (smooth, area-weighted)
  const organs = [];
  for (const [i, o] of meta.organs.entries()) {
    const [vAt, nv] = o.v, [tAt, nt, bytes] = o.t;
    if (bytes === 4 && !uint) continue;
    const q = new Int16Array(buffer, vAt, nv * 3), idx = bytes === 4 ? new Uint32Array(buffer, tAt, nt) : new Uint16Array(buffer, tAt, nt);
    const P = new Float32Array(nv * 3);
    for (let k = 0; k < q.length; k++) P[k] = min[k % 3] + ((q[k] / 32767) * 0.5 + 0.5) * span[k % 3];
    const N = new Float32Array(nv * 3);
    for (let k = 0; k < nt; k += 3) {
      const a = idx[k] * 3, b = idx[k + 1] * 3, c = idx[k + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz; N[b] += nx; N[b + 1] += ny; N[b + 2] += nz; N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
    }
    for (let k = 0; k < N.length; k += 3) { const l = Math.hypot(N[k], N[k + 1], N[k + 2]) || 1; N[k] /= l; N[k + 1] /= l; N[k + 2] /= l; }
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, q, gl.STATIC_DRAW);
    const nb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, nb); gl.bufferData(gl.ARRAY_BUFFER, N, gl.STATIC_DRAW);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    const b = o.box, centre = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
    organs.push({ i, id: o.id, vb, nb, ib, count: nt, type: bytes === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, box: b, centre, mode: 'full', color: rgb('#999999'), pickId: organs.length + 1, scale: 1, pivot: centre, glow: 0 });
  }
  const byId = new Map(organs.map(o => [o.id, o]));

  // ---- camera: orbit around a target
  const cam = { yaw: 0, pitch: 0.08, dist: 2400, target: [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, (box[2] + box[5]) / 2], fov: 0.5 };
  const home = { ...cam, target: [...cam.target] };
  let selected = null, hovered = null, raf = 0, dead = false;
  // the cut: what lies where dot(p, n) > d is not drawn (and can't be picked); none: nothing is
  let clip = [0, 0, 0, 1];
  const eye = () => { const c = Math.cos(cam.pitch); return [cam.target[0] + cam.dist * Math.sin(cam.yaw) * c, cam.target[1] - cam.dist * Math.cos(cam.yaw) * c, cam.target[2] + cam.dist * Math.sin(cam.pitch)]; };
  const size = () => { const r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2); return [Math.max(1, Math.round(r.width * dpr)), Math.max(1, Math.round(r.height * dpr)), r]; };
  // fit the whole body (or a box) in the window
  function fit(b, keepAngle = true, room = 1, pad = 0) {
    const [w, hgt] = size(), aspect = w / hgt;
    const c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
    const r = Math.max(30, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2) + pad;
    const fovx = 2 * Math.atan(Math.tan(cam.fov / 2) * aspect);
    cam.target = c; cam.dist = r / Math.sin(Math.min(cam.fov, fovx) / 2) * 0.92 * (room > 1 && aspect < 1 ? room * 1.3 : room);
    if (!keepAngle) { cam.yaw = 0; cam.pitch = 0.08; }
  }
  function matrices() {
    const [w, hgt] = size();
    if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
    const e = eye(), up = Math.abs(Math.cos(cam.pitch)) < 1e-3 ? [0, 1, 0] : [0, 0, 1];
    const near = Math.max(5, cam.dist / 50), far = cam.dist + 4000;
    return { e, mvp: mul(perspective(cam.fov, w / hgt, near, far), lookAt(e, cam.target, up)), w, hgt };
  }
  function bind(o, u = shade.u) {
    gl.uniform4f(u.uScl, o.pivot[0], o.pivot[1], o.pivot[2], o.scale);
    gl.bindBuffer(gl.ARRAY_BUFFER, o.vb); gl.vertexAttribPointer(0, 3, gl.SHORT, true, 6, 0); gl.enableVertexAttribArray(0);
    gl.bindBuffer(gl.ARRAY_BUFFER, o.nb); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 12, 0); gl.enableVertexAttribArray(1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, o.ib);
  }
  function draw() {
    raf = 0;
    if (dead) return;
    const { e, mvp, w, hgt } = matrices();
    gl.viewport(0, 0, w, hgt);
    const bg = background ? rgb(background()) : [0, 0, 0];
    gl.clearColor(bg[0], bg[1], bg[2], background ? 1 : 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(shade.p);
    gl.uniformMatrix4fv(shade.u.uMVP, false, mvp); gl.uniform3fv(shade.u.uMin, min); gl.uniform3fv(shade.u.uSpan, span); gl.uniform3fv(shade.u.uEye, e); gl.uniform4fv(shade.u.uClip, clip);
    const solo = selected && byId.get(selected)?.solo;
    // (an organ glowing: a step of an animation just brought it forward; it fades in GLOW ms)
    const now = performance.now(), glowOf = o => (o.glow && now - o.glow < GLOW ? 0.22 * (1 - (now - o.glow) / GLOW) : 0);
    let glowing = false;
    const look = o => {
      if (o.mode === 'hidden' || (solo && o.id !== selected && o.mode !== 'ghost')) return null;
      const sel = o.id === selected, hov = o.id === hovered;
      if (o.mode === 'ghost') return { c: o.color, a: solo ? 0.06 : 0.11, rim: 0.5, lift: 0 };
      const c = o.mode === 'fog' ? o.color.map(v => v * 0.35 + 0.42) : o.color, g = o.mode === 'full' ? glowOf(o) : 0;
      if (g) glowing = true;
      return { c, a: 1, rim: sel ? 0.3 : g, lift: (sel ? 0.1 : hov ? 0.07 : 0) + g };
    };
    const solid = [], glass = [];
    for (const o of organs) { const L = look(o); if (L) (L.a < 1 ? glass : solid).push([o, L]); }
    gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.CULL_FACE);
    const drawSolid = ([o, L]) => { bind(o); gl.uniform4f(shade.u.uColor, ...L.c, 1); gl.uniform1f(shade.u.uRim, L.rim); gl.uniform1f(shade.u.uLift, L.lift); gl.drawElements(gl.TRIANGLES, o.count, o.type, 0); };
    solid.filter(([o]) => o.id !== selected).forEach(drawSolid);
    // the organ picked: first where the others hide it (faint, through them), then itself
    const sel = solid.find(([o]) => o.id === selected);
    if (sel) {
      const [o, L] = sel;
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.depthFunc(gl.GREATER);
      bind(o); gl.uniform4f(shade.u.uColor, ...L.c, 0.45); gl.uniform1f(shade.u.uRim, 0.6); gl.uniform1f(shade.u.uLift, 0.1); gl.drawElements(gl.TRIANGLES, o.count, o.type, 0);
      gl.depthFunc(gl.LESS); gl.depthMask(true); gl.disable(gl.BLEND);
      drawSolid(sel);
    }
    // see-through ones last, far to near, front faces only, not writing depth
    glass.sort((a, b) => dot(sub(b[0].centre, e), sub(b[0].centre, e)) - dot(sub(a[0].centre, e), sub(a[0].centre, e)));
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    for (const [o, L] of glass) { bind(o); gl.uniform4f(shade.u.uColor, ...L.c, L.a); gl.uniform1f(shade.u.uRim, L.rim); gl.uniform1f(shade.u.uLift, 0); gl.drawElements(gl.TRIANGLES, o.count, o.type, 0); }
    // what the see-through ones around it are only there to place: drawn again over their haze, most of the way
    gl.depthFunc(gl.LEQUAL);
    for (const [o, L] of solid) if (o.over) { bind(o); gl.uniform4f(shade.u.uColor, ...L.c, 0.7); gl.uniform1f(shade.u.uRim, 0); gl.uniform1f(shade.u.uLift, L.lift); gl.drawElements(gl.TRIANGLES, o.count, o.type, 0); }
    gl.depthFunc(gl.LESS); gl.depthMask(true); gl.disable(gl.BLEND);
    after.forEach(f => f());
    if (glowing) render();
  }
  const GLOW = 1100;
  const after = [];
  const render = () => { if (!raf && !dead) raf = requestAnimationFrame(draw); };

  // ---- picking: each drawn organ in its own flat colour, off screen, one pixel read back
  let fb = null, fbSize = [0, 0];
  function pickAt(cx, cy) {
    const { mvp, w, hgt } = matrices();
    if (!fb || fbSize[0] !== w || fbSize[1] !== hgt) {
      if (fb) { gl.deleteFramebuffer(fb.f); gl.deleteTexture(fb.t); gl.deleteRenderbuffer(fb.d); }
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, hgt, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, hgt);
      const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
      fb = { f, t, d }; fbSize = [w, hgt];
    }
    const r = canvas.getBoundingClientRect(), px = Math.floor((cx - r.left) / r.width * w), py = Math.floor((1 - (cy - r.top) / r.height) * hgt);
    if (px < 0 || py < 0 || px >= w || py >= hgt) return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb.f);
    gl.viewport(0, 0, w, hgt);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(px, py, 1, 1);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.useProgram(pick.p);
    gl.uniformMatrix4fv(pick.u.uMVP, false, mvp); gl.uniform3fv(pick.u.uMin, min); gl.uniform3fv(pick.u.uSpan, span); gl.uniform4fv(pick.u.uClip, clip);
    const solo = selected && byId.get(selected)?.solo;
    for (const o of organs) {
      // what is drawn solid can be picked; a ghost (the skin) only where nothing else is
      if (o.mode === 'hidden' || o.mode === 'ghost' || (solo && o.id !== selected)) continue;
      bind(o, pick.u); gl.uniform4f(pick.u.uColor, (o.pickId & 255) / 255, (o.pickId >> 8 & 255) / 255, 0, 1);
      gl.drawElements(gl.TRIANGLES, o.count, o.type, 0);
    }
    const px4 = new Uint8Array(4);
    gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px4);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const id = px4[0] + (px4[1] << 8);
    return id ? organs[id - 1]?.id || null : null;
  }

  // ---- pointer: drag turns, right/Shift-drag or two fingers pan, wheel or pinch zooms, a tap picks
  const pts = new Map();
  let drag = null, onPick = () => {}, onHover = () => {}, hoverT = 0;
  const panBy = (dx, dy) => {
    const s = (2 * cam.dist * Math.tan(cam.fov / 2)) / canvas.getBoundingClientRect().height;
    const right = [Math.cos(cam.yaw), Math.sin(cam.yaw), 0], up = [-Math.sin(cam.pitch) * Math.sin(cam.yaw), Math.sin(cam.pitch) * Math.cos(cam.yaw), Math.cos(cam.pitch)];
    for (let k = 0; k < 3; k++) cam.target[k] += (-dx * right[k] + dy * up[k]) * s;
  };
  const zoomBy = f => { cam.dist = Math.min(6000, Math.max(40, cam.dist * f)); };
  const down = ev => {
    canvas.setPointerCapture?.(ev.pointerId);
    pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
    drag = { x: ev.clientX, y: ev.clientY, moved: 0, pan: ev.button === 2 || ev.shiftKey, two: pts.size >= 2 ? spread() : null, t: Date.now() };
  };
  const spread = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; };
  const move = ev => {
    if (!drag) { if (ev.pointerType === 'mouse' && Date.now() - hoverT > 60) { hoverT = Date.now(); const id = pickAt(ev.clientX, ev.clientY); if (id !== hovered) { hovered = id; render(); } onHover(id, ev.clientX, ev.clientY); } return; }
    if (!pts.has(ev.pointerId)) return;
    pts.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (pts.size >= 2) {
      const s = spread();
      if (drag.two) { zoomBy(drag.two.d / Math.max(1, s.d)); panBy(s.c[0] - drag.two.c[0], s.c[1] - drag.two.c[1]); }
      drag.two = s; drag.moved += 10; render(); return;
    }
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    drag.x = ev.clientX; drag.y = ev.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.pan) panBy(dx, dy);
    else { cam.yaw -= dx * 0.008; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch + dy * 0.006)); }
    render();
  };
  const up = ev => {
    pts.delete(ev.pointerId);
    if (drag && !pts.size) {
      if (drag.moved < 6 && Date.now() - drag.t < 600 && ev.button !== 2) { const id = pickAt(ev.clientX, ev.clientY); onPick(id, ev); }
      drag = null;
    } else if (drag && pts.size === 1) { const [p] = [...pts.values()]; drag.x = p[0]; drag.y = p[1]; drag.two = null; }
  };
  const wheel = ev => { ev.preventDefault(); zoomBy(Math.exp(ev.deltaY * (ev.deltaMode ? 0.05 : 0.0012))); render(); };
  const leave = () => { if (hovered) { hovered = null; render(); } onHover(null); };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', ev => ev.preventDefault());
  const ro = new ResizeObserver(() => render()); ro.observe(canvas);
  // the GPU taken back (a phone short of memory, a driver reset): every buffer is gone; the page is
  // told, and told again when it may draw anew (preventDefault asks the browser for that)
  let onLost = null, onRestored = null;
  canvas.addEventListener('webglcontextlost', ev => { if (dead) return; ev.preventDefault(); dead = true; ro.disconnect(); cancelAnimationFrame(raf); onLost?.(); });
  canvas.addEventListener('webglcontextrestored', () => { if (onRestored && canvas.isConnected) onRestored(); });
  fit(box, false); Object.assign(home, { ...cam, target: [...cam.target] });

  // the box around these organs (those of them in the model), or null
  function boxOf(ids) {
    const bs = (ids || []).map(id => byId.get(id)?.box).filter(Boolean); if (!bs.length) return null;
    return [0, 1, 2].map(k => Math.min(...bs.map(b => b[k]))).concat([3, 4, 5].map(k => Math.max(...bs.map(b => b[k]))));
  }
  // where an organ is on screen (for a label): [x, y] in CSS pixels, or null behind the camera
  function project(id) {
    const o = byId.get(id); if (!o) return null;
    const { mvp } = matrices(), p = o.centre;
    const x = mvp[0] * p[0] + mvp[4] * p[1] + mvp[8] * p[2] + mvp[12], y = mvp[1] * p[0] + mvp[5] * p[1] + mvp[9] * p[2] + mvp[13], w = mvp[3] * p[0] + mvp[7] * p[1] + mvp[11] * p[2] + mvp[15];
    if (w <= 0) return null;
    const r = canvas.getBoundingClientRect();
    return [(x / w * 0.5 + 0.5) * r.width, (1 - (y / w * 0.5 + 0.5)) * r.height];
  }
  return {
    organs: organs.map(o => o.id),
    set(id, { mode, color, solo, over } = {}) { const o = byId.get(id); if (!o) return; if (mode) o.mode = mode; if (color) o.color = rgb(color); if (solo !== undefined) o.solo = solo; if (over !== undefined) o.over = over; render(); },
    scale(id, f, side = null) {
      const o = byId.get(id); if (!o) return;
      o.scale = Number.isFinite(f) && f > 0 ? f : 1;
      // (-y is the front of the body, +x its left, +z up)
      const face = { front: [1, 1], back: [1, 4], left: [0, 3], right: [0, 0], top: [2, 5], bottom: [2, 2] }[side];
      o.pivot = face ? o.centre.map((c, k) => (k === face[0] ? o.box[face[1]] : c)) : o.centre;
      render();
    },
    glow(ids) { const now = performance.now(); for (const id of ids || []) { const o = byId.get(id); if (o) o.glow = now; } render(); },
    select(id) { selected = id && byId.has(id) ? id : null; render(); },
    // a named view (VIEWS), 'home' (the whole body from the front), or an organ id (turned to it, framed)
    look(name) {
      if (VIEWS[name]) { [cam.yaw, cam.pitch] = VIEWS[name]; }
      else if (name === 'home') Object.assign(cam, { ...home, target: [...home.target] });
      else if (byId.has(name)) fit(byId.get(name).box, true, 1.8);   // (with room around it: where it is matters as much as what)
      render();
    },
    // (pad: this many millimetres more on every side, for what is around them)
    fitTo(ids, { pad = 0 } = {}) {
      const b = boxOf(ids); if (!b) return;
      fit(b, true, 1, pad);
      render();
    },
    angle(yaw, pitch) { cam.yaw = yaw; cam.pitch = Math.max(-1.5, Math.min(1.5, pitch)); render(); },
    cut(side, ids = []) {
      const b = boxOf(ids) || box, c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
      // (-y is the front of the body, +x its left, +z up)
      const n = { front: [0, -1, 0], back: [0, 1, 0], left: [1, 0, 0], right: [-1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1] }[side];
      clip = n ? [...n, dot(n, c)] : [0, 0, 0, 1];
      render();
    },
    // the foot of the picture is covered, this many pixels of it: what is in the middle goes to the middle of the rest
    clear(px) {
      const { width, height } = canvas.getBoundingClientRect(), foot = Math.min(px, height * 0.6);
      cam.dist *= Math.min(width, height) / Math.min(width, height - foot);
      panBy(0, -foot / 2);
      render();
    },
    // what 'home' (the Whole body button's view, and the one it opened on) is: the view as it is now
    home() { Object.assign(home, { ...cam, target: [...cam.target] }); },
    whole() { fit(box, false); render(); },
    pickAt, project, render,
    onPick(fn) { onPick = fn; }, onHover(fn) { onHover = fn; }, onDraw(fn) { after.push(fn); },
    onLost(lost, restored) { onLost = lost; onRestored = restored; },
    camera: cam,
    destroy() { const was = dead; dead = true; onRestored = null; ro.disconnect(); cancelAnimationFrame(raf); if (!was) gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
