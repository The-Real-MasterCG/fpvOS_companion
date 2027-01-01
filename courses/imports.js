// Courses drawn elsewhere, as this page's: TrackDraw's project file (Export >
// Project File). Written from its published format (track-sdk, Apache-2.0:
// packages/schema/src/shape-types.ts) and what its editor draws from it; no code of theirs.
//
// A design is in metres on a field: x to the right, y down the page, rotation in degrees
// clockwise. The order flown is the drawn race line's, not the list's. mapReference puts
// the field's centre on the world, its top edge turned rotationDeg clockwise from north;
// without one the design is a shape and asks for a place.
//
// Real gates are 1.5 to 2 m; the goggles know the place to a metre or so. So the gates become a
// quad's preset, and the whole design is grown by as much.
//
// The file can come from anyone: numbers and a title are taken from it, nothing else.
import { MAX_GATES, PRESETS, clamp, cleanName, emptyCourse, highest, lowest, place, transform, turn360 } from './course.js';

const RAD = Math.PI / 180, MOST_SHAPES = 3000, MOST_POINTS = 20000, FAR = 5000;
const MOST_PASSES = 1000;   // of a line through gates: a course keeps 32, and a file from anyone could ask for millions
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const REACH_M = 0.75;   // the line is drawn by hand: this far beside an opening still flies it

// null: not a file from elsewhere (parseCourse's then). Throws, in plain words, on one that cannot be used.
export function readTrack(text, name = '') {
  if (/\.trk$/i.test(name)) throw new Error('VelociDrone tracks cannot be opened here: their format is not published.');
  if (!/^\s*\{/.test(text)) return null;
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('This file is damaged, or is not a course.'); }
  if (d && typeof d.design === 'object' && d.design) d = d.design;
  const shapes = Array.isArray(d?.shapes) ? d.shapes
    : Array.isArray(d?.shapeOrder) && d.shapeById && typeof d.shapeById === 'object' ? d.shapeOrder.filter((id) => typeof id === 'string' && Object.hasOwn(d.shapeById, id)).map((id) => d.shapeById[id]) : null;
  if (!shapes || !d.field) throw new Error('This is not a TrackDraw project file. In TrackDraw choose Export, then Project File.');
  if (shapes.length > MOST_SHAPES) throw new Error('This design has too many parts.');
  return fromTrackDraw(d, shapes.filter((s) => s && typeof s === 'object'));
}

// The openings of a shape that stand upright: { x, y, turn, width, z: [each one's middle] }
function opening(s) {
  const x = num(s.x, -FAR, FAR), y = num(s.y, -FAR, FAR), width = num(s.width, 0.3, 100), height = num(s.height, 0.3, 100);
  if (x == null || y == null || width == null || height == null) return null;
  const floor = num(s.elevation, 0, 100) ?? 0, turn = num(s.rotation, -3600, 3600) ?? 0;
  const count = clamp(Math.round(num(s.kind === 'ladder' ? s.rungs : s.levels, 1, 20) ?? 1), 1, 20);
  // a ladder's height is of all its openings, a tower's of each
  const each = s.kind === 'ladder' ? height / count : height;
  return { x, y, turn, width, z: Array.from({ length: s.kind === 'gate' ? 1 : count }, (_, i) => floor + each * (i + 0.5)) };
}

