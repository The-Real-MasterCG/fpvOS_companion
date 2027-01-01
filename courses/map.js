// A map to look at and touch, drawn on one canvas: map or satellite tiles under
// whatever the page draws over them, or a plain grid of metres with no tiles at all.
// Web Mercator, seen from the side. Nothing is asked of any server until a source is given.
//
// The page draws and takes the pointer first (options.draw, options.down); what
// it leaves moves the view: turned to `bearing` and leant back by `pitch`, 0 being straight down.
// A drag looks around; Shift, the right button or two fingers move, two fingers or the wheel zoom.
// From far off, with countries in view, it looks straight down and a drag moves.

export const TILE = 256;
const RAD = Math.PI / 180, ROUND = 2 * Math.PI * 6378137;
export const MIN_ZOOM = 2, MAX_ZOOM = 21;
const LENS = 36 * RAD, PITCH = [0, 84];
export const FAR = 11, NEAR = 14;   // zooms: straight down up to the first, leant back in full from the second
export const tileKey = (s, t) => `${s.id}/${t.z}/${t.x}/${t.y}`;

// Places on the world as a square of side 1, and back.
export function toWorld({ lat, lon }) {
  const s = Math.sin(Math.min(85.05, Math.max(-85.05, lat)) * RAD);
  return { x: lon / 360 + 0.5, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
}
export function fromWorld({ x, y }) {
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD, lon: ((((x - 0.5) * 360 + 180) % 360) + 360) % 360 - 180 };
}
export const metresPerPixel = (lat, zoom) => Math.cos(lat * RAD) * ROUND / (TILE * 2 ** zoom);

const KEEP = 400;   // tiles held

// A picture of one colour all over: how some services say that they have none of a place.
const small = globalThis.document && Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('2d', { willReadFrequently: true });
function blank(img) {
  small.drawImage(img, 0, 0, 8, 8);
  const d = small.getImageData(0, 0, 8, 8).data;
  for (let k = 0; k < 3; k++) { let lo = 255, hi = 0; for (let i = k; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); } if (hi - lo > 4) return false; }
  return true;
}

