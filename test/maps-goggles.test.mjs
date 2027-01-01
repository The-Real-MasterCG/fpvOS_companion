// The maps for mods on a goggle (courses/maps.js), against the simulated unit's updater and maps. Every place is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseMap, deleteMap, mapsSupported, parseList, readDecl, readList, readMap, sendMap } from '../courses/maps.js';
import { MapsGoggle } from './maps-goggle.mjs';
import { openSimulatedDevice } from './sim.mjs';
import { getProfile } from '../devices/index.js';

const CONTENT = [{ id: 'arenas', name: 'ARENAS', kind: 'map', items: [{ id: 'turret', name: 'TOURELLE é', shape: 'point', height: [3, 40] }] }, { id: 'tunes', kind: 'sounds', name: 'TUNES' }];
const file = (name, n = 2) => `${JSON.stringify({ format: 1, mod: 'arena-test', content: 'arenas', name, start: { lat: 10, lon: 20 }, things: Array.from({ length: n }, (_, i) => ({ item: 'turret', x: i, y: 30, z: 10 })) }, null, 1)}\n`;
const WHO = { mod: 'arena-test', which: 'arenas' }, ARENAS = 'arena-test/arenas';
async function goggle(files, opts) {
  const maps = files && new MapsGoggle({ 'arena-test': { title: 'ARENA', content: CONTENT } }, files, opts);
  const { session } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'), { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO',
    config: `format: 1\ncanopy_left_big: voltage\n${files ? 'pages: ar,maps\n' : ''}`, maps });
  return { session, maps };
}
const of = (r) => r.kinds.find((k) => k.key === ARENAS);

test('an fpvOS that keeps no maps is not asked for them', async () => {
  assert.equal(await mapsSupported((await goggle(null)).session), false);
});

test('what the mods take, what is there, and one map of it', async () => {
  const { session, maps } = await goggle({ [ARENAS]: { 1: file('Barn'), 2: file('Yard', 900) } }, { chosen: { [ARENAS]: '2' } });
  assert.equal(await mapsSupported(session), true);
  const r = await readList(session);
  assert.deepEqual([r.most, of(r).title, of(r).name, of(r).now, of(r).list.map((x) => [x.id, x.name, x.things, x.why])], [65536, 'ARENA', 'ARENAS', '2', [['1', 'Barn', 2, ''], ['2', 'Yard', 900, '']]]);
  const d = await readDecl(session, WHO);
  assert.deepEqual([d.id, d.items[0].name, d.items[0].high], ['arenas', 'TOURELLE é', 40]);
  assert.equal(await readDecl(session, { mod: 'arena-test', which: 'tunes' }), null);   // (no map)
  assert.deepEqual(JSON.parse(await readMap(session, WHO, '2')), JSON.parse(file('Yard', 900)));
  assert.ok(maps.asked.includes('show: maps/arena-test/arenas/2 2'), 'it took parts');
  await assert.rejects(readMap(session, WHO, '9'), /not on the goggles/);
});

test('a mod whose own text is too long for an answer: that one is left out, the others can be made', async () => {
  const { session } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'), { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO', config: 'format: 1\npages: maps\n',
    maps: new MapsGoggle({ 'long-test': { title: 'LONG', content: [{ ...CONTENT[0], about: 'x'.repeat(4100) }] }, 'arena-test': { title: 'ARENA', content: CONTENT } }, {}) });
  assert.equal(await readDecl(session, { mod: 'long-test', which: 'arenas' }), null);
  assert.equal((await readDecl(session, WHO)).id, 'arenas');
});

test('what is not right in a list is left out', () => {
  assert.deepEqual(parseList('most: x\ntakes.a-b.cc: \nmap.a-b.cc.1: 3 0123abcd\nmap.a-b.cc.1: 9 0123abcd\nname.a-b.cc.1: \nwhy.a-b.cc.1: that is not a map\nmap.a-b.cc.../x: 3 0123abcd\nmap.a-b.cc.2: 3 <b>\nmap.no.cc.1: 3 0123abcd\nnow.a-b.cc: 7\nzz\n'),
    { most: 0, kinds: [{ key: 'a-b/cc', mod: 'a-b', which: 'cc', title: 'A-B', name: 'CC', now: '', list: [{ id: '1', name: '1', things: 3, mark: '0123abcd', why: 'that is not a map' }] }] });
});

test('saved as a new one, over another, chosen and deleted', async () => {
  const { session, maps } = await goggle({});
  const seen = [];
  let r = await sendMap(session, WHO, file('Barn é', 200), null, (f) => seen.push(f));
  assert.deepEqual([r.id, of(r).now, of(r).list[0].things, maps.files[ARENAS][1]], ['1', '1', 200, file('Barn é', 200)]);   // (the first is the one played)
  assert.ok(seen.length > 2 && seen.at(-1) === 1);
  r = await sendMap(session, WHO, file('Yard'));
  assert.deepEqual([r.id, of(r).now, of(r).list.length], ['2', '1', 2]);
  const stale = of(r).list[1];
  r = await sendMap(session, WHO, file('Yard', 5), stale);
  assert.deepEqual([r.id, of(r).list[1].things], ['2', 5]);
  await assert.rejects(sendMap(session, WHO, file('Yard', 6), stale), /^Error: It has changed on the goggles: read the list again\.$/);
  await assert.rejects(deleteMap(session, WHO, stale), /changed on the goggles/);
  assert.equal(of(await chooseMap(session, WHO, '2')).now, '2');
  assert.equal(of(await chooseMap(session, WHO, null)).now, '');
  assert.equal(of(await deleteMap(session, WHO, of(r).list[1])).list.length, 1);
  maps.armed = true;
  await assert.rejects(sendMap(session, WHO, file('Third')), /while the aircraft is armed/);
  assert.equal(Object.keys(maps.files[ARENAS]).length, 1);
});

test('one too large is not sent; one kept wrongly is said', async () => {
  const { session, maps } = await goggle({}, { mostMap: 1000 });
  await assert.rejects(sendMap(session, WHO, file('Big', 100)), /too large/);
  assert.ok(!maps.asked.some((x) => x.startsWith('maps: begin')));
  maps.mark = ((was) => function mark(t) { return this.next ? was.call(this, t) : '00000000'; })(maps.mark);
  await assert.rejects(sendMap(session, WHO, file('Barn')), /not what was sent/);
});
