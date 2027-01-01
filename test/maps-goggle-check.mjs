// The Companion's Map Editor against the goggles' own code: maps for mods written by courses/items.js, saved, listed,
// read again, chosen and deleted by courses/maps.js, and taken by kestrel-gnd's hud/ar_maps_page and armod/content
// (fixtures/mods-watcher). Needs a kestrel-gnd checkout, CMake and a C++ compiler, so it is run by hand, not by the deploy:
//   KESTREL_GND=~/kestrel-gnd node test/maps-goggle-check.mjs
// The updater between the two is played here, with its limits (fpvOS receiver.c). Every place is made up.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { distance, place } from '../courses/course.js';
import { countOf, emptyMap, formatMap, newThing, parseMap } from '../courses/items.js';
import { chooseMap, deleteMap, mapsSupported, readDecl, readList, readMap, sendMap } from '../courses/maps.js';
import { CMD } from '../transports/ascent.js';

const src = process.env.KESTREL_GND && resolve(process.env.KESTREL_GND);
if (!src) { console.error('Set KESTREL_GND to a kestrel-gnd checkout.'); process.exit(2); }
const build = process.env.WATCHER_BUILD ?? join(tmpdir(), 'mods-watcher-build'), dir = mkdtempSync(join(tmpdir(), 'maps-goggle-'));
execFileSync('cmake', ['-S', fileURLToPath(new URL('fixtures/mods-watcher', import.meta.url)), '-B', build, `-DKG=${src}`], { stdio: ['ignore', 'ignore', 'inherit'] });
execFileSync('cmake', ['--build', build, '-j4', '--target', 'maps-watcher'], { stdio: ['ignore', 'ignore', 'inherit'] });
writeFileSync(join(dir, 'conf'), '');
// a mod with one of every shape and field, its words not all ASCII
const CONTENT = [{ id: 'arenas', name: 'ARENAS', kind: 'map', most: 4,
  fields: [{ id: 'waves', kind: 'number', from: 1, to: 10, step: 0.5, default: 3 }, { id: 'motto', kind: 'text', most: 20 }],
  items: [{ id: 'turret', name: 'TOURELLE É', shape: 'point', most: 120, height: [3, 40], turns: true, fields: [{ id: 'boss', kind: 'switch' }, { id: 'gun', kind: 'choice', choices: ['LASER', 'NET'], default: 1 }] },
    { id: 'ring', shape: 'gate', size: [4, 10] }, { id: 'patrol', shape: 'path', most: 20 }, { id: 'safe', shape: 'zone', size: [5, 60] }] }];
