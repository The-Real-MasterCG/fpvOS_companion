// A course of AR gates, as the goggles keep it (kestrel-gnd ar/course.hpp and
// ar/library.hpp): one gate a line, in the order flown, in degrees and metres
//     lat lon height heading [size [over]]
// height is over the take-off, heading the way through, size how wide the
// hoop is, over the height over the ground under it (goggles that knew it when
// the gate was dropped in flight). Comment lines go before them; these are used:
//     # name COURSE 3            the goggles'
//     # recorded 1796441912      the goggles'
//     # best 13.690              the goggles': its best lap, seconds
//     # marker ...               the goggles': a printed marker by the course
//     # class quad | wing        this page's
//     # takeoff lat lon          this page's: where heights count from
//     # shape                    this page's: the shape without its place, laid
//                                out about 0, 0; it asks to be put somewhere
// Goggles skip the ones they do not know.
//
// A course file can come from anyone: parseCourse() takes numbers and short
// plain text out of it and nothing else.
//
// No browser APIs: the page and the Node tests share this file.

export const MAX_GATES = 32;              // ar/course.hpp kMaxGates
export const MAX_TOP_M = 120;             // kMaxGateTopM
export const MIN_HEIGHT_M = 2;            // kMinGateHeightM
export const CLEAR_M = 0.5;               // kGateClearM
export const PASS_MARGIN_M = 1.5;         // ar/race.hpp kMarginM
export const LIST_RADIUS_M = 2000;        // hud/osd_ar.cpp: AR Courses lists those with their middle this near
const RACE = Object.freeze({ far: 5000, min: 1, max: 50, low: -500 });
// What the goggles refuse of a course sent to them (kestrel-gnd ar/library.cpp, put): a gate under 1 m or over
// 100 m across, more than 500 m under the take-off, 200 m or more over the ground, or over 20 km from gate 1.
const TAKEN = Object.freeze({ min: 1, max: 100, low: -500, over: 200, far: 20000 });
export const FILE_SIZE_M = 6;             // a line without a size
export const SIZE = Object.freeze({ min: 2, max: 30, step: 0.5 });   // what this page offers; the goggles take any
export const MAX_FILE = 65536;
const MAX_MARKERS = 16, MAX_LINE = 250;   // load_course reads lines of 255
export const NAME_MAX = 24;

// The lowest a gate's middle goes: the goggles draw a lower one this high.
export const lowest = (size) => Math.max(MIN_HEIGHT_M, size / 2 + CLEAR_M);
export const highest = (size) => MAX_TOP_M - size / 2;

// Presets. The wings' are the multiplayer design's (its section 4); a quad's gate
// is the goggles' own 6 m. apart: gate to gate, turn: radius, room: under a gate.
export const PRESETS = Object.freeze({
  quad: { cls: 'quad', name: 'Quad', size: 6, height: 10, apart: 15, turn: 6, room: 0.5 },
  'wing-small': { cls: 'wing', name: 'Wing, small or slow', size: 10, height: 20, apart: 50, turn: 30, room: 10 },
  wing: { cls: 'wing', name: 'Wing, standard', size: 15, height: 25, apart: 80, turn: 60, room: 10 },
  'wing-fast': { cls: 'wing', name: 'Wing, fast', size: 20, height: 30, apart: 110, turn: 90, room: 10 },
});
// The preset a file means: its class, and for a wing the one whose gate is nearest.
export function presetOf(cls, gates) {
  if (cls !== 'wing') return 'quad';
  const size = gates.length ? gates.reduce((s, g) => s + g.size, 0) / gates.length : 15;
  return ['wing-small', 'wing', 'wing-fast'].reduce((a, b) => (Math.abs(PRESETS[b].size - size) < Math.abs(PRESETS[a].size - size) ? b : a));
}

export const emptyCourse = () => ({ name: '', preset: 'quad', takeoff: null, gates: [], markers: [], best: 0, recorded: 0, bestOf: '' });

// ---------------------------------------------------------------- numbers --

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const turn360 = (deg) => ((deg % 360) + 360) % 360;