function fromTrackDraw(d, shapes) {
  const notes = [], width = num(d.field.width, 1, FAR), height = num(d.field.height, 1, FAR);
  if (width == null || height == null) throw new Error('This design does not say how large its field is.');
  const gates = shapes.filter((s) => ['gate', 'ladder', 'tower'].includes(s.kind)).map(opening).filter(Boolean);
  const dives = shapes.filter((s) => s.kind === 'divegate').length, flags = shapes.filter((s) => s.kind === 'flag').length;
  if (!gates.length) throw new Error('There are no upright gates in this design.');
  const lines = shapes.filter((s) => s.kind === 'polyline' && Array.isArray(s.points)).map((s) => ({ closed: s.closed === true,
    points: s.points.slice(0, MOST_POINTS).map((p) => ({ x: num(p?.x, -FAR, FAR), y: num(p?.y, -FAR, FAR), z: num(p?.z, -10, 200) })).filter((p) => p.x != null && p.y != null) }));
  const line = lines.sort((a, b) => b.points.length - a.points.length)[0];
  let flown = line ? alongLine(gates, line) : [];
  if (!flown.length) {
    flown = gates.map((g) => ({ x: g.x, y: g.y, z: g.z[0], heading: null }));
    notes.push('It has no race line through its gates: check their order.');
  }
  if (flown.length > MAX_GATES) { notes.push(`A course holds ${MAX_GATES} gates: the last ${flown.length - MAX_GATES} were left out.`); flown.length = MAX_GATES; }
  if (dives) notes.push(`${dives} dive gate${dives > 1 ? 's were' : ' was'} left out: gates on the goggles stand upright.`);
  if (flags) notes.push(`${flags} flag${flags > 1 ? 's were' : ' was'} left out.`);

  const size = PRESETS.quad.size, widths = gates.map((g) => g.width).sort((a, b) => a - b), grow = clamp(size / widths[widths.length >> 1], 1, 6);
  const m = d.mapReference, real = m && typeof m === 'object' && num(m.centerLat, -85, 85) != null && num(m.centerLng, -180, 180) != null;
  const at = real ? { lat: m.centerLat, lon: m.centerLng } : { lat: 0, lon: 0 };
  const c = { ...emptyCourse(), name: cleanName(typeof d.title === 'string' ? d.title.slice(0, 200) : ''), gates: flown.map((g) => ({
    ...place(at, { x: (g.x - width / 2) * grow, y: (height / 2 - g.y) * grow }),
    height: Math.round(clamp(g.z * grow, lowest(size), highest(size)) * 10) / 10, heading: g.heading ?? 0, size, over: 0, auto: g.heading == null })) };
  const course = real ? transform(c, { from: at, turn: num(m.rotationDeg, -3600, 3600) ?? 0 }) : c;
  if (grow > 1.05) notes.push(`Gates were made ${size} m, since the position is a metre or more off, and the whole design ${grow.toFixed(1)} times larger to match.`);
  return { course, shape: !real, notes };
}

// Each time the line goes through an opening, in order: its place, its height and the way through.
function alongLine(gates, { points, closed }) {
  const out = [], pts = closed && points.length > 2 ? [...points, points[0]] : points;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], through = [];
    for (const g of gates) {
      const k = Math.cos(g.turn * RAD), s = Math.sin(g.turn * RAD);
      const ahead = (p) => -(p.x - g.x) * s + (p.y - g.y) * k, aside = (p) => (p.x - g.x) * k + (p.y - g.y) * s;
      const da = ahead(a), db = ahead(b);
      if ((da < 0) === (db < 0)) continue;
      const f = da / (da - db);
      if (Math.abs(aside(a) + (aside(b) - aside(a)) * f) > g.width / 2 + REACH_M) continue;
      const z = a.z != null && b.z != null ? a.z + (b.z - a.z) * f : null;
      const at = z == null ? g.z[0] : g.z.reduce((n, v) => (Math.abs(v - z) < Math.abs(n - z) ? v : n));
      const way = db > da ? 1 : -1;   // toward its -s, k side (y down the page), or against it
      through.push({ f, x: g.x, y: g.y, z: at, heading: turn360(Math.atan2(-s * way, -k * way) / RAD) });
    }
    out.push(...through.sort((p, q) => p.f - q.f));
    if (out.length > MOST_PASSES) throw new Error('This design\'s race line goes through too many gates.');
  }
  // a line that ends in the gate it began with: that is the lap, not one gate more
  const [first, last] = [out[0], out.at(-1)];
  if (out.length > 2 && first.x === last.x && first.y === last.y && first.z === last.z) out.pop();
  return out;
}
