// The Companion's Mods page against the goggles' own code: zips packed, sent, listed, chosen, updated and taken
// off by mods/*.js, and taken by kestrel-gnd's hud/ar_mods_page and armod/ (fixtures/mods-watcher). Needs a
// kestrel-gnd checkout, CMake and a C++ compiler, so it is run by hand, not by the deploy:
//   KESTREL_GND=~/kestrel-gnd node test/mods-goggle-check.mjs [a zip or a folder of zips to send as well]
// On Linux, as root: the goggles run a mod in a box that only Linux has, and put none on without it. (In Docker:
// --cap-add SYS_ADMIN --security-opt seccomp=unconfined --security-opt apparmor=unconfined.)
// The updater between the two is played here, with its limits (fpvOS receiver.c).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chooseMod, deleteMod, homeRepo, modsSupported, readList, sendMod } from '../mods/goggles.js';
import { filesOfZip, packFiles, packZip, zipOf } from '../mods/pack.js';
import { previewOf } from '../mods/preview.js';
import { CMD } from '../transports/ascent.js';

const src = process.env.KESTREL_GND && resolve(process.env.KESTREL_GND);
if (!src) { console.error('Set KESTREL_GND to a kestrel-gnd checkout.'); process.exit(2); }
const build = process.env.WATCHER_BUILD ?? join(tmpdir(), 'mods-watcher-build'), dir = mkdtempSync(join(tmpdir(), 'mods-goggle-'));
execFileSync('cmake', ['-S', fileURLToPath(new URL('fixtures/mods-watcher', import.meta.url)), '-B', build, `-DKG=${src}`], { stdio: ['ignore', 'ignore', 'inherit'] });
execFileSync('cmake', ['--build', build, '-j4', '--target', 'watcher'], { stdio: ['ignore', 'ignore', 'inherit'] });
writeFileSync(join(dir, 'conf'), '');
const p = spawn(join(build, 'watcher'), [dir], { stdio: ['pipe', 'ignore', 'pipe'] });
const lines = createInterface({ input: p.stderr });
let answered = null, ended = false;
lines.on('line', (l) => { if (l === 'done') answered?.(); });
p.on('exit', (code, sig) => { ended = true; if (code || sig) { console.error(`the goggles' end stopped: ${sig ?? code}`); process.exit(1); } });
const step = (line) => new Promise((r) => { assert.ok(!ended); answered = r; p.stdin.write(`${line}\n`); });
const rc = (f) => join(dir, 'rc', f), bytes = (status, text) => { const b = Buffer.alloc(4 + Buffer.byteLength(text)); b.writeInt32LE(status); b.write(text, 4); return { payload: new Uint8Array(b) }; };
let largest = 0;
const session = { async request(cmd, payload) {
  if (cmd === CMD.GET_CONFIG) { const t = readFileSync(rc('current'), 'utf8'); assert.ok(Buffer.byteLength(t) <= 4000); return bytes(0, t); }
  assert.equal(cmd, CMD.SET_CONFIG);
  const text = Buffer.from(payload).toString('latin1');
  assert.ok(text.length <= 4000 && /^[\n\t\x20-\x7e]+$/.test(text));
  largest = Math.max(largest, text.length);
  writeFileSync(rc('set.new'), text); renameSync(rc('set.new'), rc('set'));
  await step('look');
  const said = readFileSync(rc('result'), 'utf8').trim();
  return said === 'ok' ? bytes(0, 'OK') : bytes(-1, said.replace(/^error: /, '').slice(0, 63));
} };
const ok = (what) => console.log(`ok  ${what}`), list = () => readList(session), of = (l, id) => l.list.find((m) => m.id === id);
const te = new TextEncoder();
const folder = (d, at = '') => Object.fromEntries(readdirSync(join(d, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? Object.entries(folder(d, `${at}${e.name}/`)) : [[`${at}${e.name}`, new Uint8Array(readFileSync(join(d, at, e.name)))]])));
const edited = (files, change) => ({ ...files, 'mod.json': te.encode(JSON.stringify({ ...JSON.parse(Buffer.from(files['mod.json']).toString()), ...change })) });
// as the page does: packed, looked at, and sent only when its card has a button for it
const put = async (packed, opts = {}) => {
  const seen = previewOf(packed, await list(), opts.seen);
  assert.ok(!seen.blocked, `${packed.manifest.id}: ${seen.blocked}`);
  return sendMod(session, packed.zip, opts);
};
try {
  await step('look');
  assert.equal(await modsSupported(session), true);
  let l = await list();
  const own = readdirSync(join(src, 'mods')).filter((m) => existsSync(join(src, 'mods', m, 'mod.json'))).sort();
  assert.deepEqual([l.device, l.soc, l.keeps, l.list, l.releases, l.updates], ['caddx-ascent-vrx-pro', 'rk3568', 'card', [], true, true]);
  assert.deepEqual(l.own.map((g) => g.id).sort(), own);
  ok(`the goggles' list, read by the page: ${own.length} games that came with them`);

  // a third-party mod: put on, chosen, a newer one in its place, the same after a restart, taken off
  const rings = folder(join(src, 'modkit/examples/ten-rings')), v1 = await packFiles(rings), version = v1.manifest.version;
  l = await put(v1);
  let m = of(l, 'ten-rings');
  assert.deepEqual([m.version, m.ok, m.card, m.kind, m.from], [version, true, true, 'ar-game', null]);
  assert.deepEqual([m.mark, m.sum], [v1.mark, undefined]);   // (a zip's SHA-256 is said of a release only)
  l = await chooseMod(session, 'ten-rings');
  assert.equal(l.now, 'ten-rings');
  const v2 = await packFiles(edited(rings, { version: '9.0.0' }));
  l = await put(v2);
  assert.deepEqual([l.list.length, of(l, 'ten-rings').version], [1, '9.0.0']);
  await step('restart');
  l = await list();
  assert.deepEqual([of(l, 'ten-rings').version, of(l, 'ten-rings').mark], ['9.0.0', v2.mark]);
  l = await put(v1);   // (an older one, when the pilot says so)
  assert.equal(of(l, 'ten-rings').version, version);
  await assert.rejects(deleteMod(session, { id: 'ten-rings', mark: '00000000' }));
  l = await deleteMod(session, of(l, 'ten-rings'));
  assert.deepEqual([l.list, l.now], [[], '']);
  assert.deepEqual(readdirSync(join(dir, 'card/fpvos/mods')).filter((f) => !f.startsWith('.')), []);
  ok('a third-party mod: put on, chosen, a newer one and an older one in its place, kept over a restart, taken off with nothing left behind');

  // where one came from
  const at = { owner: 'example-pilot', repo: 'ten-rings', commit: 'a1'.repeat(20), ref: 'v1.2.0' };
  l = await put(v1, { from: at });
  assert.deepEqual(of(l, 'ten-rings').from, at);
  const rel = { owner: 'example-pilot', repo: 'ten-rings', tag: `v${version}`, sha256: v1.sha256 };
  l = await put(v1, { from: rel });
  assert.deepEqual([of(l, 'ten-rings').from, of(l, 'ten-rings').sum], [rel, v1.sha256]);
  await assert.rejects(sendMod(session, v2.zip, { from: rel }));
  assert.equal(of(await list(), 'ten-rings').version, version);
  l = await put(v1);
  assert.equal(of(l, 'ten-rings').from, null);
  await deleteMod(session, of(l, 'ten-rings'));
  ok('where it came from: a commit, a release, and a zip that is not the release named is refused');

  // each game that comes with the goggles: refused as a zip by the page and by the goggles; a newer one from its home taken
  let older = 0;
  for (const id of own) {
    const files = folder(join(src, 'mods', id));
    // (one that is still made the older way: what comes with the goggles is played, and nobody can put such a one on)
    if (/^[01]\./.test(JSON.parse(Buffer.from(files['mod.json']).toString()).api)) {
      older++;
      await assert.rejects(sendMod(session, (await packFiles(edited(files, { id: `my-${id}`.slice(0, 32) }))).zip), /older fpvOS/, id);
      continue;
    }
    const same = await packFiles(files), newer = await packFiles(edited(files, { version: '9.0.0' }));
    assert.match(previewOf(newer, l, {}).blocked, /came with the goggles/);
    await assert.rejects(sendMod(session, newer.zip), undefined, `${id} from nowhere`);
    const [owner, repo] = homeRepo(id).split('/');
    await assert.rejects(sendMod(session, newer.zip, { from: { owner: 'example-pilot', repo, tag: 'v9.0.0', sha256: newer.sha256 } }), undefined, `${id} from somebody else`);
    l = await sendMod(session, newer.zip, { from: { owner, repo, tag: 'v9.0.0', sha256: newer.sha256 } });
    let g = l.own.find((x) => x.id === id);
    assert.deepEqual([g.version, g.included, g.update.ok], ['9.0.0', same.manifest.version, true], id);
    l = await deleteMod(session, { id, mark: g.update.mark });
    g = l.own.find((x) => x.id === id);
    assert.deepEqual([g.version, g.update], [same.manifest.version, undefined]);
    // and as a game of somebody's own, under another id
    const mine = await packFiles(edited(files, { id: `my-${id}`.slice(0, 32), name: 'MY GAME' }));
    l = await put(mine);
    assert.deepEqual([of(l, mine.manifest.id).ok, of(l, mine.manifest.id).why], [true, ''], id);
    await deleteMod(session, of(l, mine.manifest.id));
  }
  ok(`the ${own.length} games that came with them (${older} made the older way: a copy is refused): a zip of one refused, a newer one from its home taken and taken off again, a copy under another id is a mod like any`);

  // refused, with a reason the page can show, and what was there stays
  l = await put(v1);
  const js = JSON.parse(Buffer.from(rings['mod.json']).toString());
  for (const [what, files, why] of [
    ['another receiver', edited(rings, { devices: ['soc:ar9311'] }), /devices|receiver/i],
    ['a newer API', edited(rings, { api: '2.9' }), /newer|api/i],
    ['a mod made the older way', edited(rings, { api: '1.0' }), /older fpvOS/],
    ['a script that does not end', { ...rings, 'main.luau': te.encode('while true do end') }, /too long|steps/],
    ['a script with a fault', { ...rings, 'main.luau': te.encode('local mode = {}\nfunction mode.start( hud.title("X") end\nreturn mode') }, /main\.luau:2/],
    ['an event that is none', { ...rings, 'main.luau': te.encode('local mode = {}\nfunction mode.passs() end\nreturn mode') }, /passs/],
    ['no script', Object.fromEntries(Object.entries(rings).filter(([f]) => f !== 'main.luau')), /main\.luau/],
    ['no name', { ...rings, 'mod.json': te.encode(JSON.stringify({ ...js, name: undefined })) }, /name/],
    ['JSON that is none', { ...rings, 'mod.json': te.encode('{ "format": 1, }') }, /^mod\.json/],
  ]) {
    const zip = await zipOf(files);
    await assert.rejects(sendMod(session, zip), (e) => { assert.match(e.message, why, what); console.log(`      ${what}: ${e.message}`); return true; }, what);
    assert.deepEqual([of(await list(), 'ten-rings').version, of(await list(), 'ten-rings').ok], [version, true], what);
  }
  const cut = v1.zip.slice(0, v1.zip.length - 40);
  await assert.rejects(sendMod(session, cut));
  await step('armed');
  await assert.rejects(put(v2), /armed/); await assert.rejects(deleteMod(session, of(l, 'ten-rings')), /armed/);
  await step('disarmed');
  ok('refused with the reason, and the one that was there stays; nothing while armed');

  // a large one: over 4 MB, onto the card; without one it needs one
  const large = await packFiles({ ...edited(rings, { id: 'large-rings', name: 'LARGE RINGS' }), 'assets/large.png': Uint8Array.from({ length: 5 << 20 }, (_, i) => (i * 7919 >> 5) & 255) });
  assert.equal((await list()).most, 32 << 20);
  l = await put(large);
  assert.deepEqual([of(l, 'large-rings').ok, of(l, 'large-rings').mark], [true, large.mark]);
  await deleteMod(session, of(l, 'large-rings'));
  await step('card out');
  l = await list();
  assert.equal(l.most, 4 << 20);
  assert.match(previewOf(large, l).blocked, /needs an SD card in the goggles/);
  await assert.rejects(sendMod(session, large.zip), /needs an SD card in the goggles/);
  await step('card in');
  ok('a mod of 5 MB: onto the card, and without a card it is said that it needs one');

  // no card: in the goggles' own memory, on the card once there is one
  await step('card out');
  l = await list();
  assert.deepEqual([l.keeps, l.list], ['goggles', []]);
  l = await put(await packFiles(edited(rings, { id: 'other-rings', name: 'OTHER RINGS' })));
  assert.equal(of(l, 'other-rings').card, false);
  await step('card in');
  l = await list();
  assert.deepEqual(l.list.map((x) => [x.id, x.card, x.ok]).sort(), [['other-rings', true, true], ['ten-rings', true, true]]);
  for (const x of l.list) await deleteMod(session, x);
  ok('without a card: kept in the goggles, moved to the card once it is in');

  // a mod copied to the card by hand, as a folder and as a zip
  const card = join(dir, 'card/fpvos/mods');
  cpSync(join(src, 'modkit/examples/ten-rings'), join(card, 'ten-rings'), { recursive: true });
  writeFileSync(join(card, 'by-hand.zip'), (await packFiles(edited(rings, { id: 'by-hand', name: 'BY HAND' }))).zip);
  await step('restart');
  l = await list();
  assert.deepEqual(l.list.map((x) => [x.id, x.ok]).sort(), [['by-hand', true], ['ten-rings', true]]);
  for (const x of l.list) l = await deleteMod(session, x);
  assert.deepEqual([l.list, readdirSync(card).filter((f) => !f.startsWith('.'))], [[], []]);
  ok('copied to the card by hand, a folder and a zip: listed, played, taken off');

  // the zips given: each on, and all of them at once
  const given = process.argv.slice(2).flatMap((f) => (statSync(f).isDirectory() ? readdirSync(f).filter((x) => x.endsWith('.zip')).sort().map((x) => join(f, x)) : [f]));
  for (const f of given) {
    let packed;
    try { packed = await packZip(new Blob([readFileSync(f)])); } catch (e) { console.log(`      ${basename(f)}: not a mod: ${e.message}`); continue; }
    const seen = previewOf(packed, await list(), { file: basename(f) });
    if (seen.blocked) { console.log(`      ${basename(f)}: no button: ${seen.blocked}`); await assert.rejects(sendMod(session, packed.zip)); continue; }
    l = await sendMod(session, packed.zip);
    const x = of(l, packed.manifest.id);
    console.log(`      ${basename(f)}: ${x.name} ${x.version} ${x.ok ? 'ok' : `BAD: ${x.why}`}, ${packed.zip.length} bytes, ${Object.keys(await filesOfZip(packed.zip)).length} files`);
    assert.ok(x.ok);
    l = await chooseMod(session, x.id);
    assert.equal(l.now, x.id);
  }
  if (given.length) ok(`${given.length} zips given; ${l.list.length} mods on the goggles at once`);
  console.log(`all passed; ${largest} bytes the largest request, of 4000`);
} finally { p.stdin.end(); rmSync(dir, { recursive: true, force: true }); }