// As C's printf("%.<d>f"), ties to even (toFixed takes them away from zero), so that the goggles
// write a gate back in the same characters; and never "-0.0".
export function fixed(v, d) {
  let s = Math.abs(v).toFixed(d);
  const exact = Math.abs(v).toFixed(100);       // a double's own digits
  const rest = exact.slice(exact.indexOf('.') + 1 + d);
  if (/^50*$/.test(rest) && Number(s.at(-1)) % 2) s = d ? exact.slice(0, exact.indexOf('.') + 1 + d) : exact.slice(0, exact.indexOf('.'));
  return v < 0 && Number(s) !== 0 ? `-${s}` : s;
}
const headingText = (deg) => { const s = fixed(turn360(deg), 1); return s === '360.0' ? '0.0' : s; };

// A gate's line. Without over, five numbers, as the goggles write it.
const gateLine = (g) => `${fixed(g.lat, 8)} ${fixed(g.lon, 8)} ${fixed(g.height, 1)} ${headingText(g.heading)} ${fixed(g.size, 1)}`;

// What makes two courses the same one, for comparing times and for racing together: the
// gates as they are flown, and nothing else (no name, take-off, times or markers). The
// identity is the SHA-256 of this text.
export const identityText = (gates) => `fpvos-course 1\n${gates.map((g) => `${gateLine(g)} ${fixed(g.over || 0, 2)}\n`).join('')}`;
export async function identity(gates) {
  const sum = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(identityText(gates)));
  return [...new Uint8Array(sum)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ----------------------------------------------------------------- places --

const RAD = Math.PI / 180, EARTH = 6371000;
export const placeOk = (p) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
// Metres east and north of `from`, and back. Good to centimetres over a course.
export function offset(from, p) {
  let dl = p.lon - from.lon;
  if (dl > 180) dl -= 360; else if (dl < -180) dl += 360;
  return { x: dl * RAD * EARTH * Math.cos(from.lat * RAD), y: (p.lat - from.lat) * RAD * EARTH };
}
export function place(from, { x, y }) {
  const lon = from.lon + x / (RAD * EARTH * Math.cos(from.lat * RAD));
  return { lat: clamp(from.lat + y / (RAD * EARTH), -90, 90), lon: ((lon + 540) % 360) - 180 };
}
export const distance = (a, b) => { const o = offset(a, b); return Math.hypot(o.x, o.y); };
// The same as the goggles work it out (kestrel-gnd ar/library.cpp distance_m), for what they refuse by it.
const apart = (a, b) => {
  const dp = (b.lat - a.lat) * RAD, dl = (b.lon - a.lon) * RAD;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dl / 2) ** 2;
  return 2 * EARTH * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};
export const bearing = (a, b) => { const o = offset(a, b); return turn360(Math.atan2(o.x, o.y) / RAD); };
export function middle(points) {
  if (!points.length) return null;
  const at = points[0], sum = points.map((p) => offset(at, p)).reduce((s, o) => ({ x: s.x + o.x, y: s.y + o.y }), { x: 0, y: 0 });
  return place(at, { x: sum.x / points.length, y: sum.y / points.length });
}
// "40.6892, -74.0445" as typed or copied from a map; null: not a place.
export function parsePlace(text) {
  const m = /^\s*([+-]?\d{1,2}(?:\.\d{1,12})?)\s*°?\s*[,;\s]\s*([+-]?\d{1,3}(?:\.\d{1,12})?)\s*°?\s*$/.exec(String(text).slice(0, 80));
  const p = m && { lat: Number(m[1]), lon: Number(m[2]) };
  return placeOk(p) ? p : null;
}

// ------------------------------------------------------------------- file --

// Plain characters only, one line, short: it goes on the goggles' screen and into a comment line.
export const cleanName = (s) => String(s ?? '').normalize('NFKD').replace(/\s+/g, ' ').replace(/[^\x20-\x7e]/g, '').replace(/ +/g, ' ').trim().slice(0, NAME_MAX).trim();
const NUMBER = /^[+-]?(?:\d{1,12}(?:\.\d{0,20})?|\.\d{1,20})(?:[eE][+-]?\d{1,2})?$/;

