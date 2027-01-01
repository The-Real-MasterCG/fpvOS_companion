// The Course Builder's course (courses/): the file, its limits, the lap, undo, and what it opens.
// Every place here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, MAX_GATES, PRESETS, bestLap, check, cleanName, distance, emptyCourse, fileName, fixed, formatCourse, formatShape, highest, identity, identityText,
  lowest, middle, offset, parseCourse, parsePlace, place, racingLine, settle, transform } from '../courses/course.js';
import { PHOTOS, groundAt, photosAt, sourceFor, useEsri } from '../courses/sources.js';
import { MapView, fromWorld, metresPerPixel, toWorld } from '../courses/map.js';
import { tilesInView } from '../courses/ground3d.js';
import { readTrack } from '../courses/imports.js';

const HOME = { lat: 10, lon: 20 };
const gate = (x, y, more = {}) => ({ ...place(HOME, { x, y }), height: 10, heading: 0, size: 6, over: 0, auto: false, ...more });
const course = (gates, more = {}) => ({ ...emptyCourse(), name: 'Test', takeoff: HOME, gates, ...more });
const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} against ${b}`);

test('a course file is the goggles\' own format, and opens again as it was', () => {
  const c = course([gate(0, 50, { heading: 359.97 }), gate(80, 50, { over: 11.5 })], { recorded: 1800000000 });
  const text = formatCourse(c);
  assert.deepEqual(text.split('\n').slice(0, 4), ['# name Test', '# recorded 1800000000', '# class quad', '# takeoff 10.00000000 20.00000000']);
  assert.match(text, /^10\.0004\d{4} 20\.00000000 10\.0 0\.0 6\.0$/m);
  assert.match(text, / 10\.0 0\.0 6\.0 11\.50$/m);
  const { course: back, shape, notes } = parseCourse(text);
  assert.equal(formatCourse(back), text);
  assert.deepEqual([shape, notes, back.takeoff], [false, [], HOME]);
  assert.ok(text.split('\n').every((l) => l.length < 255));
});

test('a line as the goggles read it: no size is 6 m, an odd height over the ground is none', () => {
  const { course: c } = parseCourse('10 20 5 90\r\n10 20 5 -90 4 # said\n10 20 5 0 3 999\n');
  assert.deepEqual(c.gates.map((g) => [g.size, g.heading, g.over]), [[6, 90, 0], [4, 270, 0], [3, 0, 0]]);
});

test('a file from a stranger: only numbers and plain text come out of it', () => {
  for (const bad of ['', 'hello', '# name x\n', '10 20 nan 0', '91 0 5 0', '10 20 1e400 0', '<script>alert(1)</script>', '10 20 5\0 0']) assert.throws(() => parseCourse(bad), /gates|course/);
  assert.throws(() => parseCourse('1'.repeat(70000)), /too large/);
  const { course: c, notes } = parseCourse(`# name <img src=x onerror=1>\u202e\u0007 a very long name that goes on\n# takeoff 99 0\n# marker 1 2 3\n# class rocket\nnot a gate\n${'10 20 5 0 6\n'.repeat(40)}`);
  assert.equal(c.name.length <= 24 && /^[\x20-\x7e]*$/.test(c.name), true);
  assert.deepEqual([c.takeoff, c.markers, c.preset, c.gates.length], [null, [], 'quad', MAX_GATES]);
  assert.equal(notes.length, 2);
  // a name cannot become a line of its own
  assert.equal(cleanName('a\n# marker 1\n10 20 5 0'), 'a # marker 1 10 20 5 0'.slice(0, 24).trim());
  assert.equal(fileName('../../etc/passwd'), 'etc-passwd.txt');
});

test('numbers are written as the goggles write them (ties to even, no -0.0)', () => {
  assert.deepEqual([fixed(0.25, 1), fixed(0.75, 1), fixed(2.5, 0), fixed(3.5, 0), fixed(-0.04, 1), fixed(-1.25, 1), fixed(12, 1)], ['0.2', '0.8', '2', '4', '0.0', '-1.2', '12.0']);
});

