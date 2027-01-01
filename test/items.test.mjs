// Maps for mods (courses/items.js): what a mod may declare, and the map file. Every place here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distance, place, transform } from '../courses/course.js';
import { checkMap, countOf, emptyMap, formatMap, mapFileName, mapHead, newThing, numberOf, parseMap, readMaps, valuesOf } from '../courses/items.js';
import { readManifest } from '../mods/pack.js';
import { readCatalog } from '../mods/catalog.js';

const HOME = { lat: 10, lon: 20 }, at = (x, y) => place(HOME, { x, y });
const CONTENT = [{ id: 'arenas', name: 'ARENAS', kind: 'map', most: 20,
  fields: [{ id: 'waves', name: 'WAVES', kind: 'number', from: 1, to: 10, default: 3 }, { id: 'title', kind: 'text', most: 10 }],
  items: [
    { id: 'turret', name: 'TURRET', shape: 'point', most: 3, height: [3, 40], turns: true, fields: [{ id: 'armour', kind: 'number', from: 1, to: 5 }, { id: 'boss', kind: 'switch' }, { id: 'gun', kind: 'choice', choices: ['LASER', 'NET'], default: 1 }] },
    { id: 'ring', shape: 'gate', size: [4, 10], most: 4 },
    { id: 'patrol', shape: 'path', most: 2 },
    { id: 'safe', name: 'SAFE ZONE', shape: 'zone', size: [5, 60], least: 1, most: 4 }] }];
const [decl] = readMaps(CONTENT), item = (id) => decl.items.find((i) => i.id === id), WHO = { mod: 'arena-test', content: 'arenas', decl };
const full = () => ({ ...emptyMap(decl), name: 'One', takeoff: HOME,
  gates: [{ item: 'ring', ...at(20, 30), height: 12, heading: 90, size: 5, over: 0, auto: false, values: {} }],
  things: [newThing(item('turret'), at(40, 0)), { item: 'patrol', values: {}, points: [{ ...at(-30, 10), height: 8 }, { ...at(-30, 60), height: 15.5 }] }, newThing(item('safe'), at(0, 50))] });