// { course, shape, notes: [what was left out or put right] }. Throws, in plain words, on what is no course.
export function parseCourse(text) {
  if (typeof text !== 'string' || text.length > MAX_FILE) throw new Error('This file is too large to be a course.');
  if (text.includes('\0')) throw new Error('This is not a course file.');
  const c = emptyCourse(), notes = [];
  let shape = false, cls = '', skipped = 0, over = 0;
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line[0] === '#') {
      const [key, ...rest] = line.slice(1).trim().split(/\s+/);
      const nums = rest.map((s) => (NUMBER.test(s) ? Number(s) : NaN));
      if (key === 'name') c.name = cleanName(rest.join(' '));
      else if (key === 'class' && (rest[0] === 'quad' || rest[0] === 'wing')) cls = rest[0];
      else if (key === 'shape' && !rest.length) shape = true;
      else if (key === 'recorded' && nums[0] > 0 && nums[0] < 1e11) c.recorded = Math.round(nums[0]);
      else if (key === 'best' && nums[0] >= 2 && nums[0] < 36000) c.best = nums[0];
      else if (key === 'takeoff' && nums.length === 2) { const p = { lat: nums[0], lon: nums[1] }; if (placeOk(p)) c.takeoff = p; }
      else if (key === 'marker' && nums.length === 9 && nums.every(Number.isFinite) && Number.isInteger(nums[0]) && nums[1] > 0.02 && nums[1] < 10
        && placeOk({ lat: nums[2], lon: nums[3] }) && c.markers.length < MAX_MARKERS) c.markers.push(`# marker ${rest.join(' ')}`.slice(0, MAX_LINE));
      continue;
    }
    const part = line.split('#')[0].trim().split(/\s+/);
    const n = part.map((s) => (NUMBER.test(s) ? Number(s) : NaN));
    const g = { lat: n[0], lon: n[1], height: n[2], heading: n[3], size: n.length > 4 ? n[4] : FILE_SIZE_M, over: n[5] ?? 0, auto: false };
    if (n.length < 4 || n.slice(0, 6).some((v) => !Number.isFinite(v)) || !placeOk(g) || Math.abs(g.heading) > 720 || Math.abs(g.height) > 10000 || g.size > 200) { skipped++; continue; }
    if (c.gates.length >= MAX_GATES) { over++; continue; }
    if (!(g.size > 0)) g.size = FILE_SIZE_M;
    if (!(g.over > 0 && g.over < 200)) g.over = 0;
    g.heading = turn360(g.heading);
    c.gates.push(g);
  }
  if (!c.gates.length) throw new Error('There are no gates in this file.');
  if (skipped) notes.push(`${skipped} line${skipped > 1 ? 's' : ''} that ${skipped > 1 ? 'are not gates were' : 'is not a gate was'} left out.`);
  if (over) notes.push(`A course holds ${MAX_GATES} gates: the last ${over} in the file ${over > 1 ? 'were' : 'was'} left out.`);
  c.preset = presetOf(cls, c.gates);
  if (c.best) c.bestOf = identityText(c.gates);
  return { course: c, shape, notes };
}

// The best lap is the course's only while its gates are the ones it was flown on.
export const bestLap = (c) => (c.best && c.bestOf === identityText(c.gates) ? c.best : 0);

export function formatCourse(c, { now = Date.now() } = {}) {
  if (!c.gates.length) throw new Error('Put a gate on the map first.');
  if (c.gates.length > MAX_GATES) throw new Error(`A course holds ${MAX_GATES} gates at most.`);
  if (!c.gates.every((g) => placeOk(g) && [g.height, g.heading, g.size].every(Number.isFinite) && g.size > 0)) throw new Error('A gate has no place, height or size.');
  const best = bestLap(c);
  return [
    `# name ${cleanName(c.name) || 'COURSE'}`,
    `# recorded ${c.recorded || Math.floor(now / 1000)}`,
    ...(best ? [`# best ${fixed(best, 3)}`] : []),
    `# class ${PRESETS[c.preset].cls}`,
    ...(c.takeoff ? [`# takeoff ${fixed(c.takeoff.lat, 8)} ${fixed(c.takeoff.lon, 8)}`] : []),
    ...c.markers,
    '# lat lon height heading size, and over the ground (degrees, metres)',
    ...c.gates.map((g) => gateLine(g) + (g.over > 0 ? ` ${fixed(g.over, 2)}` : '')),
  ].join('\n') + '\n';
}