test('the course code is of the gates alone, and changes with any of them', async () => {
  const c = course([gate(0, 0), gate(50, 0)]);
  assert.equal(identityText([{ lat: 10, lon: 20, height: 5, heading: 360, size: 6, over: 0 }]), 'fpvos-course 1\n10.00000000 20.00000000 5.0 0.0 6.0 0.00\n');
  assert.equal(await identity([{ lat: 10, lon: 20, height: 5, heading: 0, size: 6, over: 0 }]), (await import('node:crypto')).createHash('sha256').update('fpvos-course 1\n10.00000000 20.00000000 5.0 0.0 6.0 0.00\n').digest('hex'));
  const same = await identity(parseCourse(formatCourse({ ...c, name: 'Other', takeoff: null })).course.gates);
  assert.equal(same, await identity(c.gates));
  for (const g of [[c.gates[1], c.gates[0]], [c.gates[0]], c.gates.map((x) => ({ ...x, size: 6.1 }))]) assert.notEqual(await identity(g), same);
});

test('the best lap goes with the gates it was flown on', () => {
  const { course: c } = parseCourse('# name A\n# best 21.5\n10 20 5 0 6\n10.001 20 5 0 6\n');
  assert.equal(bestLap(c), 21.5);
  assert.match(formatCourse({ ...c, name: 'B' }), /^# best 21\.500$/m);
  assert.doesNotMatch(formatCourse({ ...c, gates: c.gates.slice(0, 1) }), /best/);
});

test('a shape says nothing of the place', () => {
  const at = { lat: 47.123456, lon: -101.654321 };
  const c = { ...course([]), takeoff: place(at, { x: 5, y: -30 }), best: 12, markers: ['# marker 1 0.4 47.1 -101.6 0 1 0 0 0'],
    gates: [[0, 0, 40], [60, 20, 120], [30, 80, 250]].map(([x, y, heading]) => ({ ...place(at, { x, y }), height: 9, heading, size: 6, over: 3, auto: false })) };
  const text = formatShape(c);
  assert.doesNotMatch(text, /47\.|101\.|recorded|best|marker/);
  const { course: s, shape } = parseCourse(text);
  assert.equal(shape, true);
  assert.ok(s.gates.every((g) => Math.abs(g.lat) < 0.01 && Math.abs(g.lon) < 0.01));
  near(distance(s.gates[0], s.gates[1]), distance(c.gates[0], c.gates[1]), 0.02);
  assert.equal(s.gates[0].heading, 0);
  // put on another field, turned: the same shape
  const put = transform(s, { from: { lat: 0, lon: 0 }, to: { lat: -33, lon: 150 }, turn: 90, scale: 2 });
  near(distance(put.gates[0], put.gates[1]), 2 * distance(c.gates[0], c.gates[1]), 0.05);
  assert.equal(put.gates[0].heading, 90);
  near(distance(middle(put.gates), { lat: -33, lon: 150 }), 0, 0.05);
});

test('places: metres and back, the date line, and what is typed', () => {
  for (const p of [HOME, { lat: 60, lon: 179.9999 }, { lat: -45, lon: -179.9999 }]) {
    const o = offset(p, place(p, { x: 120, y: -80 }));
    near(o.x, 120, 0.01); near(o.y, -80, 0.01);
  }
  assert.deepEqual(parsePlace(' 12.5, -45.25 '), { lat: 12.5, lon: -45.25 });
  assert.deepEqual(parsePlace('10.5° -20.75°'), { lat: 10.5, lon: -20.75 });
  for (const bad of ['', '12', '95, 10', '10, 190', 'here', '1,2,3']) assert.equal(parsePlace(bad), null);
});

test('gates face along the course until they are turned by hand', () => {
  const square = [gate(0, 0), gate(0, 100), gate(100, 100), gate(100, 0)].map((g) => ({ ...g, auto: true }));
  assert.deepEqual(settle(square).map((g) => g.heading), [315, 45, 135, 225]);
  square[1] = { ...square[1], auto: false, heading: 10 };
  assert.equal(settle(square)[1].heading, 10);
});

test('the racing line: its length and its tightest turn', () => {
  const r = 50, n = 8, ring = settle(Array.from({ length: n }, (_, i) => gate(r * Math.sin(i * 2 * Math.PI / n), r * Math.cos(i * 2 * Math.PI / n), { auto: true })));
  const line = racingLine(ring);
  near(line.length, 2 * Math.PI * r, 8);
  assert.ok(line.legs.every((l) => l.radius > 30 && l.radius < 60), line.legs.map((l) => l.radius).join());
  assert.equal(racingLine([gate(0, 0)]).length, 0);
  near(racingLine([gate(0, 0), gate(0, 100)]).legs[0].length, 100, 0.01);
});

test('checks: the goggles\' limits, and what suits the aircraft', () => {
  const texts = (c, ground) => check(c, undefined, ground).map((p) => `${p.kind}: ${p.text}`).join('\n');
  assert.equal(texts(course([gate(0, 0, { heading: 90 }), gate(100, 0, { heading: 90 })])), '');
  assert.match(texts(course([gate(0, 0, { height: 119 })])), /stop: Gate 1 reaches 122 m/);
  assert.match(texts(course([gate(0, 0, { height: 2 })])), /warn: Gate 1 is too low.*3\.5 m/);
  assert.match(texts(course([gate(0, 0), gate(0, 5)])), /5 m apart/);
  assert.match(texts(course([gate(0, 0)], { takeoff: null })), /Set the take-off/);
  assert.match(texts(course([gate(0, 0), gate(60, 0)], { preset: 'wing' })), /60 m apart/);
  assert.match(texts(course([gate(0, 0)]), [9]), /partly in the ground/);
  assert.match(texts(course([gate(5000, 0)])), /5\.0 km from the take-off/);
  for (const p of Object.values(PRESETS)) assert.ok(p.height >= lowest(p.size) && p.height <= highest(p.size) && p.height - p.size / 2 >= p.room);
});

test('what the goggles refuse of a course is a stop that names the gate, by the numbers as they are written to them', () => {
  const stops = (...gates) => check(course(gates)).filter((p) => p.kind === 'stop').map((p) => `${p.gate + 1}: ${p.text}`).join('\n');
  // (the goggles' own limits, kestrel-gnd ar/library.cpp put: 1 to 100 m across, -500 m, under 200 m over the ground, 20 km from gate 1)
  for (const fine of [{ size: 1 }, { size: 0.96 }, { size: 100, height: 60 }, { size: 100.04, height: 60 }, { height: -500 }, { height: -500.04 }, { over: 199.99 }, { over: 199.994 }, { over: 0 }]) {
    assert.equal(stops(gate(0, 0), gate(0, 30, fine)), '', JSON.stringify(fine));
  }
  assert.match(stops(gate(0, 0), gate(0, 30, { size: 0.5 })), /^2: Gate 2 is 0\.5 m across\. The goggles take a gate of 1 to 100 m\.$/);
  assert.match(stops(gate(0, 0), gate(0, 30, { size: 0.94 })), /^2: Gate 2 is 0\.94 m across/);
  assert.match(stops(gate(0, 0), gate(0, 30, { size: 100.06, height: 60 })), /^2: Gate 2 is 100\.06 m across/);
  assert.match(stops(gate(0, 0), gate(0, 30, { size: 150, height: 10 })), /^2: Gate 2 is 150 m across/);
  assert.match(stops(gate(0, 0), gate(0, 30, { height: -500.06 })), /^2: Gate 2 is more than 500 m under the take-off\. The goggles do not take it\.$/);
  assert.match(stops(gate(0, 0, { height: -600 })), /^1: Gate 1 is more than 500 m under/);
  assert.match(stops(gate(0, 0), gate(0, 30, { over: 199.996 })), /^2: Gate 2 would stand 200 m or more over the ground under it\. The goggles take less: lower it\.$/);
  assert.match(stops(gate(0, 0), gate(0, 30, { over: 250 })), /^2: Gate 2 would stand 200 m or more over the ground/);
  // far apart: as the goggles work the distance out, north, east and near a pole alike
  assert.equal(stops(gate(0, 0), gate(19990, 0)), ''); assert.equal(stops(gate(0, 0), gate(0, 19990)), '');
  assert.match(stops(gate(0, 0), gate(100, 0), gate(20010, 0)), /^3: Gate 3 is 20\.0 km from gate 1\. The goggles take a course with its gates within 20 km of the first\.$/);
  assert.match(stops(gate(0, 0), gate(0, 30000)), /^2: Gate 2 is 30\.0 km from gate 1/);
  const north = { lat: 70, lon: 20 }, there = (x, y) => ({ ...gate(0, 0), ...place(north, { x, y }) });
  assert.equal(stops(there(0, 0), there(19990, 0)), '');
  assert.match(stops(there(0, 0), there(20010, 0)), /^2: Gate 2 is 20\.0 km from gate 1/);
  // and the file such a course would be is the one the checks were made on: a size to 0.1 m, over the ground to 0.01 m
  assert.match(formatCourse(course([gate(0, 30, { size: 100.04, height: 60, over: 199.994 })])), /^10\.\d+ 20\.\d+ 60\.0 0\.0 100\.0 199\.99$/m);
});

test('undo: a drag is one step, and a new change drops what was undone', () => {
  let t = 0;
  const h = new History({ n: 0 }, { now: () => t });
  h.set({ n: 1 }, 'move0'); t += 100; h.set({ n: 2 }, 'move0'); t += 100; h.set({ n: 3 }, 'move0');
  t += 5000; h.set({ n: 4 }, 'move0');
  assert.equal(h.step(-1).n, 3); assert.equal(h.step(-1).n, 0); assert.equal(h.canUndo, false);
  assert.equal(h.step(1).n, 3);
  h.set({ n: 9 });
  assert.equal(h.canRedo, false); assert.equal(h.step(-1).n, 3);
});

test('the map: places to pixels and back', () => {
  const p = fromWorld(toWorld({ lat: 47, lon: -101 }));
  near(p.lat, 47, 1e-9); near(p.lon, -101, 1e-9);
  near(metresPerPixel(0, 0), 156543.03, 0.01);
});

test('no map server is named until one is chosen, and then the country\'s own', () => {
  assert.equal(sourceFor('', HOME, 17), null);
  assert.equal(sourceFor('map', { lat: 40, lon: -90 }, 17).id, 'osm');
  assert.equal(sourceFor('photo', { lat: 40, lon: -90 }, 17).id, 'us-sharp');
  assert.equal(sourceFor('photo', { lat: 40, lon: -90 }, 12).id, 'us');
  assert.equal(sourceFor('photo', { lat: 40, lon: -90 }, 5).id, 'osm');
  assert.equal(sourceFor('photo', HOME, 17).id, 'osm');
  assert.deepEqual(photosAt({ lat: 47, lon: 8 }).map((p) => p.id), ['ch', 'fr']);
  assert.equal(sourceFor('fr', { lat: 47, lon: 8 }, 17).id, 'fr');
  for (const s of PHOTOS) { assert.match(s.url(15, 3, 4), /^https:\/\//); assert.ok(s.credit[0][0]); }
});

test('with an Esri key its pictures come first, everywhere; a key that is none changes nothing', () => {
  const key = 'made-up-key_for.the~tests-0000';
  assert.equal(useEsri(`${key}&x=1`), false); assert.equal(useEsri(undefined), false);
  assert.equal(sourceFor('photo', HOME, 17).id, 'osm');
  try {
    assert.equal(useEsri(key), true);
    const s = sourceFor('photo', HOME, 17), u = new URL(s.url(15, 3, 4));
    assert.equal(s.id, 'esri'); assert.match(u.host, /\.arcgis\.com$/); assert.match(u.pathname, /\/tile\/15\/4\/3$/); assert.equal(u.searchParams.get('token'), key);
    assert.match(s.credit[0][0], /Powered by Esri/);
    assert.deepEqual(photosAt({ lat: 47, lon: 8 }).map((p) => p.id), ['esri', 'ch', 'fr']);
    assert.equal(sourceFor('ch', { lat: 47, lon: 8 }, 17).id, 'ch');
    assert.equal(sourceFor('photo', HOME, 5).id, 'osm');
    assert.equal(sourceFor('map', HOME, 17).id, 'osm');
  } finally { useEsri(''); }
});

test('ground heights: all from tiles of one depth, and what fails is said', async () => {
  // a plane: 100 m, a metre more for each dot to the east
  const side = 4, data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) data.set([128, 100 + x, 0, 255], 4 * (y * side + x));
  const asked = [], load = async (z) => { asked.push(z); return z > 13 ? null : { side, data }; };
  const world = (p) => ({ x: p.x / 2 ** 13, y: 0.5 / 2 ** 13 });
  const got = await groundAt([{ x: 5.375 }, { x: 5.5 }, { x: 5.625 }], { load, world });
  assert.deepEqual(got, [101, 101.5, 102]);
  assert.deepEqual([...new Set(asked)], [15, 14, 13]);
  await assert.rejects(groundAt([{ x: 1 }], { load: async () => null, world }), /none are known/);
  await assert.rejects(groundAt([{ x: 1 }], { load: async () => { throw new TypeError('x'); }, world }), /internet/);
});

// a made-up TrackDraw design: a 40 x 20 m field, flown clockwise from the lower left
const design = (more = {}) => ({ version: 2, title: 'Practice', field: { width: 40, height: 20, origin: 'tl', gridStep: 1, ppm: 20 }, shapes: [
  { id: 'b', kind: 'gate', x: 20, y: 5, rotation: 90, width: 1.5, height: 1.5 },
  { id: 'a', kind: 'gate', x: 10, y: 10, rotation: 0, width: 1.5, height: 1.5 },
  { id: 'c', kind: 'ladder', x: 30, y: 10, rotation: 0, width: 1.5, height: 3, rungs: 2 },
  { id: 'd', kind: 'divegate', x: 20, y: 15, rotation: 0, width: 2 }, { id: 'f', kind: 'flag', x: 5, y: 5, rotation: 0, radius: 0.2 },
  { id: 'l', kind: 'polyline', x: 0, y: 0, rotation: 0, closed: true, points: [{ x: 10, y: 10, z: 0.75 }, { x: 10, y: 5, z: 0.8 }, { x: 30, y: 5, z: 1 }, { x: 30, y: 10, z: 2.3 }, { x: 30, y: 15 }, { x: 10, y: 15 }] }], ...more });

test('TrackDraw: the gates in the order and the way the line is flown, grown to the goggles\' size', () => {
  const { course: c, shape, notes } = readTrack(JSON.stringify(design()));
  assert.equal(shape, true);
  assert.deepEqual([c.name, c.gates.length], ['Practice', 3]);
  // north is up the page: up through a, right through b, down through c
  assert.deepEqual(c.gates.map((g) => Math.round(g.heading) % 360), [0, 90, 180]);
  assert.deepEqual(c.gates.map((g) => { const o = offset({ lat: 0, lon: 0 }, g); return [Math.round(o.x), Math.round(o.y)]; }), [[-40, 0], [0, 20], [40, 0]]);
  // 1.5 m gates to 6 m: four times; the ladder's upper opening, 2.25 m up, to 9 m
  assert.deepEqual(c.gates.map((g) => [g.size, g.height]), [[6, 3.5], [6, 3.5], [6, 9]]);
  assert.match(notes.join(' '), /1 dive gate was left out.*1 flag was left out.*4\.0 times larger/);
});

test('TrackDraw: a design on a map keeps its place, turned with it', () => {
  const { course: c, shape } = readTrack(JSON.stringify(design({ mapReference: { type: 'map', centerLat: 10, centerLng: 20, rotationDeg: 90 } })));
  assert.equal(shape, false);
  // the page's top looks east: a, to the left of the middle, is north of it
  const o = offset(HOME, c.gates[0]);
  assert.deepEqual([Math.round(o.x), Math.round(o.y), Math.round(c.gates[0].heading)], [0, 40, 90]);
});

test('TrackDraw: what is no such file, and what cannot be flown, is said', () => {
  assert.equal(readTrack('10 20 5 0 6'), null);
  assert.throws(() => readTrack('x', 'a.TRK'), /VelociDrone/);
  assert.throws(() => readTrack('{"a":'), /damaged/);
  assert.throws(() => readTrack('{"a":1}'), /not a TrackDraw/);
  assert.throws(() => readTrack(JSON.stringify(design({ shapes: [] }))), /no upright gates/);
  assert.throws(() => readTrack(JSON.stringify(design({ field: { width: 'x' } }))), /how large/);
  const odd = design(); odd.shapes[0].x = null; odd.shapes.push(null, 7, { kind: 'gate' }); odd.shapes = odd.shapes.filter((s) => s?.kind !== 'polyline');
  const { course: c, notes } = readTrack(JSON.stringify(odd));
  assert.equal(c.gates.length, 2);
  assert.match(notes[0], /no race line/);
  // round and round: 32 at most
  const many = design(); many.shapes.find((s) => s.kind === 'polyline').points = Array.from({ length: 201 }, (_, i) => ({ x: 10, y: i % 2 ? 5 : 15 }));
  assert.equal(readTrack(JSON.stringify(many)).course.gates.length, MAX_GATES);
});

test('TrackDraw: a line through a great many gates is refused in words, and a large track still opens', () => {
  // a large made-up track: 60 gates round a ring, the line drawn round it five times
  const ring = (gates, laps) => ({ title: 'Ring', field: { width: 100, height: 100 }, shapes: [
    ...Array.from({ length: gates }, (_, i) => { const a = (i + 0.5) / gates * 2 * Math.PI; return { kind: 'gate', x: 50 + 40 * Math.cos(a), y: 50 + 40 * Math.sin(a), rotation: a * 180 / Math.PI, width: 2, height: 2 }; }),
    { kind: 'polyline', points: Array.from({ length: gates * laps + 1 }, (_, i) => { const a = i / gates * 2 * Math.PI; return { x: 50 + 40 * Math.cos(a), y: 50 + 40 * Math.sin(a) }; }) }] });
  const { course: c, notes } = readTrack(JSON.stringify(ring(60, 5)));
  assert.equal(c.gates.length, MAX_GATES);
  assert.match(notes.join(' '), /A course holds 32 gates: the last 268 were left out\./);
  assert.equal(readTrack(JSON.stringify(ring(12, 1))).course.gates.length, 12);
  // what no track is: a hundred gates on one spot and a line back and forth through them, 200 000 passes.
  // Refused before they are counted out one by one (nothing near a pass each is kept).
  const zigzag = JSON.stringify({ title: 'Zigzag', field: { width: 60, height: 40 }, shapes: [
    ...Array.from({ length: 100 }, () => ({ kind: 'gate', x: 30, y: 20, width: 2, height: 2, rotation: 0 })),
    { kind: 'polyline', points: Array.from({ length: 2001 }, (_, i) => ({ x: 30, y: i % 2 ? 21 : 19 })) }] });
  let pushed = 0;
  const push = Array.prototype.push;
  Array.prototype.push = function (...all) { pushed += all.length; return push.apply(this, all); };
  try { assert.throws(() => readTrack(zigzag), { message: 'This design\'s race line goes through too many gates.' }); } finally { Array.prototype.push = push; }
  assert.ok(pushed < 5000, `${pushed} kept before it was refused`);
});

test('the course code is of what the goggles read, however the file wrote it', async () => {
  const code = (lines) => identityText(parseCourse(lines).course.gates);
  const want = 'fpvos-course 1\n10.00000000 20.00000000 5.0 0.0 6.0 0.00\n';
  for (const line of ['10 20 5 0', '10 20 5 0 6', '10 20 5 0 0', '10 20 5 0 -3', '10 20 5 360 6 0', '10 20 5 -360 6 -1', '10 20 5 359.99 6 200', '10 20 5 -0.01 6 250']) assert.equal(code(line), want, line);
  assert.equal(code('-0 -0.000000001 -0.01 0 6'), 'fpvos-course 1\n0.00000000 0.00000000 0.0 0.0 6.0 0.00\n');
});

test('no line is longer than the goggles read at once', () => {
  const marker = `# marker 1 ${['0.2', '10', '20', '1', '1', '0', '0', '0'].map((v) => `${v}${v.includes('.') ? '' : '.'}${'0'.repeat(18)}`).join(' ')}`;
  const c = parseCourse(`# name ${'x'.repeat(400)}\n${marker}\n10 20 5 0\n`).course;
  assert.equal(c.markers.length, 1);
  for (const line of formatCourse(c).split('\n')) assert.ok(line.length <= 250);
});

test('what a race with others refuses is said', () => {
  const said = (...lines) => { const c = parseCourse(lines.join('\n')).course; return check(c).map((x) => x.text).join(' '); };
  assert.doesNotMatch(said('10 20 10 0', '10.001 20 10 0'), /race with others/);
  assert.match(said('10 20 10 0', '10.06 20 10 0'), /Gate 2 is 6\.7 km from gate 1/);
  assert.match(said('10 20 40 0 60'), /1 to 50 m/);
  assert.match(said('10 20 -600 0'), /500 m under/);
  assert.match(said('10 179.9999 10 0', '10 -179.9999 10 0'), /180 degree/);
});

// The 3D view's camera, with no page: a map of this size, looked at from the side.
function side(over = {}) {
  const m = Object.create(MapView.prototype);
  return Object.assign(m, { centre: { lat: 10, lon: 20 }, zoom: 18, width: 900, height: 700, bearing: 30, pitch: 60, terrain: null, moved() {}, paint() {} }, over);
}
test('3D: a place and its pixel, on the ground and at a height, on a hill too', () => {
  const near = (a, b) => assert.ok(Math.abs(a.lat - b.lat) < 2e-7 && Math.abs(a.lon - b.lon) < 2e-7, JSON.stringify([a, b]));
  const m = side(), p = { lat: 10.0004, lon: 20.0003 };
  assert.ok(Math.abs(m.pixel(m.centre).x - 450) < 1e-6 && Math.abs(m.pixel(m.centre).y - 350) < 1e-6);
  for (const h of [0, 12, 60]) near(m.placeAt(m.pixel({ ...p, height: h }), h), p);
  assert.ok(m.pixel({ ...p, height: 30 }).y < m.pixel({ ...p, height: 0 }).y);
  // a slope up to 20 m, north to south
  const w = toWorld(m.centre), d = 1e-5;
  m.terrain = { x: w.x - d, y: w.y - d, w: 2 * d, h: 2 * d, n: 3, z: [0, 0, 0, 10, 10, 10, 20, 20, 20] };
  assert.ok(Math.abs(m.groundUnder(m.centre) - 10) < 1e-6);
  near(m.placeAt(m.pixel({ ...p, height: m.groundUnder(p) })), p);
  assert.ok(m.groundUnder({ lat: 11, lon: 20 }) === 0 && m.groundUnder({ lat: 9, lon: 20 }) === 20);
  // what is behind the eye has no pixel; over the horizon is far, not nowhere
  assert.ok(side({ bearing: 0, pitch: 84 }).pixel({ lat: 9.98, lon: 20 }).x < -1e5);
  const far = side({ pitch: 84 }).placeAt({ x: 450, y: 0 });
  assert.ok(Number.isFinite(far.lat) && Math.abs(far.lat - 10) < 0.05);
});
test('3D: from far off it looks straight down, and a drag still finds its place', () => {
  for (const [zoom, lean] of [[2, 0], [11, 0], [12.5, 30], [14, 60], [18, 60]]) {
    const m = side({ zoom, bearing: 0 });
    near(m.lean, lean, 1e-9);
    const p = m.placeAt({ x: 200, y: 500 }), q = m.pixel({ ...p, height: 0 });
    near(q.x, 200, 1e-3); near(q.y, 500, 1e-3);
    assert.ok(tilesInView(m, sourceFor('map', m.centre, zoom)).length > 0);
  }
  const down = side({ pitch: 0, bearing: 0 }), o = down.pixel({ lat: 10.0001, lon: 20, height: 0 });
  near(o.x, 450, 1e-6); near(350 - o.y, 0.0001 * 111319.49 / down.mpp, 0.1);
});
test('3D: near tiles are fine, far ones coarse, and never many', () => {
  const quick = { id: 'q', maxZoom: 16 }, sharp = { id: 's', maxZoom: 17, side: 512, under: quick };
  for (const source of [{ id: 'm', maxZoom: 19 }, sharp]) for (const pitch of [8, 45, 70, 84]) for (const zoom of [12, 16, 18, 21]) for (const bearing of [0, 45, 190]) {
    const t = tilesInView(side({ zoom, pitch, bearing }), source);
    assert.ok(t.length && t.length <= 72, `${t.length} at ${zoom} ${pitch}`);
    assert.ok(t.every((x) => x.z <= source.maxZoom && x.z <= x.source.maxZoom && (x.source !== sharp || x.z === 17)));
    assert.ok(t[0].z >= t.at(-1).z);
  }
});
