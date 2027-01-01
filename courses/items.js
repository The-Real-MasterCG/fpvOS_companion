// Maps for mods: what a mod lets the pilot place, as its mod.json declares it, and the map file made of it.
//
//     "content": [{ "id": "arenas", "name": "ARENAS", "kind": "map", "most": 20,
//       "fields": [{ "id": "waves", "name": "WAVES", "kind": "number", "from": 1, "to": 10, "default": 3 }],
//       "items": [
//         { "id": "turret", "name": "TURRET", "shape": "point", "most": 30, "height": [3, 40], "turns": true, "fields": [...] },
//         { "id": "ring",   "name": "RING",   "shape": "gate",  "most": 12, "size": [4, 10] },
//         { "id": "patrol", "name": "PATROL", "shape": "path",  "most": 8 },
//         { "id": "safe",   "name": "SAFE ZONE", "shape": "zone", "most": 4, "size": [5, 60] }] }]
//
// The map file is JSON. All in it is in metres from the take-off (x east, y north, z up) and compass degrees; the
// take-off's own place is one entry, "start", which a map shared without its place does not have:
//     { "format": 1, "mod", "content", "name", "start": { "lat", "lon" }, "values": {...}, "things": [
//       { "item": "turret", "x", "y", "z", "facing", "values" }, { "item": "ring", "x", "y", "z", "facing", "size" },
//       { "item": "patrol", "points": [[x, y, z], ...] }, { "item": "safe", "x", "y", "radius", "bottom", "top" }] }
//
// Both can come from anyone: every field is checked, text is cut to a length, and what is not known is left out.
// On the page, gates stay in a course's own list, in the order they are flown (course.js); the rest are its things.
//
// No browser APIs: the page and the Node tests share this file.
import { MAX_GATES, MAX_TOP_M, clamp, cleanName, distance, emptyCourse, highest, lowest, offset, place, placeOk, turn360 } from './course.js';

export const MAX_THINGS = 200, MAX_POINTS = 32, MAX_MAP = 262144;
export const LOW_M = 3;            // nothing to fly at goes lower
export const CLEAR_M = 10;         // nearer the take-off than this is said
const FAR_M = 2000, MOST_MAPS = 8, MOST_ITEMS = 12, MOST_FIELDS = 12;
const SHAPES = ['point', 'gate', 'path', 'zone'];
const ID = /^[a-z][a-z0-9_]{1,15}$/, MOD = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/;
// (what the mod's code reads beside them)
const TAKEN = new Set(['name', 'pos', 'facing', 'size', 'points', 'top', 'bottom', 'radius']);

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const words = (v, most) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most) : '');
const number = (v, lo, hi, or) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : or);
const whole = (v, lo, hi, or) => Math.round(number(v, lo, hi, or));
const range = (v, lo, hi, or) => { const r = Array.isArray(v) && v.length === 2 ? [number(v[0], lo, hi, or[0]), number(v[1], lo, hi, or[1])] : or; return r[0] <= r[1] ? r : or; };
const cm = (v) => Math.round(v * 100) / 100 + 0;

// ------------------------------------------------------------ declaration --