mkdirSync(join(dir, 'mods/arena-test'), { recursive: true });
writeFileSync(join(dir, 'mods/arena-test/mod.json'), JSON.stringify({ format: 1, kind: 'ar-game', id: 'arena-test', name: 'ARENA', version: '1.0.0', engine: 'luau', api: '1.1', uses: ['content'], devices: ['soc:rk3568'], content: CONTENT }));
writeFileSync(join(dir, 'mods/arena-test/main.luau'), 'return {}');
const p = spawn(join(build, 'maps-watcher'), [dir], { stdio: ['pipe', 'ignore', 'pipe'] });
let answered = null;
createInterface({ input: p.stderr }).on('line', (l) => { if (l === 'done') answered?.(); else console.error(l); });
p.on('exit', (code, sig) => { if (code || (sig && sig !== 'SIGTERM')) { console.error(`the goggles' end stopped: ${sig ?? code}`); process.exit(1); } });
const step = (line) => new Promise((r) => { answered = r; p.stdin.write(`${line}\n`); });
const rc = (f) => join(dir, 'rc', f), bytes = (status, text) => { const b = Buffer.alloc(4 + Buffer.byteLength(text)); b.writeInt32LE(status); b.write(text, 4); return { payload: new Uint8Array(b) }; };
let largest = 0;
const session = { async request(cmd, payload) {
  if (cmd === CMD.GET_CONFIG) { const t = readFileSync(rc('current'), 'utf8'); assert.ok(Buffer.byteLength(t) <= 4000 && /^[\n\t\x20-\x7e]*$/.test(t)); return bytes(0, t); }
  assert.equal(cmd, CMD.SET_CONFIG);
  const text = Buffer.from(payload).toString('latin1');
  assert.ok(text.length <= 4000 && /^[\n\t\x20-\x7e]+$/.test(text));
  largest = Math.max(largest, text.length);
  writeFileSync(rc('set.new'), text); renameSync(rc('set.new'), rc('set'));
  await step('look');
  const said = readFileSync(rc('result'), 'utf8').trim();
  return said === 'ok' ? bytes(0, 'OK') : bytes(-1, said.replace(/^error: /, '').slice(0, 63));
} };
const ok = (what) => console.log(`ok  ${what}`), of = (l, key) => l.kinds.find((k) => k.key === key), KEY = 'arena-test/arenas';
let seed = 11;
const rnd = (lo, hi) => { seed = (seed * 48271) % 2147483647; return lo + (hi - lo) * seed / 2147483647; };
try {
  await step('look');
  assert.equal(await mapsSupported(session), true);
  let l = await readList(session);
  assert.deepEqual([l.most, of(l, KEY).title, of(l, KEY).name, of(l, KEY).list], [65536, 'ARENA', 'ARENAS', []]);
  // every map the mods on the goggles take, as this page reads it: its own games' too
  const decls = {};
  for (const k of l.kinds) { decls[k.key] = await readDecl(session, k); assert.ok(decls[k.key]?.items.length, k.key); }
  assert.ok('lockdown/arenas' in decls && 'popup-gates/fields' in decls);
  assert.equal(decls[KEY].items[0].name, 'TOURELLE É');
  ok(`what the goggles let the pilot make: ${Object.keys(decls).join(', ')}`);

  // for each of them, a map with everything on it: saved, read again, nothing lost on the way
  const made = (decl, n) => {
    const home = { lat: rnd(-70, 70), lon: rnd(-179, 179) }, c = { ...emptyMap(decl), name: `Test ${n}`, takeoff: home };
    const spot = () => place(home, { x: rnd(30, 300), y: rnd(-300, 300) });
    for (const item of decl.items) for (let i = 0; i < Math.min(item.most, 12); i++) {
      const t = newThing(item, spot());
      if (item.shape === 'gate') c.gates.push({ ...t, height: 12, heading: Math.round(rnd(0, 359)), size: item.small, over: 0, auto: false });
      else { if (t.points) t.points.push({ ...spot(), height: 9.5 }); c.things.push(t); }
    }
    return c;
  };
  let n = 0;
  for (const k of l.kinds) {
    const decl = decls[k.key], c = made(decl, ++n), text = formatMap(c, { mod: k.mod, content: k.which, decl });
    const after = await sendMap(session, k, text), kept = of(after, k.key);
    assert.deepEqual([after.id, kept.now, kept.list[0].name, kept.list[0].things, kept.list[0].why], ['1', '1', `Test ${n}`, c.gates.length + c.things.length, '']);
    const back = parseMap(await readMap(session, k, '1'), decl, null);
    assert.deepEqual(back.notes, []);
    assert.equal(formatMap(back.doc, { mod: k.mod, content: k.which, decl }), text);
    for (const i of decl.items) assert.equal(countOf(back.doc, i.id), countOf(c, i.id));
    assert.ok(distance(back.doc.takeoff, c.takeoff) < 0.01);
  }
  ok(`a map for each, with every kind of thing: the goggles take all of it, and it is the same map again; ${largest} bytes the largest message, of 4000`);

  const who = of(l, KEY), decl = decls[KEY], write = (c) => formatMap(c, { mod: who.mod, content: who.which, decl });
  const big = made(decl, 8);
  big.values.motto = 'Où ça ?';
  while (big.things.length < 160) { const t = newThing(decl.items[0], place(big.takeoff, { x: rnd(30, 300), y: rnd(-300, 300) })); if (countOf(big, 'turret') >= 120) break; big.things.push(t); }
  l = await sendMap(session, who, write(big));
  assert.deepEqual([l.id, of(l, KEY).now, of(l, KEY).list[1].things], ['2', '1', big.gates.length + big.things.length]);
  assert.equal(parseMap(await readMap(session, who, '2'), decl, null).doc.values.motto, 'Où ça ?');
  const stale = of(l, KEY).list[1];
  l = await sendMap(session, who, write({ ...big, name: 'Renamed' }), stale);
  assert.equal(of(l, KEY).list[1].name, 'Renamed');
  await assert.rejects(sendMap(session, who, write(big), stale), /changed on the goggles/);
  await assert.rejects(deleteMap(session, who, stale), /changed on the goggles/);
  l = await chooseMap(session, who, '2');
  assert.equal(of(l, KEY).now, '2');
  for (let i = 3; i <= 4; i++) l = await sendMap(session, who, formatMap(big, { mod: who.mod, content: who.which, decl, shape: true }));
  await assert.rejects(sendMap(session, who, write(big)), /no room: 4/i);
  ok('a large one; over another, a stale one refused; chosen; no more than the mod takes');
  await step('armed');
  await assert.rejects(sendMap(session, who, write(big), of(l, KEY).list[1]), /armed/); await assert.rejects(chooseMap(session, who, '1'), /armed/);
  await step('disarmed');
  l = await deleteMap(session, who, of(l, KEY).list[1]);
  assert.deepEqual([of(l, KEY).list.map((x) => x.id), of(l, KEY).now], [['1', '3', '4'], '']);
  ok('armed: nothing changed; the one in use deleted: none is');
} finally { p.kill(); rmSync(dir, { recursive: true, force: true }); }
