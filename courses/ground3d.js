// The ground: the map's own tiles, laid flat or over the ground's shape, seen from
// the side (WebGL). courses/map.js has the camera and the tiles; the gates are drawn over this one.
import { TILE, tileKey } from './map.js';

const VERTEX = `#version 300 es
in vec3 at; in vec2 uv;
uniform vec3 eye, right, up, ahead; uniform vec4 lens;   // lens: across, up, near, far
out vec2 v; out float d;
void main() {
  vec3 p = at - eye; d = dot(p, ahead); v = uv;
  gl_Position = vec4(dot(p, right) * lens.x, dot(p, up) * lens.y, (d * (lens.w + lens.z) - 2.0 * lens.w * lens.z) / (lens.w - lens.z), d);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 v; in float d;
uniform sampler2D picture; uniform vec3 sky; uniform vec2 haze;
out vec4 colour;
void main() { colour = vec4(mix(texture(picture, v).rgb, sky, smoothstep(haze.x, haze.y, d)), 1.0); }`;
export const SKY = [10, 37, 51];
const REACH = 9, FINE = 16, MOST = 72;   // how far is drawn, in distances to the middle; pieces of a tile over a shape; tiles

// Which tiles to draw, near ones finer (and slow, sharp pictures only there): [{ z, x, y, wx, wy, size }], places on the world of side 1.
export function tilesInView(map, source) {
  const cam = map.camera(), reach = cam.far * REACH, c = map.world, pick = (z) => (source.under && z <= source.under.maxZoom ? source.under : source);
  const wide = map.width / 2 / cam.f * 1.15 + 0.05, tall = map.height / 2 / cam.f * 1.15 + 0.05, slack = map.terrain ? 80 : 0;
  const first = Math.max(0, Math.min(source.maxZoom, Math.floor(Math.log2(cam.k / reach)))), n = 2 ** first, r = reach / cam.k;
  for (let bar = 1.5; ; bar *= 1.3) {
    const out = [];
    const visit = (z, x, y) => {
      const size = 1 / 2 ** z, m = size * cam.k, x0 = (x * size - c.x) * cam.k, y1 = -(y * size - c.y) * cam.k, x1 = x0 + m, y0 = y1 - m;
      const near = (v, a, b) => Math.max(a - v, 0, v - b);
      if (Math.hypot(near(0, x0, x1), near(0, y0, y1)) > reach) return;
      const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([a, b]) => map.seen({ x: a, y: b, z: 0 }));
      if (corners.every((p) => p.d < -slack) || corners.every((p) => p.r > p.d * wide + slack) || corners.every((p) => p.r < -p.d * wide - slack)
        || corners.every((p) => p.u > p.d * tall + slack) || corners.every((p) => p.u < -p.d * tall - slack)) return;
      const away = Math.hypot(near(cam.eye.x, x0, x1), near(cam.eye.y, y0, y1), cam.eye.z), from = pick(z);
      if (z < source.maxZoom && m * cam.f / Math.max(1, away) > (from.side ?? TILE) * bar) { for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) visit(z + 1, x * 2 + i, y * 2 + j); return; }
      const all = 2 ** z;
      out.push({ z, x: ((x % all) + all) % all, y, wx: x * size, wy: y * size, size, source: from, away });
    };
    for (let y = Math.max(0, Math.floor((c.y - r) * n)); y <= Math.min(n - 1, Math.floor((c.y + r) * n)); y++)
      for (let x = Math.floor((c.x - r) * n); x <= Math.floor((c.x + r) * n); x++) visit(first, x, y);
    if (out.length <= MOST) return out.sort((a, b) => a.away - b.away);
  }
}