test('what a mod declares is read, with what it leaves out filled in', () => {
  assert.deepEqual([decl.id, decl.name, decl.most, decl.fields.map((f) => f.id)], ['arenas', 'ARENAS', 20, ['waves', 'title']]);
  assert.deepEqual(decl.items.map((i) => [i.id, i.name, i.shape, i.least, i.most, i.low, i.high, i.small, i.large, i.turns]), [
    ['turret', 'TURRET', 'point', 0, 3, 3, 40, 3, 100, true], ['ring', 'RING', 'gate', 0, 4, 3, 60, 4, 10, false],
    ['patrol', 'PATROL', 'path', 0, 2, 3, 60, 3, 100, false], ['safe', 'SAFE ZONE', 'zone', 1, 4, 3, 60, 5, 60, false]]);
  assert.deepEqual(valuesOf(item('turret').fields), { armour: 1, boss: false, gun: 1 });
});
test('what is not right in it is left out, and nothing goes under 3 m or over the limit', () => {
  for (const no of [undefined, null, 'x', {}, [null], [{ id: 'a' }], [{ ...CONTENT[0], items: [] }], [{ ...CONTENT[0], kind: 'list' }], [{ ...CONTENT[0], id: '../x' }]]) assert.deepEqual(readMaps(no), []);
  const items = [{ id: 'ok', shape: 'point', height: [-5, 900] }, { id: 'ok', shape: 'zone' }, { id: 'pos', shape: 'point' }, { id: 'Bad', shape: 'point' }, { id: 'cube', shape: 'cube' }, { id: 'turned', shape: 'point', height: [50, 10] }, { id: '__proto__', shape: 'point' }];
  const [m] = readMaps([{ id: 'mm', kind: 'map', name: ' a\u202eb\n', items }, { id: 'mm', kind: 'map', items }]);
  assert.deepEqual([m.name, m.items.map((i) => [i.id, i.low, i.high])], ['a b', [['ok', 3, 120], ['turned', 3, 60]]]);
  assert.equal(readMaps([{ id: 'mm', kind: 'map', items: Array.from({ length: 99 }, (_, i) => ({ id: `i${i}`, shape: 'point' })) }])[0].items.length, 12);
});
test('values: only what the field takes', () => {
  const f = item('turret').fields;
  assert.deepEqual(valuesOf(f, { armour: 99, boss: 'yes', gun: 7, other: 1 }), { armour: 5, boss: false, gun: 1 });
  assert.deepEqual(valuesOf(f, { armour: NaN, boss: true, gun: 0 }), { armour: 1, boss: true, gun: 0 });
  assert.equal(valuesOf(decl.fields, { title: 'a very long title' }).title, 'a very lon');
});
test('the map file: metres from the take-off, and it opens again as it was', () => {
  const text = formatMap(full(), WHO), j = JSON.parse(text);
  assert.deepEqual([j.format, j.mod, j.content, j.name, j.start, j.values], [1, 'arena-test', 'arenas', 'One', HOME, { waves: 3, title: '' }]);
  assert.deepEqual(j.things, [{ item: 'ring', x: 20, y: 30, z: 12, facing: 90, size: 5 }, { item: 'turret', x: 40, y: 0, z: 10, facing: 0, values: { armour: 1, boss: false, gun: 1 } },
    { item: 'patrol', points: [[-30, 10, 8], [-30, 60, 15.5]] }, { item: 'safe', x: 0, y: 50, radius: 15, bottom: 0, top: 30 }]);
  const back = parseMap(text, decl);
  assert.deepEqual([back.shape, back.notes, formatMap(back.doc, WHO)], [false, [], text]);
  assert.deepEqual(mapHead(text), { mod: 'arena-test', content: 'arenas' });
});
test('saved without its place, nothing in it says where; it opens where it is put', () => {
  const text = formatMap(full(), { ...WHO, shape: true });
  assert.ok(!('start' in JSON.parse(text)) && !/lat|lon/.test(text));
  assert.equal(text.replace(/\s/g, ''), formatMap(parseMap(text, decl, { lat: -33, lon: 151 }).doc, { ...WHO, shape: true }).replace(/\s/g, ''));
  const there = parseMap(text, decl, { lat: -33, lon: 151 });
  assert.ok(there.shape && Math.abs(distance(there.doc.takeoff, there.doc.things[0]) - 40) < 0.02);
  assert.throws(() => formatMap({ ...full(), takeoff: null }, WHO), /take-off/);
});
test('a map from anyone: what the mod does not take is left out and said, the rest is put within its limits', () => {
  const j = JSON.parse(formatMap(full(), WHO)), t = { item: 'turret', x: 1, y: 2, z: 900 };
  j.things = [t, t, t, t, { item: 'bomb', x: 0, y: 0, z: 5 }, { item: 'turret', x: 'a', y: 0, z: 5 }, null, { item: 'patrol', points: [[1, 2], [1e9, 0, 5]] }, { item: 'safe', x: 0, y: 0, radius: 9999, bottom: 50, top: 10 }, { item: 'ring', x: 0, y: 0, z: -40, size: 99 }];
  const { doc, notes } = parseMap(JSON.stringify(j), decl);
  assert.deepEqual([doc.things.length, doc.things[0].height, countOf(doc, 'turret'), notes], [4, 40, 3, ['5 things this mod does not take were left out.']]);
  assert.deepEqual([doc.things[3].radius, doc.things[3].bottom, doc.things[3].top], [60, 50, 51]);
  assert.deepEqual([doc.gates[0].size, doc.gates[0].height], [10, 5.5]);
  for (const no of ['', '{', '[]', '{"things":[]}', '{"mod":"../x","content":"arenas","things":[]}', JSON.stringify({ ...j, mod: 5 })]) { assert.equal(mapHead(no), null); assert.throws(() => parseMap(no, decl, HOME), /not a map file/); }
  assert.throws(() => parseMap(JSON.stringify({ ...j, format: 2 }), decl), /newer Companion/);
});
test('all of it moved and turned', () => {
  const m = transform(full(), { from: HOME, to: at(100, 0), turn: 90 });
  // 40 m east of the take-off is 40 m south of it once turned a quarter to the right
  assert.ok(distance(m.things[0], at(100, -40)) < 0.05 && m.things[0].heading === 90);
  assert.ok(distance(m.things[1].points[1], at(160, 30)) < 0.05 && m.things[1].points[1].height === 15.5);
  assert.ok(distance(m.things[2], at(150, 0)) < 0.05 && !('heading' in m.things[2]));
});
test('what is said of a map', () => {
  const says = (more, ground) => checkMap({ ...full(), ...more }, decl, ground).map((p) => p.text);
  assert.deepEqual(says({}), []);
  assert.deepEqual(says({ takeoff: null }), ['Set the take-off point: everything is measured from it.']);
  assert.deepEqual(says({ things: [] }), ['SAFE ZONE: 1 needed.']);
  assert.deepEqual(says({ things: [newThing(item('safe'), HOME), newThing(item('turret'), at(3, 4)), newThing(item('patrol'), at(0, 90))] }), ['TURRET 1 is 5 m from the take-off. Leave 10 m.', 'PATROL 1 has one point. Tap the map to go on.']);
  assert.deepEqual(says({ gates: [] }, { gates: [], things: [9, 20, null] }), ['TURRET 1 has only about 1 m under it there.', 'PATROL 1 would be in the ground: it rises about 20 m there.']);
  assert.deepEqual(checkMap(emptyMap(decl), decl), []);
  const two = [newThing(item('turret'), at(40, 0)), newThing(item('safe'), at(0, 50)), newThing(item('turret'), at(50, 0))];
  assert.equal(numberOf({ things: two }, two, 2), 2);
  assert.equal(mapFileName('My Arena!', 'arena-test'), 'my-arena-arena-test.json');
});
test('a mod brings its maps with it: by its zip, and in the catalog', () => {
  const m = { format: 1, kind: 'ar-game', id: 'arena-test', name: 'ARENA', version: '1.0.0', devices: ['soc:rk3568'], engine: 'luau', content: CONTENT, uses: ['courses'] };
  const got = readManifest(JSON.stringify(m));
  assert.deepEqual([readMaps(got.content)[0].items.length, got.courses], [4, true]);
  assert.ok(!('content' in readManifest(JSON.stringify({ ...m, content: 'x' }))) && !('content' in readManifest(JSON.stringify({ ...m, content: [{ name: 'x'.repeat(20000) }] }))));
  const { mods } = readCatalog(JSON.stringify({ format: 1, mods: [{ repo: 'someone/arena', level: 'listed', id: 'arena-test', content: CONTENT, courses: true, releases: [] }, { repo: 'someone/other', level: 'listed', id: 'other', content: 7, courses: 'yes', releases: [] }] }));
  assert.deepEqual(mods.map((x) => [x.id, x.maps.length, x.courses]), [['arena-test', 1, true], ['other', 0, false]]);
});