export class MapView {
  constructor(canvas, { centre = { lat: 20, lon: 0 }, zoom = 2, draw = () => {}, down = () => null, moved = () => {}, failed = () => {}, busy = () => {}, nothing = () => {} } = {}) {
    Object.assign(this, { canvas, centre, zoom, drawOver: draw, down, moved, failed, busy, nothing, source: null, width: 0, height: 0,
      bearing: 0, pitch: 58, terrain: null, ground: null,
      here: null });       // where this device is, once asked: { lat, lon, accuracy }, in metres
    this.ctx = canvas.getContext('2d');
    this.tiles = new Map();
    this.fingers = new Map();
    this.grab = null;        // what the page took the pointer for: { move(p), up(p) }
    this.lost = 0;
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.pointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.pointerMove(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (e) => this.pointerUp(e));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomBy(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.0025), this.at(e)); }, { passive: false });
    this.resize();
  }

  // source: { id, url(z, x, y), maxZoom, side, under, photo }, or null for the plain grid.
  // photo: a country's own pictures, blank or missing outside it (nothing() is called where the middle has none)
  // under: another, quicker source shown until this one's pictures are there
  setSource(source) {
    if (source?.id === this.source?.id) return;
    this.source = source;
    this.lost = 0;
    this.paint();
  }
  get waiting() { let n = 0; for (const t of this.tiles.values()) if (!t.done) n++; return n; }
  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const d = Math.min(3, globalThis.devicePixelRatio || 1);
    this.width = r.width; this.height = r.height;
    this.canvas.width = Math.round(r.width * d); this.canvas.height = Math.round(r.height * d);
    this.scale = d;
    this.draw();
  }
  at(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  // --- the view. Metres from the centre: x east, y north, z over the take-off.
  get world() { return toWorld(this.centre); }
  get lean() { return this.pitch * Math.min(1, Math.max(0, (this.zoom - FAR) / (NEAR - FAR))); }
  camera() {
    const { bearing: b, lean: p, height, mpp } = this, key = `${b} ${p} ${height} ${mpp}`;
    if (this.cam?.key === key) return this.cam;
    const f = height / 2 / Math.tan(LENS / 2), far = f * mpp, sb = Math.sin(b * RAD), cb = Math.cos(b * RAD), sp = Math.sin(p * RAD), cp = Math.cos(p * RAD);
    return (this.cam = { key, f, far, k: Math.cos(this.centre.lat * RAD) * ROUND, eye: { x: -sb * sp * far, y: -cb * sp * far, z: cp * far },
      right: { x: cb, y: -sb, z: 0 }, up: { x: sb * cp, y: cb * cp, z: sp }, ahead: { x: sb * sp, y: cb * sp, z: -cp } });
  }
  local(p, z = p.height ?? 0) {
    const c = this.world, w = toWorld(p), { k } = this.camera();
    let dx = w.x - c.x; if (dx > 0.5) dx -= 1; else if (dx < -0.5) dx += 1;
    return { x: dx * k, y: (c.y - w.y) * k, z };
  }
  // from the eye: to the right, up, and ahead (d; not over 0: behind it)
  seen(l) {
    const { eye, right, up, ahead } = this.camera(), x = l.x - eye.x, y = l.y - eye.y, z = l.z - eye.z;
    return { r: x * right.x + y * right.y, u: x * up.x + y * up.y + z * up.z, d: x * ahead.x + y * ahead.y + z * ahead.z };
  }
  onScreen({ r, u, d }) { const { f } = this.camera(); return { x: this.width / 2 + f * r / d, y: this.height / 2 - f * u / d, d }; }
  // metres to a pixel, where a place is
  mppAt(p) { return Math.max(0.001, this.seen(this.local(p)).d) / this.camera().f; }
  // the ground's shape, when it was looked up: { x, y, w, h, n, z: [] } on the world of side 1
  groundIn(x, y) {
    const t = this.terrain;
    if (!t) return 0;
    const n = t.n - 1, u = Math.min(1, Math.max(0, (x - t.x) / t.w)) * n, v = Math.min(1, Math.max(0, (y - t.y) / t.h)) * n;
    const i = Math.min(n - 1, Math.floor(u)), j = Math.min(n - 1, Math.floor(v)), a = j * t.n + i, fu = u - i, fv = v - j;
    return (t.z[a] * (1 - fu) + t.z[a + 1] * fu) * (1 - fv) + (t.z[a + t.n] * (1 - fu) + t.z[a + t.n + 1] * fu) * fv;
  }
  groundUnder(p) { if (!this.terrain) return 0; const w = toWorld(p); return this.groundIn(w.x, w.y); }
  // Where a pixel's line of sight meets the ground, or the level `height`. Near the horizon: not beyond four times the middle's distance.
  sight(q, height) {
    const { f, far, eye, right, up, ahead, k } = this.camera(), a = (q.x - this.width / 2) / f, b = (this.height / 2 - q.y) / f;
    const way = (n) => right[n] * a + up[n] * b + ahead[n], dx = way('x'), dy = way('y'), dz = way('z'), most = 4 * far, c = this.world;
    const at = (t) => ({ x: c.x + (eye.x + dx * t) / k, y: c.y - (eye.y + dy * t) / k });
    let t = (height ?? 0) === eye.z ? most : ((height ?? 0) - eye.z) / dz;
    if (height == null && this.terrain) {
      const under = (s) => { const w = at(s); return eye.z + dz * s < this.groundIn(w.x, w.y); };
      let lo = 0, hi = most;
      for (let i = 1; i <= 200; i++) { const s = most * i / 200; if (under(s)) { hi = s; break; } lo = s; }
      for (let i = 0; i < 24; i++) { const s = (lo + hi) / 2; if (under(s)) hi = s; else lo = s; }
      t = hi;
    }
    return at(t > 0 && t < most ? t : most);
  }
  // North up again, in a moment.
  turnNorth(ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450) {
    const from = this.bearing, to = from > 180 ? 360 : 0, start = performance.now(), run = (this.run = {});
    const step = (now) => {
      if (run !== this.run) return;
      const u = ms ? Math.min(1, Math.max(0, (now - start) / ms)) : 1;
      this.bearing = from + (to - from) * u * u * (3 - 2 * u);
      if (u < 1) requestAnimationFrame(step); else { this.run = null; this.bearing %= 360; }
      this.moved(); this.paint();
    };
    step(start);
  }
  turnTo(bearing, pitch) { this.run = null; this.bearing = ((bearing % 360) + 360) % 360; this.pitch = Math.min(PITCH[1], Math.max(PITCH[0], pitch)); this.moved(); this.paint(); }

  // a place's pixel, at its height, and a pixel's place (on the ground, or at a height)
  pixel(p) { const s = this.seen(this.local(p)); return s.d > 0.1 ? this.onScreen(s) : { x: -1e6, y: -1e6, d: s.d }; }
  placeAt(q, height) { return fromWorld(this.sight(q, height)); }
  get mpp() { return metresPerPixel(this.centre.lat, this.zoom); }

  go(centre, zoom = this.zoom) {
    this.centre = { lat: Math.min(85, Math.max(-85, centre.lat)), lon: centre.lon };
    this.zoom = this.limit(zoom);
    this.moved();
    this.paint();
  }
  // the zoom that shows so many metres across the map's shorter side
  zoomFor(lat, metres) { return Math.log2(metresPerPixel(lat, 0) * Math.min(this.width, this.height) / metres); }
  limit(zoom) { return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)); }
  zoomBy(by, around = { x: this.width / 2, y: this.height / 2 }) {
    const p = this.placeAt(around, 0);
    this.zoom = this.limit(this.zoom + by);
    this.keep(p, around);
  }
  // so that place p is at pixel q
  keep(p, q) {
    const c = this.world, w = toWorld(p), now = this.sight(q, 0);
    this.go(fromWorld({ x: c.x + w.x - now.x, y: Math.min(1, Math.max(0, c.y + w.y - now.y)) }));
  }
  fit(points, pad = 60) {
    if (!points.length) return;
    const w = points.map(toWorld), xs = w.map((p) => p.x), ys = w.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const room = Math.min((this.width - 2 * pad) / Math.max(1e-9, x1 - x0), (this.height - 2 * pad) / Math.max(1e-9, y1 - y0));
    this.go(fromWorld({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }), Math.min(19, Math.log2(Math.max(1, room) / TILE)));
    // as near as shows every point, from the ground to its top
    const all = points.flatMap((p) => [{ ...p, height: 0 }, { ...p, height: (p.height ?? 0) + (p.size ?? 0) / 2 }]);
    for (this.zoom = Math.min(20, this.zoom + 1.5); this.zoom > MIN_ZOOM; this.zoom -= 0.1)
      if (all.every((p) => { const q = this.pixel(p); return q.x > pad * 0.7 && q.y > pad && q.x < this.width - Math.max(pad * 0.7, 76) && q.y < this.height - pad * 0.7; })) break;
    this.go(this.centre);
  }

  pointerDown(e) {
    const move = e.shiftKey || e.button === 2;
    if (e.button && !move) return;
    this.canvas.setPointerCapture?.(e.pointerId);
    const q = this.at(e);
    this.fingers.set(e.pointerId, q);
    if (this.fingers.size === 1) {
      this.grab = move ? null : this.down(q, e) ?? null;
      this.start = { q, place: this.placeAt(q, 0), far: false, look: !move && this.zoom >= NEAR && { bearing: this.bearing, pitch: this.pitch } };
    } else if (this.fingers.size === 2) {
      this.grab?.cancel?.();
      this.grab = null;
      this.pinch = this.span();
      this.start = null;
    }
  }
  span() { const [a, b] = [...this.fingers.values()]; return { turn: Math.atan2(b.y - a.y, b.x - a.x) / RAD, d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), q: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }; }
  pointerMove(e) {
    if (!this.fingers.has(e.pointerId)) return;
    const q = this.at(e);
    this.fingers.set(e.pointerId, q);
    if (this.fingers.size === 2 && this.pinch) {
      const now = this.span(), p = this.placeAt(this.pinch.q, 0);
      this.zoom = this.limit(this.zoom + Math.log2(now.d / this.pinch.d));
      this.turnTo(this.bearing + this.pinch.turn - now.turn, this.pitch);
      this.keep(p, now.q);
      this.pinch = now;
      return;
    }
    if (!this.start) return;
    // a tap that trembles is a tap
    if (!this.start.far && Math.hypot(q.x - this.start.q.x, q.y - this.start.q.y) < (e.pointerType === 'touch' ? 9 : 4)) return;
    this.start.far = true;
    if (this.grab?.move) this.grab.move(q, e);
    else if (this.start.look) { const { look, q: from } = this.start; this.turnTo(look.bearing + (q.x - from.x) * 0.35, look.pitch - (q.y - from.y) * 0.25); }
    else this.keep(this.start.place, q);
  }
  pointerUp(e) {
    if (!this.fingers.delete(e.pointerId)) return;
    if (this.fingers.size) { this.pinch = null; this.start = null; return; }
    const grab = this.grab, start = this.start;
    this.grab = this.start = this.pinch = null;
    if (e.type === 'pointercancel') { grab?.cancel?.(); return; }
    if (start && !start.far) grab?.tap?.(start.q, e);
    else if (start) grab?.up?.(this.at(e), e);
  }

  paint() {
    if (this.asked) return;
    this.asked = true;
    requestAnimationFrame(() => { this.asked = false; this.draw(); });
  }
  tile(s, t, wanted) {
    const key = tileKey(s, t);
    wanted.add(key);
    let have = this.tiles.get(key);
    if (have) { this.tiles.delete(key); this.tiles.set(key, have); return have; }
    const img = new Image();
    have = { img, done: false, bad: false };
    this.tiles.set(key, have);
    const end = (bad) => {
      if (this.tiles.get(key) !== have || have.done) return;   // no longer wanted
      have.done = true; have.bad = bad || !!s.photo && blank(img);
      if (bad) { this.lost++; this.failed(this.lost); } else this.lost = 0;
      this.busy(this.waiting);
      this.paint();
    };
    img.onload = () => end(false);
    img.onerror = () => end(true);
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';   // WebGL may only draw pictures their server allows it to
    // the server sees which site asks, as map services want, not the page's address
    img.referrerPolicy = 'strict-origin-when-cross-origin';
    img.src = s.url(t.z, t.x, t.y);
    return have;
  }
  // Pictures have gaps, deep down first (the US ones answer 404 there), and sharp ones take long: the
  // finest one over a tile that there is, or may be, is asked for too. Its zoom, -1: none.
  coarser(s, t, wanted) {
    const from = s.under ?? s;
    for (let up = Math.max(s.under ? 0 : 1, t.z - from.maxZoom); up <= 8 && t.z >= up; up++)
      if (!this.tile(from, { z: t.z - up, x: t.x >> up, y: t.y >> up }, wanted).bad) return t.z - up;
    return -1;
  }
  draw() {
    if (!this.width) return;
    const c = this.ctx;
    c.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    // `ground` draws the map (courses/ground3d.js) on its canvas behind this one; without it, or without a map, the grid
    const lies = !!this.source && !!this.ground?.works;
    if (this.ground) this.ground.canvas.hidden = !lies;
    if (lies) {
      const wanted = new Set();
      c.clearRect(0, 0, this.width, this.height);
      this.ground.draw(this, wanted);
      this.drop(wanted);
    } else { c.fillStyle = '#041824'; c.fillRect(0, 0, this.width, this.height); this.drawGrid(c); }
    this.drawOver(c, this);
  }
  // A line through metres, cut where it goes behind the eye.
  trace(c, points) {
    const near = this.camera().far / 100;
    let last = null;
    for (const l of points) {
      const s = this.seen(l);
      if (last && (last.d > near || s.d > near)) {
        const cut = (a, b) => { const t = (near - a.d) / (b.d - a.d); return { r: a.r + (b.r - a.r) * t, u: a.u + (b.u - a.u) * t, d: near }; };
        const a = this.onScreen(last.d > near ? last : cut(last, s)), b = this.onScreen(s.d > near ? s : cut(s, last));
        if (last.d <= near || !this.pen) c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        this.pen = true;
      } else this.pen = false;
      last = s;
    }
    this.pen = false;
  }
  drawGrid(c) {
    const step = niceStep(this.mpp * 70), o = this.local(this.gridFrom ?? this.centre, 0), N = 40, w = this.world, { k } = this.camera();
    const m = (v, by) => ((v % by) + by) % by, x0 = m(o.x, step * 5) - step * N, y0 = m(o.y, step * 5) - step * N, all = step * 2 * N;
    const at = (x, y) => ({ x, y, z: this.terrain ? this.groundIn(w.x + x / k, w.y - y / k) : 0 }), parts = this.terrain ? 80 : 8;
    c.lineWidth = 1;
    for (let i = 0; i <= 2 * N; i++) {
      const off = Math.abs(i - N) / N;
      c.strokeStyle = `rgba(140, 158, 179, ${(i % 5 ? 0.13 : 0.3) * (1 - off * 0.85)})`;
      c.beginPath();
      this.trace(c, Array.from({ length: parts + 1 }, (_, j) => at(x0 + i * step, y0 + all * j / parts)));
      this.trace(c, Array.from({ length: parts + 1 }, (_, j) => at(x0 + all * j / parts, y0 + i * step)));
      c.stroke();
    }
  }
  // what is still on its way for a view that has moved on is called off; the oldest go beyond KEEP
  drop(wanted) {
    for (const [key, t] of this.tiles) if (!wanted.has(key) && (!t.done || this.tiles.size > KEEP)) { this.tiles.delete(key); this.ground?.forget(t); if (!t.done) t.img.src = ''; }
  }
}
// 1, 2 or 5 times a power of ten, at least v
export function niceStep(v) { const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