// The same course file without where it is: laid out about 0, 0 with gate 1 flown
// north, no take-off date, best lap or markers. The sizes, heights and distances stay.
export function formatShape(c) {
  if (!c.gates.length) throw new Error('Put a gate on the map first.');
  const at = middle(c.gates), zero = { lat: 0, lon: 0 };
  const moved = transform({ ...c, gates: c.gates.map((g) => ({ ...g, over: 0 })), markers: [], best: 0, bestOf: '', recorded: 0 }, { from: at, to: zero, turn: -c.gates[0].heading });
  const text = formatCourse(moved, { now: 1000 });
  return text.replace(/^# recorded .*$/m, '# shape');
}

export const fileName = (name, kind = 'course') => `${cleanName(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'course'}${kind === 'shape' ? '-shape' : ''}.txt`;

// The whole course moved from one place to another, turned (degrees, clockwise) about it and
// scaled on the ground (gates and heights stay as they are). Printed markers are real things: they stay.
export function transform(c, { from, to = from, turn = 0, scale = 1 }) {
  const s = Math.sin(turn * RAD), k = Math.cos(turn * RAD);
  const go = (p) => { const o = offset(from, p); return place(to, { x: (o.x * k + o.y * s) * scale, y: (o.y * k - o.x * s) * scale }); };
  return { ...c, takeoff: c.takeoff && go(c.takeoff), gates: c.gates.map((g) => ({ ...g, ...go(g), heading: turn360(g.heading + turn) })),
    // (what a mod's map has beside gates: items.js)
    ...(c.things ? { things: c.things.map((t) => (t.points ? { ...t, points: t.points.map((p) => ({ ...p, ...go(p) })) } : { ...t, ...go(t), ...(t.heading === undefined ? {} : { heading: turn360(t.heading + turn) }) })) } : {}) };
}

// ------------------------------------------------------------------- line --

// The heading that faces a gate along the course: from the gate before to the one after,
// round the lap; with two gates, from one to the other.
export function alongHeading(gates, i) {
  const n = gates.length;
  if (n < 2) return gates[i]?.heading ?? 0;
  if (n === 2) return bearing(gates[i], gates[1 - i]);
  // halfway between the way in and the way out
  const a = bearing(gates[(i + n - 1) % n], gates[i]) * RAD, b = bearing(gates[i], gates[(i + 1) % n]) * RAD;
  const x = Math.sin(a) + Math.sin(b), y = Math.cos(a) + Math.cos(b);
  return Math.hypot(x, y) < 1e-6 ? a / RAD : turn360(Math.atan2(x, y) / RAD);
}
export const settle = (gates) => gates.map((g, i) => (g.auto ? { ...g, heading: Math.round(alongHeading(gates, i)) % 360 } : g));

// The racing line: a smooth curve through the gates, straight through each along its heading, and
// back to the first. An idea of the way round, not what anybody will fly.
// { points: [{ x, y, z, s, leg }] (metres from gate 1, s along it), legs: [{ length, straight, radius, at }], length }
const STEPS = 40;
export function racingLine(gates) {
  const n = gates.length;
  if (n < 2) return { points: gates.map((g) => ({ x: 0, y: 0, z: g.height, s: 0, leg: 0 })), legs: [], length: 0 };
  const at = gates.map((g) => ({ ...offset(gates[0], g), z: g.height, h: g.heading * RAD }));
  const points = [], legs = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = at[i], b = at[(i + 1) % n];
    const flat = Math.hypot(b.x - a.x, b.y - a.y), straight = Math.hypot(flat, b.z - a.z);
    const ta = { x: Math.sin(a.h) * flat, y: Math.cos(a.h) * flat }, tb = { x: Math.sin(b.h) * flat, y: Math.cos(b.h) * flat };
    const leg = { length: 0, straight, radius: Infinity, at: null };
    let last = null;
    for (let j = 0; j <= STEPS; j++) {
      const t = j / STEPS, t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      const p = { x: h00 * a.x + h10 * ta.x + h01 * b.x + h11 * tb.x, y: h00 * a.y + h10 * ta.y + h01 * b.y + h11 * tb.y, z: h00 * a.z + h01 * b.z, leg: i };
      const d00 = 6 * t2 - 6 * t, d10 = 3 * t2 - 4 * t + 1, d11 = 3 * t2 - 2 * t;
      const dx = d00 * (a.x - b.x) + d10 * ta.x + d11 * tb.x, dy = d00 * (a.y - b.y) + d10 * ta.y + d11 * tb.y;
      const e00 = 12 * t - 6, e10 = 6 * t - 4, e11 = 6 * t - 2;
      const ex = e00 * (a.x - b.x) + e10 * ta.x + e11 * tb.x, ey = e00 * (a.y - b.y) + e10 * ta.y + e11 * tb.y;
      const v = Math.hypot(dx, dy), bend = Math.abs(dx * ey - dy * ex);
      const r = bend < 1e-9 ? Infinity : v ** 3 / bend;
      if (r < leg.radius) { leg.radius = r; leg.at = { x: p.x, y: p.y }; }
      if (last) { const d = Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z); leg.length += d; s += d; }
      p.s = s;
      last = p;
      if (j < STEPS || i === n - 1) points.push(p);
    }
    legs.push(leg);
  }
  return { points, legs, length: s };
}