export class Ground3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.age = 0;            // pictures belong to one life of the graphics context
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; });
    canvas.addEventListener('webglcontextrestored', () => { this.start(); this.again?.(); });
    this.start();
  }
  get works() { return !!this.gl; }
  start() {
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: true });
    this.gl = null;
    if (!gl || gl.isContextLost()) return;
    const program = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) { const s = gl.createShader(kind); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(program, s); }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    this.at = Object.fromEntries(['eye', 'right', 'up', 'ahead', 'lens', 'sky', 'haze'].map((n) => [n, gl.getUniformLocation(program, n)]));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    for (const [name, size, from] of [['at', 3, 0], ['uv', 2, 12]]) { const a = gl.getAttribLocation(program, name); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 20, from); }
    const order = (n) => { const o = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + n + 1; o.push(a, b, a + 1, a + 1, b, b + 1); } return o; };
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([...order(1), ...order(FINE)]), gl.STATIC_DRAW);
    this.sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    gl.enable(gl.DEPTH_TEST);
    this.age++;
    this.gl = gl;
  }
  picture(have) {
    const gl = this.gl;
    if (have.tex && have.age === this.age) { gl.bindTexture(gl.TEXTURE_2D, have.tex); return; }
    have.tex = gl.createTexture(); have.age = this.age;
    gl.bindTexture(gl.TEXTURE_2D, have.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, have.img);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (this.sharp) gl.texParameteri(gl.TEXTURE_2D, this.sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(this.sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  }
  forget(have) { if (have.tex && have.age === this.age) this.gl?.deleteTexture(have.tex); have.tex = null; }

  // wanted: gets the keys of the tiles this view uses
  draw(map, wanted) {
    const gl = this.gl, cam = map.camera(), { canvas } = this;
    if (canvas.width !== map.canvas.width || canvas.height !== map.canvas.height) { canvas.width = map.canvas.width; canvas.height = map.canvas.height; }
    gl.viewport(0, 0, canvas.width, canvas.height);
    const sky = SKY.map((v) => v / 255);
    gl.clearColor(...sky, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    for (const k of ['eye', 'right', 'up', 'ahead']) gl.uniform3f(this.at[k], cam[k].x, cam[k].y, cam[k].z);
    gl.uniform4f(this.at.lens, cam.f / (map.width / 2), cam.f / (map.height / 2), cam.far / 50, cam.far * (REACH + 3));
    gl.uniform3f(this.at.sky, ...sky);
    gl.uniform2f(this.at.haze, cam.far * 3.5, cam.far * REACH);
    let none = false;
    const c = map.world, n = map.terrain ? FINE : 1, side = n + 1, data = new Float32Array(side * side * 5);
    for (const t of tilesInView(map, map.source)) {
      let have = map.tile(t.source, t, wanted), up = 0;
      if (have.bad || !have.done && t.source.under) {
        const z = map.coarser(t.source, t, wanted), middle = c.x >= t.wx && c.x < t.wx + t.size && c.y >= t.wy && c.y < t.wy + t.size;
        if (middle && t.source.photo && z < Math.min(14, t.z - 2)) none = true;
      }
      // meanwhile (or where there is none so deep): a piece of the nearest one above it
      for (const s of [t.source, map.source.under, map.source]) {
        for (up = 0; s && up <= 8 && t.z >= up; up++) { have = map.tiles.get(tileKey(s, { z: t.z - up, x: t.x >> up, y: t.y >> up })); if (have?.done && !have.bad) break; have = null; }
        if (have) break;
      }
      if (!have) continue;
      const k = 1 / 2 ** up, u0 = (t.x % 2 ** up) * k, v0 = (t.y % 2 ** up) * k;
      let o = 0;
      for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        const x = t.wx + t.size * i / n, y = t.wy + t.size * j / n;
        data[o++] = (x - c.x) * cam.k; data[o++] = (c.y - y) * cam.k; data[o++] = map.terrain ? map.groundIn(x, y) : 0;
        data[o++] = u0 + k * i / n; data[o++] = v0 + k * j / n;
      }
      this.picture(have);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
      gl.drawElements(gl.TRIANGLES, n * n * 6, gl.UNSIGNED_SHORT, n === 1 ? 0 : 12);
    }
    if (none) map.nothing(map.source);
  }
}