const nameOf = (v, taken) => { if (!isObject(v) || typeof v.id !== 'string' || !ID.test(v.id) || TAKEN.has(v.id) || taken.has(v.id)) return false; taken.add(v.id); return true; };
// { id, name, kind, and of a number from, to, step; of a choice choices; of a text most; def }
function fieldsOf(list, taken) {
  const out = [];
  for (const f of Array.isArray(list) ? list.slice(0, MOST_FIELDS * 2) : []) {
    if (out.length >= MOST_FIELDS || !nameOf(f, taken)) continue;
    const one = { id: f.id, name: words(f.name, 24) || f.id.toUpperCase(), kind: f.kind };
    if (f.kind === 'number') {
      const [from, to] = range([f.from, f.to], -1e6, 1e6, [0, 100]), step = number(f.step, 0.01, 1e6, 1);
      out.push({ ...one, from, to, step, def: number(f.default, from, to, from) });
    } else if (f.kind === 'choice') {
      const choices = (Array.isArray(f.choices) ? f.choices.slice(0, 16) : []).map((c) => words(c, 24)).filter(Boolean);
      if (choices.length > 1) out.push({ ...one, choices, def: whole(f.default, 0, choices.length - 1, 0) });
    } else if (f.kind === 'switch') out.push({ ...one, def: f.default === true });
    else if (f.kind === 'text') { const most = whole(f.most, 1, 80, 40); out.push({ ...one, most, def: words(f.default, most) }); }
    // (a picture or a sound is not for this editor yet: left out)
  }
  return out;
}
// The maps a mod declares, from the "content" of its mod.json: [{ id, name, most, fields, items: [{ id, name, shape,
// least, most, low, high, turns, small, large, fields }] }]. What is not right is left out, and so is a map with nothing to place.
export function readMaps(content) {
  const maps = [], ids = new Set();
  for (const m of Array.isArray(content) ? content.slice(0, 32) : []) {
    if (maps.length >= MOST_MAPS || !isObject(m) || m.kind !== 'map' || !nameOf(m, ids)) continue;
    const taken = new Set(), fields = fieldsOf(m.fields, taken), items = [];
    for (const i of Array.isArray(m.items) ? m.items.slice(0, MOST_ITEMS * 2) : []) {
      if (items.length >= MOST_ITEMS || !isObject(i) || !SHAPES.includes(i.shape) || !nameOf(i, taken)) continue;
      const [low, high] = range(i.height, LOW_M, MAX_TOP_M, [LOW_M, 60]), gate = i.shape === 'gate';
      const [small, large] = range(i.size, gate ? 2 : 1, gate ? 30 : 500, gate ? [2, 30] : [3, 100]), most = whole(i.most, 1, gate ? MAX_GATES : MAX_THINGS, gate ? MAX_GATES : 50);
      items.push({ id: i.id, name: words(i.name, 20) || i.id.toUpperCase(), shape: i.shape, least: whole(i.least, 0, most, 0), most, low, high, turns: i.turns === true, small, large, fields: fieldsOf(i.fields, new Set()) });
    }
    if (items.length) maps.push({ id: m.id, name: words(m.name, 24) || m.id.toUpperCase(), most: whole(m.most, 1, 200, 20), fields, items });
  }
  return maps;
}

// The values of a list of fields: those given that are right, and for the others what the mod says.
export function valuesOf(fields, given = {}) {
  const out = {}, g = isObject(given) ? given : {};
  for (const f of fields) {
    const v = Object.hasOwn(g, f.id) ? g[f.id] : undefined;
    out[f.id] = f.kind === 'number' ? number(v, f.from, f.to, f.def)
      : f.kind === 'choice' ? (Number.isInteger(v) && v >= 0 && v < f.choices.length ? v : f.def)
        : f.kind === 'switch' ? (typeof v === 'boolean' ? v : f.def) : typeof v === 'string' ? words(v, f.most) : f.def;
  }
  return out;
}

// ---------------------------------------------------------------- the map --

export const emptyMap = (decl) => ({ ...emptyCourse(), things: [], values: valuesOf(decl.fields) });
export const itemOf = (decl, x) => decl.items.find((i) => i.id === x.item);
export const countOf = (doc, id) => [...doc.gates, ...(doc.things ?? [])].filter((x) => x.item === id).length;
// Where each thing stands: a path's first point.
export const spotOf = (t) => t.points?.[0] ?? t;
// Every place on the map but the take-off, for looking at all of it.
export const spotsOf = (doc) => [...doc.gates, ...(doc.things ?? []).flatMap((t) => t.points ?? [t])];
// Its number among those of its kind, from 1.
export const numberOf = (doc, list, i) => list.slice(0, i + 1).filter((x) => x.item === list[i].item).length;