// ----------------------------------------------------------------- checks --

// What the goggles would do otherwise than drawn, or a pilot would trip over: [{ kind, gate, text }],
// kind 'stop' (the goggles cannot take it so), 'warn' or 'note'. ground: the height of the
// ground under each gate over the take-off's, where it was asked for (else null).
export function check(c, line = racingLine(c.gates), ground = null) {
  const out = [], p = PRESETS[c.preset], gates = c.gates;
  const say = (kind, gate, text) => out.push({ kind, gate, text });
  if (!gates.length) return out;
  if (!c.takeoff) say('warn', -1, 'Set the take-off point: every height counts from it.');
  gates.forEach((g, i) => {
    const n = i + 1;
    if (g.height + g.size / 2 > MAX_TOP_M + 0.05) say('stop', i, `Gate ${n} reaches ${Math.round(g.height + g.size / 2)} m. The limit is ${MAX_TOP_M} m over take-off, its top edge included.`);
    else if (g.height < lowest(g.size) - 0.05) say('warn', i, `Gate ${n} is too low for its size: the goggles will draw it at ${lowest(g.size)} m.`);
    else if (p.cls === 'wing' && g.height - g.size / 2 < p.room - 0.05) say('warn', i, `Gate ${n} has ${Math.max(0, g.height - g.size / 2).toFixed(0)} m under it. For a wing leave ${p.room} m or more.`);
    // what the goggles refuse, by the numbers as they are written to them (a size and a height to 0.1 m, over the ground to 0.01 m)
    const size = Number(fixed(g.size, 1));
    if (size < TAKEN.min || size > TAKEN.max) say('stop', i, `Gate ${n} is ${g.size} m across. The goggles take a gate of ${TAKEN.min} to ${TAKEN.max} m.`);
    if (Number(fixed(g.height, 1)) < TAKEN.low) say('stop', i, `Gate ${n} is more than ${-TAKEN.low} m under the take-off. The goggles do not take it.`);
    if (g.over > 0 && Number(fixed(g.over, 2)) >= TAKEN.over) say('stop', i, `Gate ${n} would stand ${TAKEN.over} m or more over the ground under it. The goggles take less: lower it.`);
    if (g.size < SIZE.min) say('warn', i, `Gate ${n} is ${g.size} m across: the position is a metre or more off, so it would be missed by chance.`);
    const under = ground?.[i];
    if (under != null && g.height - g.size / 2 - under < 2) {
      const left = g.height - g.size / 2 - under;
      say('warn', i, left < 0 ? `Gate ${n} would be partly in the ground: it rises about ${Math.round(under)} m over the take-off there.` : `Gate ${n} has only about ${left.toFixed(0)} m under it: the ground there is ${Math.abs(Math.round(under))} m ${under >= 0 ? 'higher' : 'lower'} than the take-off.`);
    }
  });
  if (gates.length > 1) line.legs.forEach((leg, i) => {
    if (gates.length === 2 && i === 1) return;
    const a = i + 1, b = (i + 1) % gates.length + 1;
    if (leg.straight < p.apart) say('warn', i, `Gates ${a} and ${b} are ${Math.round(leg.straight)} m apart. For ${p.cls === 'wing' ? 'this wing' : 'a quad'}, ${p.apart} m or more is easier to line up.`);
    if (leg.radius < p.turn) say('warn', i, `The turn from gate ${a} to ${b} is tight: about ${Math.max(1, Math.round(leg.radius))} m, where ${p.turn} m suits ${p.cls === 'wing' ? 'this wing' : 'a quad'}.`);
  });
  if (c.takeoff) {
    const far = distance(c.takeoff, middle(gates));
    if (far > LIST_RADIUS_M) say('warn', -1, `The course is ${(far / 1000).toFixed(1)} km from the take-off. The goggles list courses within ${LIST_RADIUS_M / 1000} km.`);
  }
  // gates far apart: the goggles refuse the course (a centimetre is left for the last digit of the sum)
  const written = (g) => ({ lat: Number(fixed(g.lat, 8)), lon: Number(fixed(g.lon, 8)) });
  gates.forEach((g, i) => {
    const far = apart(written(gates[0]), written(g));
    if (far > TAKEN.far + 0.01) say('stop', i, `Gate ${i + 1} is ${(far / 1000).toFixed(1)} km from gate 1. The goggles take a course with its gates within ${TAKEN.far / 1000} km of the first.`);
  });
  // what a race between goggles refuses (kestrel-gnd ar/mp_wire)
  gates.forEach((g, i) => {
    const far = distance(gates[0], g);
    if (far > RACE.far) say('warn', i, `Gate ${i + 1} is ${(far / 1000).toFixed(1)} km from gate 1. A race with others takes ${RACE.far / 1000} km at most.`);
    if (g.size < RACE.min || g.size > RACE.max) say('warn', i, `Gate ${i + 1} is ${g.size} m across. A race with others takes ${RACE.min} to ${RACE.max} m.`);
    if (g.height < RACE.low) say('warn', i, `Gate ${i + 1} is more than ${-RACE.low} m under the take-off. A race with others does not take it.`);
  });
  if (gates.some((g) => Math.abs(g.lon - gates[0].lon) > 180)) say('warn', -1, 'This course crosses the 180 degree line of longitude, where a race with others does not work.');
  if (gates.length === 1) say('note', -1, 'With one gate, every pass through it is a lap.');
  return out;
}

export const farthest = (c) => (c.takeoff && c.gates.length ? Math.max(...c.gates.map((g) => distance(c.takeoff, g))) : null);

// ------------------------------------------------------------------- undo --

// Whole courses, newest last. Changes of the same kind in quick succession (a drag, a slider, a
// held arrow key) are one step.
export class History {
  constructor(course, { now = () => Date.now(), most = 200, together = 800 } = {}) { this.list = [course]; this.at = 0; this.now = now; this.most = most; this.together = together; this.last = { key: '', t: 0 }; }
  get course() { return this.list[this.at]; }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.list.length - 1; }
  set(course, key = '') {
    const t = this.now(), same = key && key === this.last.key && t - this.last.t < this.together && this.at > 0;
    this.last = { key, t };
    this.list.length = this.at + 1;
    if (same) { this.list[this.at] = course; return; }
    this.list.push(course);
    if (this.list.length > this.most) this.list.shift();
    this.at = this.list.length - 1;
  }
  step(by) { this.at = clamp(this.at + by, 0, this.list.length - 1); this.last = { key: '', t: 0 }; return this.course; }
}