// A thing just put down at p; near: one of its kind already there, whose height and size it takes.
export function newThing(item, p, near = null) {
  const at = { lat: p.lat, lon: p.lon }, height = clamp(10, item.low, item.high), one = { item: item.id, values: valuesOf(item.fields, near?.values) };
  if (item.shape === 'zone') return { ...one, ...at, radius: near?.radius ?? clamp(15, item.small, item.large), bottom: near?.bottom ?? 0, top: near?.top ?? clamp(30, Math.max(1, item.low), item.high) };
  if (item.shape === 'path') return { ...one, points: [{ ...at, height }] };
  return { ...one, ...at, height: near?.height ?? height, heading: near?.heading ?? 0 };
}

// The map file. shape: without where it is.
export function formatMap(doc, { mod, content, decl, shape = false }) {
  if (!placeOk(doc.takeoff)) throw new Error('Set the take-off point first.');
  const at = (p, z) => { const o = offset(doc.takeoff, p); return { x: cm(o.x), y: cm(o.y), ...(z === undefined ? {} : { z: cm(z) }) }; };
  const values = (x) => { const f = itemOf(decl, x)?.fields ?? []; return f.length ? { values: valuesOf(f, x.values) } : {}; };
  const things = [
    ...doc.gates.map((g) => ({ item: g.item, ...at(g, g.height), facing: Math.round(turn360(g.heading) * 10) / 10 % 360, size: cm(g.size), ...values(g) })),
    ...(doc.things ?? []).map((t) => (t.points ? { item: t.item, points: t.points.map((p) => Object.values(at(p, p.height))), ...values(t) }
      : t.radius !== undefined ? { item: t.item, ...at(t), radius: cm(t.radius), bottom: cm(t.bottom), top: cm(t.top), ...values(t) }
        : { item: t.item, ...at(t, t.height), ...(itemOf(decl, t)?.turns ? { facing: Math.round(turn360(t.heading) * 10) / 10 % 360 } : {}), ...values(t) })),
  ];
  const head = { format: 1, mod, content, name: cleanName(doc.name) || 'MAP', ...(shape ? {} : { start: { lat: Number(doc.takeoff.lat.toFixed(8)), lon: Number(doc.takeoff.lon.toFixed(8)) } }), values: valuesOf(decl.fields, doc.values) };
  // (a thing a line, to be read and compared)
  return `${JSON.stringify(head, null, 1).slice(0, -2)},\n "things": [${things.map((t) => `\n  ${JSON.stringify(t)}`).join(',')}\n ]\n}\n`;
}

// Whether a file's text is a map's, and whose: { mod, content } or null.
export function mapHead(text) {
  if (typeof text !== 'string' || text.length > MAX_MAP || !/^\s*\{/.test(text)) return null;
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  return isObject(j) && Array.isArray(j.things) && typeof j.mod === 'string' && MOD.test(j.mod) && typeof j.content === 'string' && ID.test(j.content) ? { mod: j.mod, content: j.content } : null;
}
// { doc, shape, notes }. at: where to put the take-off of a map that does not say. Throws, in plain words, on what is no map.
export function parseMap(text, decl, at) {
  if (!mapHead(text)) throw new Error('This is not a map file.');
  const j = JSON.parse(text), notes = [];
  if (j.format !== 1) throw new Error('This map was made by a newer Companion.');
  const shape = !placeOk(j.start), start = shape ? at : { lat: j.start.lat, lon: j.start.lon }, doc = { ...emptyMap(decl), name: cleanName(j.name), takeoff: start, values: valuesOf(decl.fields, j.values) };
  const near = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 20000, counts = new Map();
  let left = 0;
  for (const t of j.things.slice(0, 2000)) {
    const item = isObject(t) ? decl.items.find((i) => i.id === t.item) : null, n = item ? counts.get(item.id) ?? 0 : 0;
    const spot = (x, y) => place(start, { x, y }), high = (z) => clamp(Math.round(z * 10) / 10, item.low, item.high);
    const values = item && { item: item.id, values: valuesOf(item.fields, t.values) };
    let one = null;
    if (item && n < item.most) {
      if (item.shape === 'path') {
        const points = (Array.isArray(t.points) ? t.points : []).filter((p) => Array.isArray(p) && p.length === 3 && p.every(near)).slice(0, MAX_POINTS);
        if (points.length) one = { ...values, points: points.map(([x, y, z]) => ({ ...spot(x, y), height: high(z) })) };
      } else if (near(t.x) && near(t.y)) {
        if (item.shape === 'zone') {
          const bottom = number(t.bottom, 0, MAX_TOP_M - 1, 0);
          one = { ...values, ...spot(t.x, t.y), radius: number(t.radius, item.small, item.large, item.small), bottom, top: number(t.top, bottom + 1, MAX_TOP_M, Math.max(bottom + 1, item.high)) };
        } else if (near(t.z)) {
          const heading = near(t.facing) ? turn360(t.facing) : 0;
          if (item.shape === 'gate') { const size = number(t.size, item.small, item.large, item.small); one = { ...values, ...spot(t.x, t.y), height: clamp(t.z, lowest(size), highest(size)), heading, size, over: 0, auto: false }; } else one = { ...values, ...spot(t.x, t.y), height: high(t.z), heading };
        }
      }
    }
    if (!one || (item.shape === 'gate' ? doc.gates.length >= MAX_GATES : doc.things.length >= MAX_THINGS)) { left++; continue; }
    counts.set(item.id, n + 1);
    (item.shape === 'gate' ? doc.gates : doc.things).push(one);
  }
  if (left) notes.push(`${left} thing${left > 1 ? 's' : ''} this mod does not take ${left > 1 ? 'were' : 'was'} left out.`);
  return { doc, shape, notes };
}

// What is to be said of a map: [{ kind: 'stop' | 'warn', gate, thing, text }] (gate or thing: which, else -1).
export function checkMap(doc, decl, ground = null) {
  const out = [], say = (kind, text, gate = -1, thing = -1) => out.push({ kind, gate, thing, text }), any = doc.gates.length + doc.things.length;
  if (!doc.takeoff) { if (any) say('stop', 'Set the take-off point: everything is measured from it.'); return out; }
  for (const i of decl.items) { const n = countOf(doc, i.id); if (any && n < i.least) say('warn', `${i.name}: ${n ? `${i.least - n} more` : i.least} needed.`); }
  const look = (x, name, z, g, t, under) => {
    const d = distance(doc.takeoff, x);
    if (d < CLEAR_M) say('warn', `${name} is ${Math.round(d)} m from the take-off. Leave ${CLEAR_M} m.`, g, t);
    if (d > FAR_M) say('warn', `${name} is ${(d / 1000).toFixed(1)} km from the take-off.`, g, t);
    if (under != null && z - under < LOW_M - 0.05) say('warn', z < under ? `${name} would be in the ground: it rises about ${Math.round(under)} m there.` : `${name} has only about ${Math.max(0, Math.round(z - under))} m under it there.`, g, t);
  };
  doc.gates.forEach((g, i) => look(g, `${itemOf(decl, g).name} ${numberOf(doc, doc.gates, i)}`, g.height - g.size / 2, i, -1, ground?.gates?.[i]));
  doc.things.forEach((t, i) => {
    if (t.radius !== undefined) { if (distance(doc.takeoff, t) > FAR_M) look(t, `${itemOf(decl, t).name} ${numberOf(doc, doc.things, i)}`, 0, -1, i); return; }   // (a zone is only air: it may be over the take-off)
    const name = `${itemOf(decl, t).name} ${numberOf(doc, doc.things, i)}`;
    if (t.points?.length === 1) say('warn', `${name} has one point. Tap the map to go on.`, -1, i);
    look(spotOf(t), name, spotOf(t).height, -1, i, ground?.things?.[i]);
  });
  return out;
}
export const mapFileName = (name, mod) => `${cleanName(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'map'}-${mod}.json`;
