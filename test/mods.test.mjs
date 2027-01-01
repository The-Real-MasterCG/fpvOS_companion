// Mods (mods/, fpvOS ModKit): packed from a zip or a repository, looked up, and put on a goggle, against
// the simulated unit's updater and a goggle's mods. Every mod, owner and commit here is made up, and
// no network is asked: a made-up GitHub answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { webcrypto } from 'node:crypto';
import { KINDS, MOST_BIN, MOST_COVER, MOST_FILE, MOST_MANIFEST, MOST_SCRIPT, MOST_SCRIPTS, coverFor, coverProblem, filesOfZip, fits, jpegSize, kept, kindOf, markOf, packFiles, packZip, readManifest, runsOn, sha256Of, zipOf } from '../mods/pack.js';
import * as sources from '../mods/sources.js';
import { patience, apiNewer, cannotRun, checkNewer, checkSource, compareVersions, fetchMod, fetchRelease, highestTag, parseAddress, readIndex, readRelease } from '../mods/sources.js';
import { MAX_REQUEST, chooseMod, deleteMod, homeRepo, fromFor, fromText, modsSupported, parseFrom, parseList, readList, sendMod } from '../mods/goggles.js';
import { NOT_APPROVED, PROGRAM_FROM_CATALOG, PROGRAM_NO_CATALOG, checkOf, otherOnes, previewOf, programWhy, sourceWords, unseenWhy } from '../mods/preview.js';
import { CATALOG, LEVELS, LEVEL_MEANS, approvedOf, fetchCatalog, listedAs, listedRepo, newerFor, offersFor, readCatalog, takenBack } from '../mods/catalog.js';
import { ModsGoggle, unzipSync } from './mods-goggle.mjs';
import { openSimulatedDevice } from './sim.mjs';
import { getProfile } from '../devices/index.js';

const te = new TextEncoder(), td = new TextDecoder();
const manifest = (id, more = {}) => JSON.stringify({ format: 1, kind: 'mode', id, name: 'HOVER TEST', version: '1.0.0', author: 'Nobody', engine: 'luau', api: '0.1', devices: ['soc:rk3568'], ...more });
const SCRIPT = 'local mode = {}\nfunction mode.show() hud.title("HOVER") end\nreturn mode\n';
const mod = (id, more, extra = {}) => ({ 'mod.json': te.encode(manifest(id, more)), 'main.luau': te.encode(SCRIPT), ...extra });
// text that does not pack small
const noise = (n, x = 1) => Uint8Array.from({ length: n }, () => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 16) % 64 + 48; });
async function goggle(mods, opts = {}) {
  const g = mods && new ModsGoggle(mods, opts);
  const { session } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'), { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO',
    config: `format: 1\ncanopy_left_big: voltage\n${mods ? 'pages: ar,courses,mods\n' : 'pages: ar\n'}`, mods: g });
  return { session, g };
}
// goggles that say which kinds of mod they take (the ones from before that: goggle(mods) alone)
const MODKIT = { takes: { 'ar-game': 'AR games' }, later: { theme: 'Themes' } };
const sha = (c) => c.repeat(40).slice(0, 40);

// A made-up GitHub, as far as a page can ask it (the notes on what a page can fetch say which calls those are).
// repos: { 'owner/repo': { head: its default branch, branches: { name: commit }, tags: { name: commit }, commits: { commit: { path: text } },
//   dist: { path: text or bytes }, the branch "dist" of a repository that makes releases (none: it has no such branch),
// Its answers: fetch, and asked: [{ host, path, accept }] of every request.
function github(repos, { refuse = null } = {}) {
  const asked = [];
  const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    asked.push({ host: u.host, path: decodeURIComponent(u.pathname) + u.search, accept: init.headers?.accept ?? '' });
    const no = refuse?.(u);
    if (no) return no;
    if (u.host === 'api.github.com') {
      const m = /^\/repos\/([^/]+\/[^/]+)\/(.+)$/.exec(decodeURIComponent(u.pathname)), r = repos[m?.[1]];
      if (!r) return json({ message: 'Not Found' }, 404);
      let x;
      if (m[2] === 'tags') return json(Object.entries(r.tags ?? {}).map(([name, commit]) => ({ name, commit: { sha: commit } })));
      if ((x = /^commits\/(.+)$/.exec(m[2]))) {
        if (!Object.keys(r.commits).length) return json({ message: 'Git Repository is empty.' }, 409);
        const ref = x[1], commit = ref === 'HEAD' ? r.branches[r.head] : ref.startsWith('tags/') ? r.tags?.[ref.slice(5)] : r.tags?.[ref] ?? r.branches?.[ref] ?? Object.keys(r.commits).find((c) => ref.length >= 7 && c.startsWith(ref));
        return commit ? new Response(commit) : json({ message: `No commit found for SHA: ${ref}` }, 422);
      }
      if ((x = /^git\/trees\/([0-9a-f]{40})$/.exec(m[2])) && r.commits[x[1]]) return json({ sha: x[1], truncated: !!r.large, tree: Object.entries(r.commits[x[1]]).map(([path, t]) => ({ path, type: 'blob', size: t.length })) });
      if ((x = /^compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(m[2])) && r.commits[x[1]] && r.commits[x[2]]) {
        const a = r.commits[x[1]], b = r.commits[x[2]];
        return json({ files: [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((f) => a[f] !== b[f]).map((filename) => ({ filename, status: !(filename in a) ? 'added' : !(filename in b) ? 'removed' : 'modified' })) });
      }
      return json({ message: 'Not Found' }, 404);
    }
    if (u.host === 'raw.githubusercontent.com') {
      const m = /^\/([^/]+\/[^/]+)\/([^/]+)\/(.+)$/.exec(decodeURIComponent(u.pathname)), r = repos[m?.[1]];
      const text = m?.[2] === 'dist' ? r?.dist?.[m[3]] : r?.commits[m[2]]?.[m[3]];   // (the branch "dist", else by a commit's id alone)
      return text == null ? new Response('', { status: 404 }) : new Response(text);
    }
    throw new TypeError('Failed to fetch');   // (a page may read no other host)
  };
  return { fetch, asked, api: () => asked.filter((a) => a.host === 'api.github.com').length, paths: () => asked.map((a) => `${a.host.split('.')[0]}${a.path.replace(/^(\/repos)?\/[^/]+\/[^/]+/, '')}`) };
}
// example-pilot/ten-rings: 1.0.0 at tag v1.0.0, 1.1.0 at v1.1.0 (and at main, one commit on), a work branch
const A = sha('a'), B = sha('b'), C = sha('c');
const tenRings = (version, more = {}) => ({ 'mod.json': manifest('ten-rings', { kind: 'ar-game', name: 'TEN RINGS', version, author: 'Example Pilot' }), 'main.luau': SCRIPT, 'README.md': '# Ten Rings', '.gitignore': 'x', 'shot.png': 'x', ...more });
const REPOS = () => ({ 'example-pilot/ten-rings': { head: 'main', branches: { main: C, 'work/next': C }, tags: { 'v1.0.0': A, 'v1.1.0': B, 'v1.10.0-rc1': C, nightly: C },
  commits: { [A]: tenRings('1.0.0'), [B]: tenRings('1.1.0', { 'main.luau': `${SCRIPT}-- faster rings\n`, 'rules.luau': 'return {}' }), [C]: tenRings('1.2.0', { 'rules.luau': 'return { rings = 10 }' }) } } });

test('what a mod keeps of a folder', () => {
  // (the kit's packer's rule: at the top mod.json, README.md, scripts, licences and its covers; below it assets/ and bin/; nothing else)
  for (const p of ['mod.json', 'main.luau', 'rules.luau', 'README.md', 'LICENSE', 'LICENSE-MIT.txt', 'assets/a.mesh', 'assets/deep/er/b.txt', 'cover.jpg', 'cover-world-1.jpg', 'cover_fire.luau', 'sounds.json', 'sounds/hit.wav']) assert.equal(kept(p), true, p);
  for (const p of ['.gitignore', '.github/x.yml', 'shots/a.txt', 'shot.png', '../x.luau', 'a//b', 'a/../b', 'x.zip', 'lib/rules.luau', 'AGENTS.md', 'notes.txt', 'readme.md', 'main.LUAU', 'Assets/a.mesh',
    'cover.png', 'cover.jpeg', 'art/cover.jpg', 'shot.jpg', 'hit.wav', 'sounds/hit.mp3', 'sounds/notes.txt', 'sounds/sounds.json']) assert.equal(kept(p), false, p);
});

test('mod.json, read for what the page shows; what is wrong is said', () => {
  assert.deepEqual(readManifest(manifest('hover-test', { licence: 'MIT' })), { kind: 'ar-game', id: 'hover-test', name: 'HOVER TEST', version: '1.0.0', author: 'Nobody', licence: 'MIT', devices: ['soc:rk3568'], api: '0.1', help: '', settings: [], engine: 'luau' });
  assert.throws(() => readManifest('{'), /mod\.json is not right/);
  assert.throws(() => readManifest(manifest('Bad Id')), /"id"/);
  assert.throws(() => readManifest(manifest('ok-id', { version: '1' })), /"version"/);
  assert.throws(() => readManifest(manifest('ok-id', { devices: [] })), /"devices"/);
  assert.equal(runsOn(['soc:rk3568'], 'caddx-ascent-vrx-pro', 'rk3568'), true);
  assert.equal(runsOn(['caddx-ascent-vrx-pro'], 'caddx-ascent-vrx-pro', 'rk3568'), true);
  assert.equal(runsOn(['soc:ar9311'], 'caddx-ascent-vrx-pro', 'rk3568'), false);
});

test('what the goggles are sure to refuse of mod.json is said here, before anything is sent: format, name, version, author, licence', async () => {
  // (the goggles' rules: kestrel-gnd armod/package.cpp. A text is so many bytes of UTF-8 at the most, with no control character.)
  const read = (more, text = (t) => t) => { try { readManifest(text(manifest('rule-test', more))); return ''; } catch (e) { return e.message; } };
  // "format": the number 1, and it has to be there
  assert.equal(read({ format: undefined }), 'mod.json: "format" is missing: write "format": 1.');
  assert.equal(read({ format: 2 }), 'mod.json: "format" 2 is one this Companion does not know. It may need a newer Companion.');
  for (const format of ['1', 1.5, true, null, [1]]) assert.equal(read({ format }), 'mod.json: "format" must be the number 1.', JSON.stringify(format));
  // "name": 24 bytes, which is fewer letters when they are not A-Z; no line break, no control character
  for (const name of ['A'.repeat(24), 'É'.repeat(12), '日'.repeat(8), '😀'.repeat(6), `  ${'A'.repeat(20)}  `, 'RULE\u0085TEST', 'RULE\u00a0TEST']) assert.equal(read({ name }), '', name);
  assert.equal(read({ name: 'A'.repeat(25) }), 'mod.json: "name" is over 24 characters.');
  assert.equal(read({ name: `  ${'A'.repeat(22)}  ` }), 'mod.json: "name" is over 24 characters.');   // (as it is written: the goggles cut nothing off)
  for (const name of ['É'.repeat(13), '日'.repeat(9), '😀'.repeat(7)]) assert.equal(read({ name }), 'mod.json: "name" is too long for the goggles: 24 characters at the most, and a letter outside A-Z counts as two or more.', name);
  for (const name of ['RULE\tTEST', 'RULE TEST\n', 'RULE\u007fTEST', 'RULE\u0000']) assert.equal(read({ name }), 'mod.json: "name" has a line break or a control character in it.', JSON.stringify(name));
  // "version": 16 characters
  assert.deepEqual([read({ version: '100000.200000.30' }), read({ version: '100000.200000.300' })], ['', 'mod.json: "version" is over 16 characters.']);
  // "author" and "licence": text when they are there, 48 bytes
  for (const key of ['author', 'licence']) {
    for (const fine of ['', 'A'.repeat(48), 'É'.repeat(24)]) assert.equal(read({ [key]: fine }), '', `${key} ${fine}`);
    assert.equal(read({ [key]: undefined }), '');
    assert.equal(read({ [key]: 'A'.repeat(49) }), `mod.json: "${key}" is over 48 characters.`);
    assert.equal(read({ [key]: 'É'.repeat(25) }), `mod.json: "${key}" is too long for the goggles: 48 characters at the most, and a letter outside A-Z counts as two or more.`);
    for (const no of [7, null, ['Nobody'], { a: 1 }]) assert.equal(read({ [key]: no }), `mod.json: "${key}" must be text in quotes.`, JSON.stringify(no));
    assert.equal(read({ [key]: 'No\nbody' }), `mod.json: "${key}" has a line break or a control character in it.`);
  }
  // (the goggles read "license" when there is no "licence", and only then)
  assert.deepEqual([read({ license: 'MIT' }), read({ license: 7 }), read({ license: 'L'.repeat(49) }), read({ licence: 'MIT', license: 7 }), read({ licence: 7, license: 'MIT' })],
    ['', 'mod.json: "license" must be text in quotes.', 'mod.json: "license" is over 48 characters.', '', 'mod.json: "licence" must be text in quotes.']);
  // such a mod is refused from a folder, from a zip and from a repository alike, and nothing of it is sent
  await assert.rejects(packFiles(mod('rule-test', { format: undefined })), /^Error: mod\.json: "format" is missing: write "format": 1\.$/);
  await assert.rejects(packZip(new Blob([await zipOf(mod('rule-test', { name: 'É'.repeat(20) }))])), /^Error: mod\.json: "name" is too long for the goggles/);
  const gh = github({ 'example-pilot/rule-test': { head: 'main', branches: { main: A }, tags: {}, commits: { [A]: { 'mod.json': manifest('rule-test', { author: 7 }), 'main.luau': SCRIPT } } } });
  await assert.rejects(fetchMod('example-pilot/rule-test', { fetch: gh.fetch }), /^Error: mod\.json: "author" must be text in quotes\.$/);
});

test('a mod with the id of a game that came with the goggles cannot go on: said on its card, as the goggles would say it after it was sent', async () => {
  const { session, g } = await goggle({}, MODKIT);   // (these made-up goggles come with POP-UP GATES)
  const l = await readList(session);
  assert.deepEqual(l.own.map((x) => x.id), ['popup-gates']);
  const packed = { ...await packFiles(mod('popup-gates', { name: 'MY GATES' })), from: null };
  const why = '"popup-gates" is the id of a game that came with the goggles: a mod needs one of its own.';
  assert.deepEqual([previewOf(packed, l).state, previewOf(packed, l).blocked], ['new', why]);
  await assert.rejects(sendMod(session, packed.zip), new RegExp(`^Error: ${why.replace(/[.]/g, '\\.')}$`));   // (the goggles' own word, had it been sent)
  assert.deepEqual(g.taken, []);
  // any other id goes on, and so does this one on goggles that have no such game
  assert.equal(previewOf({ ...await packFiles(mod('my-gates', { name: 'MY GATES' })), from: null }, l).blocked, '');
  assert.equal(previewOf(packed, parseList('api: 1.0\ntakes.ar-game: AR games\nown.ar-gates: 1.0.0\n')).blocked, '');
  assert.equal(previewOf(packed, null).blocked, '');
});

test('a newer one of a game that came with the goggles: from the catalog, in its place, and back again', async () => {
  const { session, g } = await goggle({}, { ...MODKIT, engines: ['luau', 'program'], updates: true });
  const sum = 'a'.repeat(64), cat = (release, more = {}) => readCatalog(JSON.stringify({ format: 1, mods: [{ repo: 'gehee/fpvOS_mod_ar_popup_gates', level: 'official', id: 'popup-gates', kind: 'ar-game', name: 'POP-UP GATES', releases: release, ...more }] }));
  const packed = await packFiles(mod('popup-gates', { name: 'POP-UP GATES', version: '1.1.0' })), sha256 = await sha256Of(packed.zip);
  const rel = (version, sha = sum, more = {}) => ({ version, tag: `v${version}`, zip: `v${version}/fpvos-mod.zip`, size: packed.zip.length, sha256: sha, api: '1.0', engine: 'luau', devices: ['soc:rk3568'], checked: true, attested: true, ...more });
  const from = { owner: 'gehee', repo: 'fpvOS_mod_ar_popup_gates', tag: 'v1.1.0', sha256 }, it = { ...packed, from };
  assert.deepEqual([homeRepo('popup-gates'), homeRepo('ar-gates'), homeRepo('snake')], ['gehee/fpvOS_mod_ar_popup_gates', 'gehee/fpvOS_mod_ar_gates', 'gehee/fpvOS_mod_ar_snake']);
  let l = await readList(session);
  assert.deepEqual([l.updates, l.own], [true, [{ id: 'popup-gates', name: 'POP-UP GATES', version: '1.0.0' }]]);
  // offered: ours and newer than the one that came; not somebody else's, not the same one, not to goggles that take no updates
  const catalog = cat([rel('1.1.0', sha256), rel('1.0.0')]), offer = (c, list = l) => { const o = offersFor(c, list)[0]; return [o.release?.version ?? null, o.state, o.why]; };
  assert.deepEqual(offer(catalog), ['1.1.0', 'newer', '']);
  assert.deepEqual(newerFor(catalog, l).map((n) => [n.id, n.was, n.release.version]), [['popup-gates', '1.0.0', '1.1.0']]);
  const none = [null, 'new', 'It came with these goggles already.'];
  assert.deepEqual([offer(cat([rel('1.0.0')])), offer(cat([rel('1.1.0')], { level: 'listed' })), offer(cat([rel('1.1.0')], { repo: 'somebody/fpvOS_mod_ar_popup_gates' })), offer(catalog, { ...l, updates: false })], [none, none, none, none]);
  assert.equal(offer(cat([rel('1.1.0', sum, { api: '1.99' })]))[0], null);
  // its card: only as the catalog's own, and the goggles say the same of a zip and of somebody else's
  const why = (p, facts = { listed: listedAs(catalog, p.from), catalog: 'read' }, list = l) => previewOf(p, list, facts).blocked;
  assert.equal(why(it), '');
  assert.deepEqual(previewOf(it, l, { listed: listedAs(catalog, from), catalog: 'read' }).rows.find(([k]) => k === 'On the goggles'), ['On the goggles', '1.0.0 → 1.1.0']);
  assert.match(why({ ...packed, from: null }), /a mod needs one of its own\.$/);
  assert.match(why({ ...packed, from: { ...from, owner: 'somebody' } }), /a mod needs one of its own\.$/);
  assert.match(why(it, {}), /from the catalog only, and it was not read yet\.$/);
  assert.match(why(it, { listed: null, catalog: 'read' }), /from the catalog only, and this is not in it\.$/);
  assert.match(why(it, undefined, { ...l, updates: false }), /once their fpvOS is updated\.$/);
  assert.match(why({ ...it, manifest: { ...it.manifest, version: '1.0.0' } }), /^These goggles came with 1\.0\.0 of POP-UP GATES already\.$/);
  await assert.rejects(sendMod(session, packed.zip), /a mod needs one of its own/);
  // on: no mod of the pilot's, but that game, updated
  l = await sendMod(session, packed.zip, { from });
  assert.deepEqual([l.list, l.own[0].version, l.own[0].included, l.own[0].update.version, l.own[0].update.ok, l.own[0].update.from], [[], '1.1.0', '1.0.0', '1.1.0', true, from]);
  assert.deepEqual(offer(catalog), ['1.1.0', 'on', '']);
  assert.deepEqual(offer(cat([rel('1.2.0'), rel('1.1.0', sha256)])), ['1.2.0', 'newer', '']);
  assert.equal(previewOf(it, l, { listed: listedAs(catalog, from), catalog: 'read' }).state, 'same');
  assert.deepEqual([takenBack(cat([], { withdrawn: ['1.1.0'] }), l), takenBack(catalog, l)], [['popup-gates'], []]);
  // off: as it came
  l = await deleteMod(session, { id: 'popup-gates', mark: l.own[0].update.mark });
  assert.deepEqual([l.list, l.own, g.mods], [[], [{ id: 'popup-gates', name: 'POP-UP GATES', version: '1.0.0' }], {}]);
  // one the goggles do not use: the game is the one that came, and why is said; somebody's zip on the card under that id is a mod of the list
  const text = (f) => parseList(`api: 1.0\nupdates: own\nown.snake: 1.2.0\nname.snake: SNAKE\nmod.snake: 1.1.0 0123abcd bad\nwhy.snake: NOT NEEDED ANY MORE\n${f}`);
  const old = text(`from.snake: github:gehee/fpvOS_mod_ar_snake@v1.1.0 sha256:${sum}\n`);
  assert.deepEqual([old.list.length, old.own[0].version, old.own[0].included, old.own[0].update.ok, old.own[0].update.why], [0, '1.2.0', '1.2.0', false, 'NOT NEEDED ANY MORE']);
  assert.deepEqual([text('').list.map((x) => x.id), text('').own[0].update], [['snake'], undefined]);
});

test('updated with all the others, its card not seen: only the same mod by the same maker, and no new program', () => {
  const packed = (more = {}) => ({ manifest: { id: 'sky-loops', name: 'SKY LOOPS', author: 'Example Pilot', version: '1.1.0', engine: 'luau', ...more } });
  const was = { id: 'sky-loops', name: 'SKY LOOPS', by: 'Example Pilot', version: '1.0.0', mark: '0123abcd' };
  const cat = (engine) => ({ id: 'sky-loops', releases: [{ version: '1.1.0', engine: 'program' }, ...(engine ? [{ version: '1.0.0', engine }] : [])] });
  assert.equal(unseenWhy(packed(), was, cat('luau')), '');
  assert.equal(unseenWhy(packed({ id: 'other', name: 'OTHER' }), was, cat('luau')), 'its release holds another mod (OTHER)');
  assert.equal(unseenWhy(packed({ author: 'Somebody' }), was, cat('luau')), 'it is by Somebody now, not by Example Pilot');
  assert.equal(unseenWhy(packed({ author: undefined }), was, cat('luau')), 'it is by nobody named now, not by Example Pilot');
  assert.equal(unseenWhy(packed({ name: 'SKY HOOPS' }), was, cat('luau')), 'it is called SKY HOOPS now');
  // a program: only when the version on the goggles is known to have been one
  assert.deepEqual(['program', 'luau', ''].map((e) => unseenWhy(packed({ engine: 'program' }), was, cat(e))), ['', 'it has a program of its own now', 'it has a program of its own now']);
  // a game that came with the goggles, updated before or not
  assert.equal(unseenWhy(packed(), { id: 'sky-loops', name: 'SKY LOOPS', version: '1.0.0' }, cat('luau')), '');
  assert.equal(unseenWhy(packed({ id: 'other' }), { id: 'sky-loops', name: 'SKY LOOPS', version: '1.0.0' }, cat('luau')), 'its release holds another mod (SKY LOOPS)');
});

test('packed from a folder, from its zip, and from a repository’s zip: the same mod', async () => {
  const a = await packFiles(mod('hover-test', {}, { 'README.md': te.encode('# Hover'), '.gitignore': te.encode('x'), 'shots/one.png': new Uint8Array(900) }));
  assert.deepEqual(a.files, ['mod.json', 'main.luau', 'README.md']);
  assert.deepEqual(a.left.sort(), ['.gitignore', 'shots/one.png']);
  const back = unzipSync(a.zip);
  assert.equal(td.decode(back['main.luau']), SCRIPT); assert.equal(JSON.parse(td.decode(back['mod.json'])).id, 'hover-test');
  // a repository's "Download ZIP": one folder round all of it
  const repo = await zipOf(Object.fromEntries(Object.entries(mod('hover-test', {}, { 'README.md': te.encode('# Hover'), '.gitignore': te.encode('x') })).map(([k, v]) => [`hover-test-main/${k}`, v])));
  const b = await packZip(new Blob([repo]));
  assert.deepEqual(b.zip, a.zip);
  assert.deepEqual((await packZip(new Blob([a.zip]))).zip, a.zip);
  await assert.rejects(packZip(new Blob([te.encode('not a zip at all, whatever its name')])), /not a zip/);
  await assert.rejects(packFiles({ 'main.luau': te.encode(SCRIPT) }), /no mod\.json/);
  await assert.rejects(packFiles({ 'a/ten-rings.zip': new Uint8Array(9), 'b.zip': new Uint8Array(9) }), /but 2 other zips: unpack it/);
  await assert.rejects(packFiles({ 'mod.json': te.encode(manifest('hover-test')) }), /no main\.luau/);
  await assert.rejects(packFiles(mod('hover-test', { engine: 'native' })), /"engine"/);
});

test('a mod’s kind: an AR game (also "mode", and none said), a theme, and one not known here', async () => {
  assert.deepEqual(Object.keys(KINDS), ['ar-game', 'theme']);
  assert.deepEqual([KINDS['ar-game'], KINDS.theme], [{ name: 'AR games', one: 'AR game' }, { name: 'Themes', one: 'theme' }]);
  assert.deepEqual([kindOf(undefined), kindOf('mode'), kindOf('ar-game'), kindOf('theme'), kindOf('sound-pack')], ['ar-game', 'ar-game', 'ar-game', 'theme', 'sound-pack']);
  for (const kind of ['ar-game', 'mode', undefined]) {
    const got = await packFiles(mod('hover-test', { kind }));
    assert.equal(got.manifest.kind, 'ar-game', String(kind)); assert.deepEqual(got.files, ['mod.json', 'main.luau']);
  }
  // a theme runs no code: no script, no "engine"
  const theme = (more = {}, extra = {}) => ({ 'mod.json': te.encode(JSON.stringify({ format: 1, kind: 'theme', id: 'night-ink', name: 'NIGHT INK', version: '1.0.0', author: 'Nobody', licence: 'MIT', devices: ['soc:rk3568'], ...more })),
    'assets/theme.css': te.encode(':root { --ink: #101418 }'), 'README.md': te.encode('# Night Ink'), ...extra });
  const t = await packFiles(theme());
  assert.equal(t.manifest.kind, 'theme'); assert.equal(t.manifest.engine, null); assert.deepEqual(t.files, ['mod.json', 'README.md', 'assets/theme.css']);
  assert.deepEqual(Object.keys(unzipSync(t.zip)), ['mod.json', 'README.md', 'assets/theme.css']);
  await assert.rejects(packFiles(theme({}, { 'main.luau': te.encode(SCRIPT) })), /^Error: A theme runs no code: this one has a script in it \(main\.luau\)\.$/);
  await assert.rejects(packFiles(theme({}, { 'assets/helper.luau': te.encode('return {}') })), /^Error: A theme runs no code: this one has a script in it \(assets\/helper\.luau\)\.$/);
  await assert.rejects(packFiles(theme({ engine: 'luau' })), /^Error: A theme runs no code: its mod\.json must have no "engine"\.$/);
  await assert.rejects(packFiles(mod('hover-test', { kind: 'sound-pack' })), /^Error: This is a mod of a kind this Companion does not know \("sound-pack"\)\. It may need a newer Companion\.$/);
});

// A JPEG as far as its head: its size, in a frame of this kind, after a part to be read past.
const jpeg = (w, h, { bytes = 300, frame = 0xc0 } = {}) => { const d = new Uint8Array(bytes); d.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xff, frame, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3]); return d; };
test('its pictures: kept by the goggles’ rules, and one they cannot show is left out and said, never the mod', async () => {
  assert.deepEqual([jpegSize(jpeg(1280, 720)), jpegSize(jpeg(320, 180, { frame: 0xc2 })), jpegSize(jpeg(320, 180, { frame: 0xc3 })), jpegSize(te.encode('no picture at all')), jpegSize(jpeg(0, 9)), jpegSize(new Uint8Array([0xff, 0xd8]))],
    [[1280, 720], [320, 180], null, null, null, null]);
  assert.deepEqual(['cover.jpg', 'cover-world-1.jpg'].map((n) => coverProblem(n, jpeg(1280, 720, { bytes: MOST_COVER }))), ['', '']);
  const got = await packFiles(mod('hover-test', { settings: [{ id: 'world', kind: 'choice', choices: ['A', 'B'], default: 1 }] }, { 'cover.jpg': jpeg(1280, 720), 'cover-world-1.jpg': jpeg(640, 360), 'cover-world-0.jpg': jpeg(1281, 720),
    'cover-world-2.jpg': jpeg(1280, 720, { bytes: MOST_COVER + 1 }), 'cover-world-3.jpg': te.encode('not one'), 'cover.png': te.encode('x'), 'shot.jpg': jpeg(640, 360) }));
  assert.deepEqual(got.files, ['mod.json', 'main.luau', 'cover-world-1.jpg', 'cover.jpg']);
  assert.deepEqual(Object.keys(got.covers), ['cover-world-1.jpg', 'cover.jpg']);
  assert.deepEqual(got.notes, ['“cover-world-0.jpg” is not shown: it is 1281 x 720: from 320 x 180 to 1280 x 720.', '“cover-world-2.jpg” is not shown: it is over 400 KB.',
    '“cover-world-3.jpg” is not shown: it is not a JPEG the goggles can read.', '“cover.png” is not shown: a cover is a JPEG named cover.jpg.']);
  assert.deepEqual(unzipSync(got.zip)['cover.jpg'], jpeg(1280, 720));
  assert.equal(got.mark, markOf(unzipSync(got.zip)));
  const p = previewOf({ ...got, from: null }, null);
  assert.deepEqual([p.cover, p.notes.length - 1, p.rows.find(([k]) => k === 'Picture')[1]], ['cover-world-1.jpg', 4, '640 x 360, 1 KB; 1 for its options']);
  // from a zip and from a repository: the same; there, one that cannot be shown is not even read
  assert.equal((await packZip(new Blob([await zipOf(mod('hover-test', {}, { 'cover.jpg': jpeg(1280, 720, { bytes: MOST_COVER }) }))]))).files.includes('cover.jpg'), true);
  const gh = github({ 'example-pilot/ten-rings': { head: 'main', branches: { main: A }, tags: { 'v1.0.0': A }, commits: { [A]: tenRings('1.0.0', { 'cover.png': 'x', 'cover-size-1.jpg': 'x'.repeat(MOST_COVER + 1) }) } } });
  const r = await fetchMod('example-pilot/ten-rings', { fetch: gh.fetch });
  assert.deepEqual([r.notes.length, r.files], [2, ['mod.json', 'main.luau', 'README.md']]);
  assert.ok(!gh.asked.some((a) => /cover/.test(a.path)));
});

test('which picture: the one of an option’s value while that option counts, else the mod’s', () => {
  const settings = [{ id: 'world', def: 0, when: null }, { id: 'time', def: 1, when: { id: 'world', is: [1, 2] } }], all = ['cover.jpg', 'cover-world-1.jpg', 'cover-time-1.jpg'];
  assert.deepEqual([{}, { world: '1' }, { world: '2' }, { world: '2', time: '0' }].map((v) => coverFor(all, settings, v)), ['cover.jpg', 'cover-world-1.jpg', 'cover-time-1.jpg', 'cover.jpg']);
  assert.deepEqual([coverFor([], settings), coverFor(['cover-world-1.jpg'], settings)], ['', '']);
});

test('a mod that is too large to go over USB is said on its card, before anything is sent', async () => {
  const large = await packFiles(mod('hover-test', {}, { 'assets/data.bytes': Uint8Array.from(noise(1200000), (x, i) => x ^ (i * 7919 >> 5) & 255) })), l = parseList('most: 524288\n');
  assert.ok(large.zip.length > l.most);
  assert.match(previewOf({ ...large, from: null }, l).blocked, /^HOVER TEST is 1\.1 MB, and these goggles take 512 KB at the most over USB\. Put its zip in the folder fpvos\/mods on the goggles’ SD card, or update their fpvOS\.$/);
  // goggles that take 32 MB onto an SD card, and have none in: said that a card is what is missing
  const none = parseList(`api: 2.0\nmost: ${4 << 20}\nkeeps: goggles\n`), five = { ...large, from: null, zip: new Uint8Array(5 << 20), manifest: { ...large.manifest, api: '2.0' } };
  assert.equal(previewOf(five, none).blocked, 'HOVER TEST is 5 MB, so it needs an SD card in the goggles: without one they take 4 MB at the most. Put a card in, then press Read again.');
  assert.equal(previewOf(five, parseList(`api: 2.0\nmost: ${32 << 20}\nkeeps: card\n`)).blocked, '');
});

test('a mod’s mark: the same for the same files in any order, as the goggles work it out', async () => {
  const one = { 'mod.json': te.encode('{}'), 'main.luau': te.encode('x') }, other = { 'main.luau': te.encode('x'), 'mod.json': te.encode('{}') };
  assert.equal(markOf(one), markOf(other)); assert.equal(markOf(one), markOf(one));
  assert.equal(markOf(one), 'a92ccf11');   // (c = crc32(name) ^ rotl(c, 1), then crc32(data) ^ rotl(c, 1), names in byte order: worked out twice, here and outside this code)
  assert.match(markOf({}), /^0{8}$/);
  assert.notEqual(markOf({ ...one, 'main.luau': te.encode('y') }), markOf(one));
  assert.notEqual(markOf({ 'mod.json': te.encode('{}'), 'main.lua': te.encode('x') }), markOf(one));
  // names in the order of their bytes, not a dictionary's: "Z" is before "a"
  assert.notEqual(markOf({ a: te.encode('1'), Z: te.encode('2') }), markOf({ a: te.encode('2'), Z: te.encode('1') }));
  // what packFiles says is the mark of what is in its zip; a goggle that took the zip says the same
  const packed = await packFiles(mod('hover-test', {}, { 'data.luau': noise(3000), 'README.md': te.encode('# Hover\n'.repeat(40)), '.gitignore': te.encode('x') }));
  assert.equal(packed.mark, markOf(unzipSync(packed.zip)));
  const { session, g } = await goggle({});
  const l = await sendMod(session, packed.zip);
  assert.equal(l.list[0].mark, packed.mark);
  assert.deepEqual(g.unpacked(packed.zip), unzipSync(packed.zip));   // (the made-up goggle unpacks by itself, as node:zlib does)
});

test('an address: a repository, a tag, branch or commit of it, a folder of it, a zip', () => {
  const at = (ref = '', path = '', repo = 'ten-rings') => ({ kind: 'github', owner: 'example-pilot', repo, ref, path });
  assert.deepEqual(parseAddress('example-pilot/ten-rings'), at());
  assert.deepEqual(parseAddress(' example-pilot/ten-rings '), at());
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings'), at());
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings/'), at());
  assert.deepEqual(parseAddress('github.com/example-pilot/ten-rings.git'), at());
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings?tab=readme-ov-file#how'), at());
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings/releases'), at());
  assert.deepEqual(parseAddress('example-pilot/ten-rings@v1.2.0'), at('v1.2.0'));
  assert.deepEqual(parseAddress('example-pilot/ten-rings@work/next'), at('work/next'));
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings/tree/main'), at('main'));
  assert.deepEqual(parseAddress('https://github.com/example-pilot/mods/tree/v2/games/hover/'), at('v2', 'games/hover', 'mods'));
  assert.deepEqual(parseAddress('https://github.com/example-pilot/mods/blob/main/games/hover/mod.json'), at('main', 'games/hover', 'mods'));
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings/blob/main/README.md'), at('main'));
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings/releases/tag/v1.2.0'), at('v1.2.0'));
  assert.deepEqual(parseAddress(`https://github.com/example-pilot/ten-rings/commit/${A}`), at(A));
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings/commit/ABCDEF1'), at('abcdef1'));
  // GitHub's own zips, which a page may not read: taken as the repository they are of
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings/archive/refs/heads/main.zip'), at('main'));
  assert.deepEqual(parseAddress('https://github.com/example-pilot/ten-rings/archive/refs/tags/v1.2.0.zip'), at('v1.2.0'));
  assert.deepEqual(parseAddress('https://git.example.org/someone/hover/archive/main.zip'), { kind: 'zip', url: 'https://git.example.org/someone/hover/archive/main.zip' });
  assert.equal(parseAddress('http://plain.example.org/x.zip'), null);   // (not over https)
  assert.equal(parseAddress('https://github.com/example-pilot/ten-rings/issues/4'), null);
  assert.equal(parseAddress('ten rings'), null);
});

test('with no tag or branch asked for: the highest version tag, as numbers', () => {
  const tags = (...names) => names.map((name, i) => ({ name, commit: { sha: sha('0123456789abcdef'[i]) } }));
  assert.equal(highestTag(tags('v1.2.0', 'v1.10.0', 'v1.9.3')).name, 'v1.10.0');
  assert.equal(highestTag(tags('1.2.0', 'v1.1.9', '0.9.0')).name, '1.2.0');
  assert.equal(highestTag(tags('v2.0.0', 'v10.0.0', 'v9.9.9')).name, 'v10.0.0');
  assert.equal(highestTag(tags('nightly', 'v1.0', 'v1.0.0-rc1', 'release-3', 'v0.1.0')).name, 'v0.1.0');   // (only three numbers are a version)
  assert.equal(highestTag(tags('nightly', 'latest')), null);
  assert.equal(highestTag([]), null); assert.equal(highestTag({ message: 'x' }), null);
  assert.equal(highestTag([{ name: 'v1.0.0', commit: { sha: 'not a commit' } }]), null);
  assert.ok(compareVersions('1.10.0', '1.9.0') > 0 && compareVersions('v1.0.0', '1.0.0') === 0 && compareVersions('0.9.9', '1.0.0') < 0);
});

test('read from a repository at one commit: the tag or branch is turned into a commit once, then all is asked by that commit', async () => {
  const gh = github(REPOS());
  // no tag or branch given: the highest version tag (v1.1.0; "v1.10.0-rc1" and "nightly" are no versions)
  let got = await fetchMod('https://github.com/example-pilot/ten-rings', { fetch: gh.fetch });
  assert.deepEqual(got.from, { owner: 'example-pilot', repo: 'ten-rings', commit: B, ref: 'v1.1.0' });
  assert.equal(got.manifest.version, '1.1.0'); assert.deepEqual(got.files, ['mod.json', 'main.luau', 'README.md', 'rules.luau']);
  assert.equal(got.mark, markOf(unzipSync(got.zip)));
  // (the repository's list of releases is asked for first: this one has none, so it is read file by file)
  const all = gh.asked.map((a) => `${a.host}${a.path}`);
  assert.deepEqual([...all.slice(0, 3), ...all.slice(3).sort()], ['raw.githubusercontent.com/example-pilot/ten-rings/dist/index.json', 'api.github.com/repos/example-pilot/ten-rings/tags?per_page=100', `api.github.com/repos/example-pilot/ten-rings/git/trees/${B}?recursive=1`,
    ...['README.md', 'main.luau', 'mod.json', 'rules.luau'].map((f) => `raw.githubusercontent.com/example-pilot/ten-rings/${B}/${f}`)]);   // (what a mod does not keep is not asked for)
  assert.deepEqual([got.apiCalls, gh.api()], [2, 2]);
  // every way of naming what to read: what it is read at, the tag or branch kept, and what GitHub was asked
  const ways = [
    ['example-pilot/ten-rings@v1.0.0', A, 'v1.0.0', 2, '1.0.0'],
    ['https://github.com/example-pilot/ten-rings/releases/tag/v1.0.0', A, 'v1.0.0', 2, '1.0.0'],
    ['https://github.com/example-pilot/ten-rings/tree/main', C, 'main', 2, '1.2.0'],
    ['example-pilot/ten-rings@work/next', C, 'work/next', 2, '1.2.0'],
    [`https://github.com/example-pilot/ten-rings/commit/${A}`, A, '', 1, '1.0.0'],   // a whole commit id: nothing to turn into one
    ['https://github.com/example-pilot/ten-rings/commit/aaaaaaa', A, '', 2, '1.0.0'],
  ];
  for (const [address, commit, ref, calls, version] of ways) {
    const g2 = github(REPOS());
    got = await fetchMod(address, { fetch: g2.fetch });
    assert.deepEqual([got.from.commit, got.from.ref, got.apiCalls, g2.api(), got.manifest.version], [commit, ref, calls, calls, version], address);
    assert.ok(g2.asked.every((a) => ['api.github.com', 'raw.githubusercontent.com'].includes(a.host)), address);
    // the list of files and each file: by the commit's id, never by a name that can move
    const pinned = g2.asked.filter((a) => (a.host === 'raw.githubusercontent.com' && !a.path.endsWith('/dist/index.json')) || a.path.includes('/git/trees/'));
    assert.equal(g2.asked.some((a) => a.path.endsWith('/dist/index.json')), calls !== 1, address);   // (a whole commit id names no release: the list of them is not asked for)
    assert.ok(pinned.length >= 4 && pinned.every((a) => a.path.includes(`/${commit}`)), `${address}: ${JSON.stringify(pinned)}`);
    assert.deepEqual(g2.asked.filter((a) => /\/commits\//.test(a.path)).map((a) => a.accept), calls === 2 ? ['application/vnd.github.sha'] : []);
  }
  // a repository with no version tag: its default branch, three questions
  const plain = REPOS(); plain['example-pilot/ten-rings'].tags = { nightly: A };
  const g3 = github(plain);
  got = await fetchMod('example-pilot/ten-rings', { fetch: g3.fetch });
  assert.deepEqual([got.from.commit, got.from.ref, got.apiCalls], [C, '', 3]);
  assert.deepEqual(g3.asked.filter((a) => a.host === 'api.github.com').map((a) => a.path.replace('/repos/example-pilot/ten-rings/', '')), ['tags?per_page=100', 'commits/HEAD', `git/trees/${C}?recursive=1`]);
  // a mod in a folder of a repository of several
  const many = { 'example-pilot/mods': { head: 'main', branches: { main: A }, tags: {}, commits: { [A]: { 'README.md': '# many', 'games/hover/mod.json': manifest('hover-test'), 'games/hover/main.luau': SCRIPT,
    'games/hover/rules.luau': 'return {}', 'games/hover/shot.png': 'x', 'games/other/mod.json': manifest('other'), 'games/other/main.luau': SCRIPT } } } };
  const g4 = github(many);
  got = await fetchMod('https://github.com/example-pilot/mods/tree/main/games/hover', { fetch: g4.fetch });
  assert.equal(got.manifest.id, 'hover-test'); assert.deepEqual(got.files, ['mod.json', 'main.luau', 'rules.luau']);
  assert.deepEqual(g4.asked.filter((a) => a.host === 'raw.githubusercontent.com').map((a) => a.path).sort(), ['main.luau', 'mod.json', 'rules.luau'].map((f) => `/example-pilot/mods/${A}/games/hover/${f}`));
  // a zip's address: no repository, nothing kept of where
  const zip = await zipOf(mod('hover-test'));
  const z = await fetchMod('https://git.example.org/x/archive/main.zip', { fetch: async () => new Response(zip) });
  assert.equal(z.manifest.id, 'hover-test'); assert.equal(z.from, null); assert.equal(z.apiCalls, 0);
});

test('what cannot be read from GitHub is said in plain words', async () => {
  const gh = github(REPOS());
  const read = (address, g = gh) => fetchMod(address, { fetch: g.fetch, now: () => 1_000_000_000_000 });
  await assert.rejects(read('example-pilot/nothing'), /^Error: There is no repository example-pilot\/nothing on GitHub, or it is private: a private one cannot be read from here\.$/);
  await assert.rejects(read('example-pilot/nothing@v1.0.0'), /no repository example-pilot\/nothing on GitHub, or it is private/);
  await assert.rejects(read('example-pilot/ten-rings@v9.9.9'), /^Error: There is no “v9\.9\.9” in example-pilot\/ten-rings: no tag, branch or commit of that name\.$/);
  await assert.rejects(read(`https://github.com/example-pilot/ten-rings/commit/${sha('f')}`), /^Error: There is no such commit in example-pilot\/ten-rings, or no such repository/);
  const bare = { 'example-pilot/notes': { head: 'main', branches: { main: A }, tags: {}, commits: { [A]: { 'README.md': '# notes' } } }, 'example-pilot/empty': { head: 'main', branches: {}, tags: {}, commits: {} },
    'example-pilot/huge': { head: 'main', branches: { main: A }, tags: {}, large: true, commits: { [A]: { 'mod.json': manifest('huge') } } } };
  await assert.rejects(read('example-pilot/notes', github(bare)), /^Error: There is no mod\.json in example-pilot\/notes: a mod is a folder with mod\.json at its top\.$/);
  await assert.rejects(read('https://github.com/example-pilot/notes/tree/main/games', github(bare)), /no mod\.json in example-pilot\/notes, under games:/);
  await assert.rejects(read('example-pilot/empty', github(bare)), /^Error: The repository example-pilot\/empty is empty\.$/);
  await assert.rejects(read('example-pilot/huge', github(bare)), /too large to read from here\. Download the mod as a zip/);
  // the 60 questions an hour: when to try again, from what GitHub says
  const limit = (headers) => github(REPOS(), { refuse: (u) => u.host === 'api.github.com' && new Response('{"message":"API rate limit exceeded"}', { status: 403, headers }) });
  await assert.rejects(read('example-pilot/ten-rings', limit({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(1_000_000_000 + 11 * 60 + 5) })),
    /^Error: GitHub answers only so many questions an hour from one network, and they are used up\. Try again in about 12 minutes, or download the mod as a zip from GitHub and choose that file\.$/);
  await assert.rejects(read('example-pilot/ten-rings', limit({ 'retry-after': '45' })), /Try again in about 1 minute, or/);
  await assert.rejects(read('example-pilot/ten-rings', github(REPOS(), { refuse: (u) => u.host === 'api.github.com' && new Response('', { status: 429 }) })), /used up\. Try again later, or/);
  await assert.rejects(read('example-pilot/ten-rings', limit({})), /^Error: GitHub does not let example-pilot\/ten-rings be read from here \(403\)\.$/);
  // a file that went missing, no way to GitHub at all, and what is no address
  await assert.rejects(read('example-pilot/ten-rings', github(REPOS(), { refuse: (u) => u.pathname.endsWith('/main.luau') && new Response('', { status: 404 }) })), /^Error: A file of it could not be read \(main\.luau\)\.$/);
  await assert.rejects(fetchMod('example-pilot/ten-rings', { fetch: async () => { throw new TypeError('Failed to fetch'); } }), /Download the mod as a zip/);
  await assert.rejects(read('nothing here'), /not an address/);
  await assert.rejects(fetchMod('https://git.example.org/x/gone.zip', { fetch: async () => new Response('', { status: 404 }) }), /^Error: There is no zip at that address\.$/);
  // what is read is still checked as a mod: a theme with a script in it
  const theme = { 'example-pilot/night-ink': { head: 'main', branches: { main: A }, tags: {}, commits: { [A]: { 'mod.json': JSON.stringify({ format: 1, kind: 'theme', id: 'night-ink', name: 'NIGHT INK', version: '1.0.0', devices: ['soc:rk3568'] }), 'paint.luau': 'x' } } } };
  await assert.rejects(read('example-pilot/night-ink', github(theme)), /A theme runs no code: this one has a script in it \(paint\.luau\)\./);
});

test('a repository that is too much to be a mod is refused by its list of files, before any file is read', async () => {
  // (a file said to be this large, never made: the made-up GitHub's list of files says its size)
  const said = (size) => ({ length: size });
  const one = (files) => github({ 'example-pilot/big-mod': { head: 'main', branches: { main: A }, tags: {}, commits: { [A]: files } } });
  const read = (gh, more = {}) => fetchMod('example-pilot/big-mod@main', { fetch: gh.fetch, ...more });
  const raws = (gh) => gh.asked.filter((a) => a.host === 'raw.githubusercontent.com' && !a.path.endsWith('/dist/index.json')).map((a) => a.path.replace(`/example-pilot/big-mod/${A}/`, ''));
  const base = { 'mod.json': manifest('big-mod', { kind: 'ar-game' }), 'main.luau': SCRIPT };
  // 33 files of 2 MB, each one a mod may have: 66 MB together. Not one is downloaded.
  let gh = one({ ...base, ...Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`assets/a${i}.mesh`, said(MOST_FILE)])) });
  await assert.rejects(read(gh), /^Error: Its files are over 64 MB together: too much for a mod\.$/);
  assert.deepEqual(raws(gh), []);
  // pictures that cannot be shown are named on the card and not read: no room is made for each of them, and a repository of hundreds is no mod
  const pictures = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`cover-${i}.png`, said(MOST_COVER + 1000)]));
  gh = one({ ...base, ...pictures(201) });
  await assert.rejects(read(gh), /^Error: That repository has too many files to be a mod\.$/);
  assert.deepEqual(raws(gh), []);
  gh = one({ ...base, ...pictures(199), 'cover.jpg': said(MOST_COVER + 1) });
  const Real = globalThis.Uint8Array;
  let made = 0;
  globalThis.Uint8Array = new Proxy(Real, { construct(target, args, newTarget) { if (typeof args[0] === 'number') made += args[0]; return Reflect.construct(target, args, newTarget); } });
  let got;
  try { got = await read(gh); } finally { globalThis.Uint8Array = Real; }
  assert.ok(made < 2 * MOST_COVER, `${made} bytes of arrays were made for 200 pictures that are not read`);
  assert.deepEqual([got.files, got.notes.length, got.notes[0], got.left.length], [['mod.json', 'main.luau'], 200, '“cover-0.png” is not shown: a cover is a JPEG named cover.jpg.', 200]);
  assert.ok(got.notes.includes('“cover.jpg” is not shown: it is over 400 KB.'));
  assert.deepEqual(raws(gh).sort(), ['main.luau', 'mod.json']);
  // a repository of several mods, one asked for by its id: a mod.json over 32 KB is no mod's, and is not read to find out
  gh = one({ 'huge/mod.json': said(50 << 20), 'games/big/mod.json': base['mod.json'], 'games/big/main.luau': SCRIPT });
  got = await read(gh, { id: 'big-mod' });
  assert.equal(got.manifest.id, 'big-mod');
  assert.deepEqual(raws(gh).sort(), ['games/big/main.luau', 'games/big/mod.json']);
  gh = one({ 'a/mod.json': said(MOST_MANIFEST + 1), 'b/mod.json': said(50 << 20) });
  await assert.rejects(read(gh, { id: 'big-mod' }), /^Error: example-pilot\/big-mod has no mod “big-mod” in it now\.$/);
  assert.deepEqual(raws(gh), []);
});

test('a zip’s address: refused by the size it says before any of it is read, and never read past the most a zip may be', async () => {
  // a body of 1 MiB pieces, as many as are asked for: how many were, and whether the rest was let go
  const body = (pieces) => {
    const st = { read: 0, cancelled: false };
    st.stream = new ReadableStream({ pull(c) { if (st.read >= pieces) c.close(); else { st.read++; c.enqueue(new Uint8Array(1 << 20)); } }, cancel() { st.cancelled = true; } }, { highWaterMark: 0 });
    return st;
  };
  const LARGE = /^Error: That zip is too large to be a mod\.$/;
  // it says 5 GB: not a byte of it is read
  let b = body(64);
  await assert.rejects(fetchMod('https://git.example.org/x/big.zip', { fetch: async () => new Response(b.stream, { headers: { 'content-length': String(5 * 2 ** 30) } }) }), LARGE);
  assert.deepEqual([b.read, b.cancelled], [0, true]);
  // it says nothing of its size, or too little: read to the most one may be (64 MiB), and the rest let go
  for (const headers of [{}, { 'content-length': '1000' }]) {
    b = body(4096);
    await assert.rejects(fetchMod('https://git.example.org/x/big.zip', { fetch: async () => new Response(b.stream, { headers }) }), LARGE);
    assert.ok(b.read <= 66 && b.cancelled, `${b.read} MiB were read`);
  }
  // a mod's zip that comes in pieces is read whole, as before
  const zip = await zipOf(mod('hover-test', {}, { 'assets/a.mesh': noise(300000) }));
  const got = await fetchMod('https://git.example.org/x/hover.zip', { fetch: async () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < zip.length; i += 4096) c.enqueue(zip.subarray(i, i + 4096)); c.close(); } }), { headers: { 'content-length': String(zip.length) } }) });
  assert.deepEqual([got.manifest.id, got.zip], ['hover-test', zip]);
  // a release's file on the branch "dist" that is more than it says: not read past the most either
  const { repo } = await released('ten-rings', 'TEN RINGS', [['1.0.0']]);
  b = body(4096);
  const gh = github({ 'example-pilot/ten-rings': repo }, { refuse: (u) => u.pathname.endsWith('/dist/index.json') && new Response(b.stream) });
  await assert.rejects(fetchMod('example-pilot/ten-rings', { fetch: gh.fetch }), /^Error: A file of example-pilot\/ten-rings’s releases is too large \(index\.json\)\.$/);
  assert.ok(b.read <= 3 && b.cancelled, `${b.read} MiB were read`);
});

test('every request is given up after a while: a server that stops answering does not leave the page waiting', async () => {
  // each request carries a time limit
  const seen = [], gh = github(REPOS());
  const noting = (url, init) => { seen.push(init?.signal instanceof AbortSignal); return gh.fetch(url, init); };
  await fetchMod('example-pilot/ten-rings', { fetch: noting });
  await fetchMod('https://git.example.org/x/a.zip', { fetch: async (url, init) => { seen.push(init?.signal instanceof AbortSignal); return new Response(await zipOf(mod('hover-test'))); } });
  await fetchCatalog({ fetch: async (url, init) => { seen.push(init?.signal instanceof AbortSignal); return new Response(JSON.stringify({ format: 1, mods: [] })); } });
  assert.ok(seen.length >= 8 && seen.every(Boolean), JSON.stringify(seen));
  // (the limit made short here) one that never answers, and one that stops half way through what it sends: said in plain words
  patience.ms = 30;
  const awake = setInterval(() => {}, 1000);   // (Node does not wait for an AbortSignal's time limit: with nothing else to do it ends, and every test after this one is cancelled)
  try {
    const never = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    const stalls = async (url, init) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(100)); init.signal.addEventListener('abort', () => c.error(init.signal.reason)); } }));
    const NOT_READ = /^Error: It could not be read from here\. Download the mod as a zip and choose that file instead\.$/;
    for (const fetch of [never, stalls]) {
      await assert.rejects(fetchMod('https://git.example.org/x/a.zip', { fetch }), NOT_READ);
      await assert.rejects(fetchMod('example-pilot/ten-rings', { fetch }), NOT_READ);
      await assert.rejects(fetchMod(`example-pilot/ten-rings@${A}`, { fetch }), NOT_READ);
      await assert.rejects(fetchCatalog({ fetch }), /^Error: The catalog could not be read from here\. Try again later\.$/);
    }
    // a file of the mod that stops half way, the rest having answered
    const half = github(REPOS(), { refuse: (u) => u.pathname.endsWith('/main.luau') && new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); setTimeout(() => c.error(new Error('gone')), 5); } })) });
    await assert.rejects(fetchMod('example-pilot/ten-rings', { fetch: half.fetch }), NOT_READ);
    // one that is slow and does not stop is not given up: a mod's zip may take far longer than one wait
    const zip = await zipOf(mod('hover-test', {}, { 'assets/a.mesh': noise(20000) }));
    patience.ms = 200;
    const slow = async () => new Response(new ReadableStream({ async pull(c) { const n = (this.n ?? 0); if (n >= zip.length) return c.close(); await new Promise((r) => setTimeout(r, 60)); c.enqueue(zip.subarray(n, this.n = n + 3000)); } }));
    const start = Date.now();
    assert.equal((await fetchMod('https://git.example.org/x/a.zip', { fetch: slow })).manifest.id, 'hover-test');
    assert.ok(Date.now() - start > 300);
  } finally { clearInterval(awake); patience.ms = 120000; }
});

// A zip with more entries in its list than it has files: each one named, said to be this large, nothing behind it.
function withEntries(zip, names, size) {
  const v0 = new DataView(zip.buffer, zip.byteOffset), end0 = zip.length - 22, cdSize = v0.getUint32(end0 + 12, true), cdAt = v0.getUint32(end0 + 16, true), had = v0.getUint16(end0 + 10, true);
  const encoded = names.map((n) => te.encode(n)), extra = encoded.reduce((n, x) => n + 46 + x.length, 0);
  const out = new Uint8Array(cdAt + cdSize + extra + 22), v = new DataView(out.buffer);
  out.set(zip.subarray(0, cdAt + cdSize));
  let p = cdAt + cdSize;
  for (const x of encoded) { v.setUint32(p, 0x02014b50, true); v.setUint16(p + 4, 20, true); v.setUint16(p + 6, 20, true); v.setUint32(p + 20, size, true); v.setUint32(p + 24, size, true); v.setUint16(p + 28, x.length, true); out.set(x, p + 46); p += 46 + x.length; }
  v.setUint32(p, 0x06054b50, true); v.setUint16(p + 8, had + names.length, true); v.setUint16(p + 10, had + names.length, true); v.setUint32(p + 12, cdSize + extra, true); v.setUint32(p + 16, cdAt, true);
  return out;
}
test('a zip that lists too many files is no mod, whatever size each one is said to be', async () => {
  const zip = await zipOf(mod('hover-test')), pictures = (n) => Array.from({ length: n }, (_, i) => `cover-${i}.jpg`), folders = Array.from({ length: 300 }, (_, i) => `assets/f${i}/`);
  // 2 files and 1999 names of pictures said to be 33 MB each (too large to be unpacked): 2001 files
  await assert.rejects(packZip(new Blob([withEntries(zip, pictures(1999), 33 << 20)])), /^Error: This zip has too many files to be a mod\.$/);
  // 2000 files, and folders beside them (a repository's zip lists its folders too: they are no files)
  const got = await packZip(new Blob([withEntries(withEntries(zip, folders, 0), pictures(1998), 33 << 20)]));
  assert.deepEqual([got.manifest.id, got.files, got.notes.length, got.notes[0]], ['hover-test', ['mod.json', 'main.luau'], 1998, '“cover-0.jpg” is not shown: it is over 400 KB.']);
});


test('an fpvOS with no mods to take is not asked for them', async () => {
  const { session } = await goggle(null);
  assert.equal(await modsSupported(session), false);
});

test('the list: the pilot’s mods, the goggles’ own, which receiver, the one that is on', async () => {
  const mods = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`mod-${i + 1}`, { name: `MOD ${i + 1}`, version: '1.0.0', by: 'Nobody', bad: i === 2 && 'NOT FOR THIS RECEIVER', card: i === 3 }]));
  const { session, g } = await goggle(mods, { now: 'mod-5' });
  assert.equal(await modsSupported(session), true);
  const l = await readList(session);
  assert.deepEqual([l.api, l.device, l.soc, l.most, l.now, l.list.length], ['0.1', 'caddx-ascent-vrx-pro', 'rk3568', 524288, 'mod-5', 70]);
  assert.deepEqual(l.own, [{ id: 'popup-gates', name: 'POP-UP GATES', version: '1.0.0' }]);
  assert.deepEqual({ ...l.list[2], mark: '' }, { id: 'mod-3', name: 'MOD 3', version: '1.0.0', by: 'Nobody', mark: '', ok: false, why: 'NOT FOR THIS RECEIVER', card: false, kind: 'ar-game', from: null });
  assert.equal(l.list[3].card, true);
  assert.deepEqual([l.takes, l.later], [[], []]);   // (goggles from before kinds say none)
  assert.ok(g.asked.includes('show: mods 2') && g.asked.at(-1) === 'show: hud');
});

test('what is no mod in a list is left out', () => {
  const l = parseList('api: 0.1\nmod.a1: 1.0.0 0123abcd ok\nname.a1: A ONE\nmod.../b: 1.0.0 0123abcd ok\nmod.c1: 1.0.0 <b> ok\nmod.d1: 1.0.0 0123abcd bad\nnow: zz\nmost: lots\n');
  assert.deepEqual(l.list.map((x) => [x.id, x.ok, x.why]), [['a1', true, ''], ['d1', false, 'It cannot be played.']]);
  assert.deepEqual([l.now, l.most], ['', 0]);
});

test('put on in parts, a newer one over it, chosen, and taken off', async () => {
  const { session, g } = await goggle({});
  const first = await packFiles(mod('hover-test', {}, { 'data.luau': noise(12000) }));   // (several parts)
  const seen = [];
  let l = await sendMod(session, first.zip, { onProgress: (f) => seen.push(f) });
  assert.deepEqual(l.list.map((x) => [x.id, x.name, x.version, x.by, x.ok]), [['hover-test', 'HOVER TEST', '1.0.0', 'Nobody', true]]);
  assert.deepEqual(g.mods['hover-test'].zip, first.zip);
  assert.ok(seen.length > 2 && seen.at(-1) === 1 && g.asked.filter((a) => a.startsWith('mods: part')).length === seen.length);
  l = await sendMod(session, (await packFiles(mod('hover-test', { version: '1.1.0' }))).zip);
  assert.deepEqual(l.list.map((x) => x.version), ['1.1.0']);
  l = await chooseMod(session, 'hover-test'); assert.equal(l.now, 'hover-test');
  l = await chooseMod(session, null); assert.equal(l.now, '');
  await assert.rejects(chooseMod(session, 'no-such-mod'), /cannot be played on this receiver/);
  const stale = { id: 'hover-test', mark: '00000000' };
  await assert.rejects(deleteMod(session, stale), /It has changed on the goggles: read the list again\./);
  l = await deleteMod(session, l.list[0]);
  assert.deepEqual(l.list, []);
});

test('refused by the goggles: their reason, whole', async () => {
  const { session, g } = await goggle({ 'card-mod': { name: 'CARD MOD', version: '1.0.0', card: true } });
  const send = async (files) => sendMod(session, await zipOf(files));
  await assert.rejects(send(mod('other-chip', { devices: ['soc:ar9311'] })), /^Error: This mod is not for this receiver: its "devices" does not list caddx-ascent-vrx-pro or soc:rk3568\.$/);
  await assert.rejects(send(mod('popup-gates')), /is the id of a game that came with the goggles: a mod needs one of its own\./);
  await assert.rejects(send(mod('card-mod')), /is on the SD card already/);
  await assert.rejects(send({ 'mod.json': te.encode(manifest('loops')), 'main.luau': te.encode('while true do end') }), /does not run: main\.luau:1: it took too long/);
  await assert.rejects(send({ 'main.luau': te.encode(SCRIPT) }), /No mod\.json in it/);
  await assert.rejects(sendMod(session, new Uint8Array((512 << 10) + 1)), /^Error: This mod is just over 512 KB, and these goggles take 512 KB at the most over USB\. Put its zip in the folder fpvos\/mods/);
  assert.deepEqual(g.taken, []);
  g.armed = true;
  await assert.rejects(send(mod('hover-test')), /Not while the aircraft is armed\./);
  await assert.rejects(deleteMod(session, { id: 'card-mod', mark: g.mark(g.mods['card-mod']) }), /armed/);
  g.armed = false;
  await assert.rejects(deleteMod(session, { id: 'card-mod', mark: g.mark(g.mods['card-mod']) }), /It is on the SD card: take it off there\./);
});

test('mods kept on the goggles’ SD card: put there, replaced there and taken off there from here', async () => {
  const { session, g } = await goggle({ 'card-mod': { name: 'CARD MOD', version: '1.0.0', card: true } }, { keeps: 'card' });
  let l = await readList(session);
  assert.equal(l.keeps, 'card');
  l = await sendMod(session, await zipOf(mod('card-mod', { version: '1.1.0' })));
  assert.deepEqual(l.list.map((x) => [x.id, x.version, x.card]), [['card-mod', '1.1.0', true]]);
  l = await sendMod(session, await zipOf(mod('hover-test')));
  assert.equal(l.list.find((x) => x.id === 'hover-test').card, true);
  l = await deleteMod(session, l.list.find((x) => x.id === 'card-mod'));
  assert.deepEqual(l.list.map((x) => x.id), ['hover-test']);
  // the card away (the goggles are a drive on a computer): said, and nothing is lost
  g.keeps = 'goggles';
  l = await readList(session);
  assert.equal(l.keeps, 'goggles');
  await assert.rejects(deleteMod(session, l.list[0]), /It is on the SD card, which cannot be written now\./);
  await assert.rejects(sendMod(session, await zipOf(mod('hover-test', { version: '2.0.0' }))), /is on the SD card, which cannot be written now\./);
  l = await sendMod(session, await zipOf(mod('second-mod')));
  assert.equal(l.list.find((x) => x.id === 'second-mod').card, false);
  // goggles from before: no word of where
  assert.equal(parseList('api: 0.1\nmost: 10\n').keeps, '');
  assert.equal(parseList('api: 0.1\nkeeps: somewhere\n').keeps, '');
});

test('no request is over what the updater takes', async () => {
  const { session, g } = await goggle({});
  const sent = [];
  const set = g.set.bind(g);
  g.set = (r) => { sent.push(r.length); return set(r); };
  await sendMod(session, await zipOf(mod('hover-test', {}, { 'a.luau': noise(100000), 'b.luau': noise(100000, 7) })));
  assert.ok(Math.max(...sent) <= MAX_REQUEST && sent.length > 30, `${Math.max(...sent)} ${sent.length}`);
});

test('the list of goggles that take kinds: their headings, each mod’s kind, and where it came from', async () => {
  const from = `github:example-pilot/ten-rings@${A}`;
  const { session } = await goggle({ 'ten-rings': { name: 'TEN RINGS', version: '1.0.0', by: 'Example Pilot', from: `${from} v1.0.0` }, 'hover-test': { name: 'HOVER TEST', version: '1.0.0', from },
    'by-hand': { name: 'BY HAND', version: '0.1.0' }, 'night-ink': { name: 'NIGHT INK', version: '1.0.0', kind: 'theme', bad: 'NOT A KIND THESE GOGGLES TAKE' }, 'odd-one': { name: 'ODD ONE', version: '1.0.0', kind: 'sound-pack', bad: 'NOT A KIND THESE GOGGLES KNOW' },
    'bad-from': { name: 'BAD FROM', version: '1.0.0', from: 'github:example-pilot/ten-rings@v1.0.0' } }, { takes: { 'ar-game': 'AR games', 'sound-pack-2': 'Sounds' }, later: { theme: 'Themes' } });
  const l = await readList(session);
  assert.deepEqual(l.takes, [{ kind: 'ar-game', name: 'AR games' }, { kind: 'sound-pack-2', name: 'Sounds' }]);
  assert.deepEqual(l.later, [{ kind: 'theme', name: 'Themes' }]);
  assert.deepEqual(l.list.map((x) => [x.id, x.kind, x.ok, x.from]), [
    ['ten-rings', 'ar-game', true, { owner: 'example-pilot', repo: 'ten-rings', commit: A, ref: 'v1.0.0' }],
    ['hover-test', 'ar-game', true, { owner: 'example-pilot', repo: 'ten-rings', commit: A, ref: '' }],
    ['by-hand', 'ar-game', true, null],
    ['night-ink', 'theme', false, null],
    ['odd-one', 'sound-pack', false, null],
    ['bad-from', 'ar-game', true, null],   // (no commit in it: not kept)
  ]);
  // the lines themselves, and what is wrong in them left out
  const p = parseList(`api: 0.1\ntakes.ar-game: AR games\ntakes.Bad Kind: X\ntakes.empty:\nlater.theme: Themes\nmod.a1: 1.0.0 0123abcd ok\nof.a1: mode\nfrom.a1: github:example-pilot/ten-rings@${A} work/next\n`
    + `mod.b1: 1.0.0 0123abcd ok\nfrom.b1: gitlab:example-pilot/ten-rings@${A}\nmod.c1: 1.0.0 0123abcd ok\nfrom.c1: github:example-pilot/ten-rings@${A} two words\nmod.d1: 1.0.0 0123abcd ok\nfrom.d1: github:example-pilot/ten-rings@${A.slice(1)}\n`);
  assert.deepEqual([p.takes, p.later], [[{ kind: 'ar-game', name: 'AR games' }], [{ kind: 'theme', name: 'Themes' }]]);
  assert.deepEqual(p.list.map((x) => [x.id, x.kind, x.from?.ref ?? null]), [['a1', 'ar-game', 'work/next'], ['b1', 'ar-game', null], ['c1', 'ar-game', null], ['d1', 'ar-game', null]]);
  for (const bad of ['', 'github:example-pilot/ten-rings', `github:example-pilot@${A}`, `github:example pilot/ten-rings@${A}`, `github:example-pilot/ten-rings@${A.toUpperCase()}`, `github:example-pilot/ten-rings@${A} ${'r'.repeat(140)}`]) assert.equal(parseFrom(bad), null, bad);
  // what is sent: the same words; a tag or branch the goggles would not take is left out, the commit stays
  const f = { owner: 'example-pilot', repo: 'ten-rings', commit: A, ref: 'v1.0.0' };
  assert.equal(fromText(f), `${from} v1.0.0`); assert.deepEqual(parseFrom(fromText(f)), f);
  assert.equal(fromText({ ...f, ref: '' }), from);
  assert.equal(fromText({ ...f, ref: 'fix#3' }), from);
  assert.equal(fromText({ ...f, commit: 'abc' }), ''); assert.equal(fromText(null), '');
});

test('where a mod came from is told only to goggles that take it, and only for one from a repository', async () => {
  const gh = github(REPOS());
  const got = await fetchMod('example-pilot/ten-rings@v1.0.0', { fetch: gh.fetch });
  const line = `mods: from github:example-pilot/ten-rings@${A} v1.0.0`;
  // goggles that say what they take: told after the last part, before install; they keep it
  let { session, g } = await goggle({}, MODKIT);
  let l = await sendMod(session, got.zip, { from: got.from });
  assert.deepEqual(l.list.map((x) => [x.id, x.version, x.kind, x.from]), [['ten-rings', '1.0.0', 'ar-game', got.from]]);
  const sent = g.asked.filter((a) => a.startsWith('mods:'));
  assert.deepEqual(sent.slice(-3).map((a) => a.replace(/^(mods: part) \d+$/, '$1')), ['mods: part', line, 'mods: install']);
  assert.ok(line.length - 'mods: from '.length <= 160 && /^[A-Za-z0-9._\/@:-]+ [A-Za-z0-9._\/@:-]+$/.test(line.slice('mods: from '.length)));
  // the same mod from a zip file over it: not told, and the goggles forget where the older one came from
  l = await sendMod(session, got.zip);
  assert.equal(l.list[0].from, null);
  assert.equal(g.asked.filter((a) => a.startsWith('mods: from')).length, 1);
  // goggles from before: never told (they would refuse it), and the mod goes on all the same
  ({ session, g } = await goggle({}));
  l = await sendMod(session, got.zip, { from: got.from });
  assert.deepEqual(l.list.map((x) => [x.id, x.kind, x.from]), [['ten-rings', 'ar-game', null]]);
  assert.deepEqual(g.asked.filter((a) => a.startsWith('mods: from')), []);
  // a theme, sent to goggles that do not take them yet: their reason
  ({ session, g } = await goggle({}, MODKIT));
  const theme = await packFiles({ 'mod.json': te.encode(JSON.stringify({ format: 1, kind: 'theme', id: 'night-ink', name: 'NIGHT INK', version: '1.0.0', devices: ['soc:rk3568'] })), 'assets/theme.css': te.encode('x') });
  await assert.rejects(sendMod(session, theme.zip), /^Error: These goggles do not take a mod of that kind \("theme"\)\.$/);
});

test('looked up, a mod is shown against the one on the goggles: new, a newer one, the very same, the same version with other files', async () => {
  const gh = github(REPOS());
  const v100 = await fetchMod('example-pilot/ten-rings@v1.0.0', { fetch: gh.fetch }), v110 = await fetchMod('example-pilot/ten-rings', { fetch: gh.fetch });
  const { session } = await goggle({}, { ...MODKIT, keeps: 'card' });
  const row = (p, label) => p.rows.find(([k]) => k === label)?.[1];
  // new
  let l = await readList(session), p = previewOf(v100, l);
  assert.deepEqual([p.state, p.was, p.blocked], ['new', null, '']);
  assert.deepEqual(p.rows, [['Version', '1.0.0'], ['Kind', 'AR game'], ['By', 'Example Pilot'], ['From', 'example-pilot/ten-rings at v1.0.0, commit aaaaaaa'], ['Check', 'Not known: the fpvOS catalog was not read'], ['Files', `3 files, ${Math.max(1, Math.round(v100.zip.length / 1024))} KB`], ['Picture', 'None: the goggles show a drawing'],
    ['For these goggles', 'Yes'], ['On the goggles', 'New: not on the goggles yet']]);
  // put on: the goggles have exactly this
  l = await sendMod(session, v100.zip, { from: v100.from });
  p = previewOf(v100, l);
  assert.deepEqual([p.state, p.was.version, p.blocked, row(p, 'On the goggles')], ['same', '1.0.0', '', 'The goggles have exactly this']);
  // a newer one, and an older one
  p = previewOf(v110, l);
  assert.deepEqual([p.state, row(p, 'On the goggles'), row(p, 'From')], ['newer', '1.0.0 → 1.1.0', 'example-pilot/ten-rings at v1.1.0, commit bbbbbbb']);
  l = await sendMod(session, v110.zip, { from: v110.from });
  p = previewOf(v100, l);
  assert.deepEqual([p.state, row(p, 'On the goggles')], ['older', '1.1.0 → 1.0.0: an older one']);
  // the same version number, other files (from a zip file: no repository)
  const other = await packFiles({ ...Object.fromEntries(Object.entries(tenRings('1.1.0')).map(([k, v]) => [k, te.encode(v)])), 'main.luau': te.encode(`${SCRIPT}-- changed by hand\n`) });
  p = previewOf({ ...other, from: null }, l, { file: 'ten-rings.zip' });
  assert.deepEqual([p.state, row(p, 'On the goggles'), row(p, 'From')], ['differs', 'Same version number, different files', 'The zip file ten-rings.zip']);
  // what cannot go on these goggles: said, before anything is sent
  const not = await packFiles(mod('other-chip', { devices: ['soc:ar9311'] }));
  p = previewOf({ ...not, from: null }, l);
  assert.deepEqual([p.blocked, row(p, 'For these goggles')], ['HOVER TEST is not for these goggles: its "devices" lists soc:ar9311.', 'No: its "devices" lists soc:ar9311']);
  const theme = await packFiles({ 'mod.json': te.encode(JSON.stringify({ format: 1, kind: 'theme', id: 'night-ink', name: 'NIGHT INK', version: '1.0.0', devices: ['soc:rk3568'] })), 'assets/theme.css': te.encode('x') });
  p = previewOf({ ...theme, from: null }, l);
  assert.deepEqual([p.state, p.blocked, row(p, 'Kind'), row(p, 'By')], ['new', 'Themes: not on these goggles yet.', 'Theme', undefined]);
  assert.equal(previewOf({ ...theme, from: null }, parseList('api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\n')).blocked, 'These goggles take AR games only: update their fpvOS first.');
  assert.equal(previewOf({ ...theme, from: null }, parseList('api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\ntakes.ar-game: AR games\n')).blocked, 'These goggles do not take a mod of this kind (theme).');
  // on the SD card of goggles from before mods were kept there: not theirs to change from here
  const old = parseList(`api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\nmod.ten-rings: 1.0.0 ${v100.mark} ok\nat.ten-rings: card\n`);
  assert.match(previewOf(v110, old).blocked, /is on the goggles’ SD card already: take it off there first\./);
});

test('a newer one, asked for: the highest version tag or the branch it came from, what changed, or nothing newer', async () => {
  const from = (commit, ref) => ({ owner: 'example-pilot', repo: 'ten-rings', commit, ref });
  // put on at v1.0.0; the repository has v1.1.0
  let gh = github(REPOS());
  let got = await checkNewer(from(A, 'v1.0.0'), { fetch: gh.fetch, id: 'ten-rings' });
  assert.deepEqual(got.from, from(B, 'v1.1.0')); assert.equal(got.manifest.version, '1.1.0');
  assert.deepEqual(got.changed, [{ name: 'main.luau', how: 'changed' }, { name: 'mod.json', how: 'changed' }, { name: 'rules.luau', how: 'added' }]);
  assert.deepEqual(gh.asked.filter((a) => a.host === 'api.github.com').map((a) => a.path.replace('/repos/example-pilot/ten-rings/', '')), ['tags?per_page=100', `git/trees/${B}?recursive=1`, `compare/${A}...${B}`]);
  assert.equal(got.apiCalls, 3);
  assert.ok(gh.asked.filter((a) => a.host === 'raw.githubusercontent.com').every((a) => a.path.startsWith(`/example-pilot/ten-rings/${B}/`)));
  const p = previewOf(got, parseList(`api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\ntakes.ar-game: AR games\nmod.ten-rings: 1.0.0 0123abcd ok\nfrom.ten-rings: github:example-pilot/ten-rings@${A} v1.0.0\n`));
  assert.deepEqual(p.rows.slice(-2), [['On the goggles', '1.0.0 → 1.1.0'], ['Files changed', 'main.luau, mod.json, rules.luau (new)']]);
  // nothing newer: the newest is the commit it came from; one question, nothing read
  gh = github(REPOS());
  assert.equal(await checkNewer(from(B, 'v1.1.0'), { fetch: gh.fetch, id: 'ten-rings' }), null);
  assert.deepEqual(gh.asked.map((a) => a.path), ['/repos/example-pilot/ten-rings/tags?per_page=100']);
  // put on from a branch: that branch, as it is now
  gh = github(REPOS());
  got = await checkNewer(from(B, 'main'), { fetch: gh.fetch, id: 'ten-rings' });
  assert.deepEqual([got.from, got.manifest.version], [from(C, 'main'), '1.2.0']);
  assert.deepEqual(got.changed, [{ name: 'main.luau', how: 'changed' }, { name: 'mod.json', how: 'changed' }, { name: 'rules.luau', how: 'changed' }]);
  assert.equal(await checkNewer(from(C, 'work/next'), { fetch: gh.fetch, id: 'ten-rings' }), null);
  // put on from a commit or the default branch (no tag or branch kept): the highest version tag again
  gh = github(REPOS());
  assert.deepEqual((await checkNewer(from(A, ''), { fetch: gh.fetch, id: 'ten-rings' })).from, from(B, 'v1.1.0'));
  // ... and the default branch of a repository with no version tag
  const plain = REPOS(); plain['example-pilot/ten-rings'].tags = {};
  assert.deepEqual((await checkNewer(from(A, ''), { fetch: github(plain).fetch, id: 'ten-rings' })).from, from(C, ''));
  // GitHub does not say what changed: the newer one is shown all the same, without the list
  for (const refuse of [(u) => u.pathname.includes('/compare/') && new Response('', { status: 500 }), (u) => u.pathname.includes('/compare/') && new Response('not json'), (u) => u.pathname.includes('/compare/') && new Response('{"message":"x"}', { status: 404 })]) {
    got = await checkNewer(from(A, 'v1.0.0'), { fetch: github(REPOS(), { refuse }).fetch, id: 'ten-rings' });
    assert.deepEqual([got.from.commit, got.manifest.version, got.changed], [B, '1.1.0', null]);
    assert.equal(previewOf(got, parseList('api: 0.1\n')).rows.some(([k]) => k === 'Files changed'), false);
  }
  // a repository of several mods: the one with this id, and only its files among those that changed
  const two = (v) => ({ 'README.md': `# mods ${v}`, 'a-first/mod.json': manifest('a-first', { version: v }), 'a-first/main.luau': SCRIPT, 'games/ten/mod.json': manifest('ten-rings', { version: v }), 'games/ten/main.luau': `${SCRIPT}-- ${v}\n`, 'games/ten/shot.png': v });
  const many = { 'example-pilot/ten-rings': { head: 'main', branches: { main: B }, tags: { 'v1.0.0': A, 'v2.0.0': B }, commits: { [A]: two('1.0.0'), [B]: two('2.0.0') } } };
  got = await checkNewer(from(A, 'v1.0.0'), { fetch: github(many).fetch, id: 'ten-rings' });
  assert.deepEqual([got.manifest.id, got.manifest.version, got.files], ['ten-rings', '2.0.0', ['mod.json', 'main.luau']]);
  assert.deepEqual(got.changed, [{ name: 'main.luau', how: 'changed' }, { name: 'mod.json', how: 'changed' }]);
  await assert.rejects(checkNewer(from(A, 'v1.0.0'), { fetch: github(many).fetch, id: 'gone-mod' }), /^Error: example-pilot\/ten-rings has no mod “gone-mod” in it now\.$/);
  // refused in plain words like any other reading
  await assert.rejects(checkNewer({ owner: 'example-pilot', repo: 'nothing', commit: A, ref: '' }, { fetch: gh.fetch }), /no repository example-pilot\/nothing on GitHub, or it is private/);
  await assert.rejects(checkNewer(from(A, 'gone-branch'), { fetch: gh.fetch }), /There is no “gone-branch” in example-pilot\/ten-rings/);
});

// The list as the goggles' own code writes it (kestrel-gnd's `modkit_test --text`, with made-up mods on:
// an AR game from a repository, one from a zip, a theme and a kind of a later fpvOS copied to the card).
test('the goggles’ own list text: kinds, where a mod is from, and what is not used', () => {
  const l = parseList(readFileSync(new URL('./fixtures/mods-page.txt', import.meta.url), 'utf8'));
  assert.deepEqual(l.takes, [{ kind: 'ar-game', name: 'AR games' }]);
  assert.deepEqual(l.later, [{ kind: 'theme', name: 'Themes' }]);
  assert.equal(l.keeps, 'card'); assert.equal(l.now, 'hover-test'); assert.equal(l.own.length, 9);
  const by = Object.fromEntries(l.list.map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(by).sort(), ['hover-test', 'night-glass', 'ring-release', 'slow-loop', 'soft-beeps']);
  // What these goggles take: the API, the size of a zip over USB, programs too, and each mod's zip by its SHA-256.
  assert.equal(l.api, '1.0'); assert.equal(l.most, 4194304); assert.deepEqual(l.engines, ['luau', 'program']);
  assert.match(by['hover-test'].sum, /^[0-9a-f]{64}$/);
  // One put on from a release: the repository, the tag, and the SHA-256 the goggles worked out themselves.
  assert.deepEqual(by['ring-release'].from, { owner: 'example-pilot', repo: 'ring-release', tag: 'v1.2.0', sha256: by['ring-release'].sum });
  assert.equal(by['hover-test'].kind, 'ar-game'); assert.equal(by['hover-test'].ok, true); assert.equal(by['hover-test'].card, true);
  assert.deepEqual(by['hover-test'].from, { owner: 'example-pilot', repo: 'hover-test', commit: '0123456789abcdef0123456789abcdef01234567', ref: 'v1.0.0' });
  assert.equal(by['slow-loop'].kind, 'ar-game'); assert.equal(by['slow-loop'].from, null);   // (written with the older word "mode", put on from a zip)
  assert.equal(by['night-glass'].kind, 'theme'); assert.equal(by['night-glass'].ok, false); assert.equal(by['night-glass'].why, 'THEMES COME WITH A LATER fpvOS');
  assert.equal(by['soft-beeps'].kind, 'sound-pack'); assert.equal(by['soft-beeps'].ok, false); assert.equal(by['soft-beeps'].why, 'NEEDS A NEWER fpvOS');
});

// ---- Releases (fpvOS ModKit's contract): the kit's zip, the branch "dist" with its list of releases, where a
// mod came from with its zip's SHA-256, program mods and the catalog. All made up, as above.

const enc = (files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? te.encode(v) : v]));
const row = (p, label) => p.rows.find(([k]) => k === label)?.[1];
// goggles that take releases, and what they say of themselves
const NEW = { ...MODKIT, engines: ['luau', 'program'], keeps: 'card' };
const said = (more = '', head = 'api: 1.0\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\nmost: 4194304\nengines: luau program\ntakes.ar-game: AR games\nlater.theme: Themes\n') => parseList(head + more);
// A zip as any other tool makes one: every file packed small, dated, in the order given.
function otherZip(files) {
  const parts = [], central = [];
  let offset = 0;
  const head = (sig, size) => { const b = new Uint8Array(size), v = new DataView(b.buffer); v.setUint32(0, sig, true); return [b, v]; };
  for (const [path, data] of Object.entries(files)) {
    const name = te.encode(path), body = new Uint8Array(deflateRawSync(data)), crc = new ModsGoggle().crcOf(data);
    const fill = (v, at) => { v.setUint16(at, 20, true); v.setUint16(at + 4, 8, true); v.setUint16(at + 6, 0x6000, true); v.setUint16(at + 8, 0x5c21, true); v.setUint32(at + 10, crc, true); v.setUint32(at + 14, body.length, true); v.setUint32(at + 18, data.length, true); v.setUint16(at + 22, name.length, true); };
    const [local, lv] = head(0x04034b50, 30); fill(lv, 4);
    const [cd, cv] = head(0x02014b50, 46); cv.setUint16(4, 20, true); fill(cv, 6); cv.setUint32(42, offset, true);
    parts.push(local, name, body); central.push(cd, name);
    offset += 30 + name.length + body.length;
  }
  const [end, ev] = head(0x06054b50, 22), size = central.reduce((n, b) => n + b.length, 0);
  ev.setUint16(8, central.length / 2, true); ev.setUint16(10, central.length / 2, true); ev.setUint32(12, size, true); ev.setUint32(16, offset, true);
  return Uint8Array.from(Buffer.concat([...parts, ...central, end]));
}
// A repository as the kit's release workflow leaves it: its source at each version's tag, and on the branch
// "dist" each release's zip, its line, and the list of them (newest first).
// versions: [[version, { source: { path: text } more of its files, built: { path: bytes } what its build adds to the
//   zip (a program's bin/), more: more of mod.json, entry: what its line in the list says otherwise }]]
async function released(id, name, versions, { kind = 'ar-game' } = {}) {
  const repo = { head: 'main', branches: {}, tags: {}, commits: {}, dist: {} }, releases = [];
  let n = 0;
  for (const [version, { source = {}, built = {}, more = {}, entry = {} } = {}] of versions) {
    const commit = sha('123456789'[n++]), tag = `v${version}`;
    const files = { 'mod.json': kind === 'theme' ? JSON.stringify({ format: 1, kind, id, name, version, author: 'Example Pilot', licence: 'MIT', devices: ['soc:rk3568'], ...more })
      : manifest(id, { kind, name, version, author: 'Example Pilot', api: '1.0', ...more }),
      ...(kind === 'theme' ? { 'assets/theme.css': ':root { --ink: #101418 }' } : more.engine === 'program' ? { 'src/main.c': 'int main(void) { return 0; }\n' } : { 'main.luau': SCRIPT }), 'README.md': `# ${name}`, '.gitignore': 'x', 'shot.png': 'x', ...source };
    const packed = await packFiles({ ...enc(files), ...built });
    Object.assign(repo, { commits: { ...repo.commits, [commit]: files }, tags: { ...repo.tags, [tag]: commit }, branches: { main: commit } });
    releases.unshift({ version, tag, commit, zip: `${tag}/fpvos-mod.zip`, sha256: packed.sha256, size: packed.size, api: packed.manifest.api, engine: packed.manifest.engine ?? '', devices: packed.manifest.devices, socs: packed.socs, date: '2026-01-02', ...entry });
    repo.dist[`${tag}/fpvos-mod.zip`] = packed.zip;
    repo.dist[`${tag}/fpvos-mod.json`] = JSON.stringify(releases[0]);
  }
  const list = () => { repo.dist['index.json'] = JSON.stringify({ format: 1, id, kind, name, releases }); };
  list();
  return { repo, releases, list };
}
test('the zip is the one the kit’s contract names: nothing packed small, mod.json first, names in byte order; the same files give the same bytes', async () => {
  const files = { 'main.luau': te.encode('x'), 'assets/a.mesh': te.encode('abc'), 'mod.json': te.encode('{}') };
  const zip = await zipOf(files);
  // the value the kit, the Companion and the goggles all test against
  assert.equal(zip.length, 316);
  assert.equal(await sha256Of(zip), '6936ee060241aa6a380d9f7d8a0a1fb802417409ce1c59ae137ee8541ad746c6');
  assert.deepEqual(await zipOf({ 'mod.json': files['mod.json'], 'assets/a.mesh': files['assets/a.mesh'], 'main.luau': files['main.luau'] }), zip);   // (whatever order they were given in)
  assert.deepEqual(Object.keys(unzipSync(zip)), ['mod.json', 'assets/a.mesh', 'main.luau']);
  // a local header: signature, 20, 0x0800, stored, time 0, date 0x21 (1980-01-01), ..., the name's length, no extra field
  const v = new DataView(zip.buffer);
  assert.deepEqual([v.getUint32(0, true), v.getUint16(4, true), v.getUint16(6, true), v.getUint16(8, true), v.getUint16(10, true), v.getUint16(12, true), v.getUint32(18, true), v.getUint32(22, true), v.getUint16(26, true), v.getUint16(28, true)],
    [0x04034b50, 20, 0x0800, 0, 0, 0x21, 2, 2, 8, 0]);
  // the end record: three files, no comment
  assert.deepEqual([v.getUint32(294, true), v.getUint16(302, true), v.getUint16(304, true), v.getUint32(310, true), v.getUint16(314, true)], [0x06054b50, 3, 3, 126, 0]);
  // names in the order of their bytes, not a dictionary's: "Z" before "a", "a-b" before "a/b"
  assert.deepEqual(Object.keys(unzipSync(await zipOf(enc({ 'a/b': '1', Z: '2', 'a-b': '3', 'mod.json': '{}', a: '4' })))), ['mod.json', 'Z', 'a', 'a-b', 'a/b']);
  assert.equal((await zipOf({})).length, 22);
  // SHA-256 itself, against values known everywhere, and Node's own
  assert.equal(await sha256Of(te.encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await sha256Of(new Uint8Array(0)), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const some = noise(100001), node = Buffer.from(await webcrypto.subtle.digest('SHA-256', some)).toString('hex');
  assert.equal(await sha256Of(some), node);
  // where there is no crypto of the page's (Node 18): Node's own
  const own = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  if (own?.configurable) {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try { assert.equal(await sha256Of(some), node); } finally { Object.defineProperty(globalThis, 'crypto', own); }
    assert.equal(globalThis.crypto.subtle, webcrypto.subtle);
  }
  // (the made-up goggle works it out by itself, and gets the same)
  assert.deepEqual([new ModsGoggle().sha256(zip), new ModsGoggle().sha256(some), new ModsGoggle().sha256(noise(55)), new ModsGoggle().sha256(noise(64))],
    [await sha256Of(zip), node, await sha256Of(noise(55)), await sha256Of(noise(64))]);
});

test('what a mod keeps now: everything under bin/ and assets/, and nothing of what it was built from', async () => {
  for (const p of ['bin/rk3568/main', 'bin/rk3568/main.bin', 'bin/ar9311/lib.so', 'bin/rk3568/data.img', 'assets/a.mesh', 'assets/a.img', 'assets/my file.txt', 'my file.luau']) assert.equal(kept(p), true, p);
  for (const p of ['src/main.c', 'build/main.o', 'SRC/x.c', 'Build/x', 'bin/.hidden', 'bin/../x', 'bin//x', 'lib/x.so', 'x.bin', 'theme.css', 'shots/a.txt', 'a.png', 'assets/x.gif', 'bin/x.zip', 'bin']) assert.equal(kept(p), false, p);
  // 2 MB a file, a built program under bin/ 4 MB, a script 256 KB, mod.json 32 KB
  assert.deepEqual([MOST_FILE, MOST_BIN, MOST_SCRIPT, MOST_SCRIPTS, MOST_MANIFEST], [2 << 20, 4 << 20, 256 << 10, 1 << 20, 32 << 10]);
  assert.deepEqual([fits('assets/a.mesh', MOST_FILE), fits('assets/a.mesh', MOST_FILE + 1), fits('bin/rk3568/main', MOST_BIN), fits('bin/rk3568/main', MOST_BIN + 1), fits('binary/x', MOST_FILE + 1),
    fits('main.luau', MOST_SCRIPT), fits('main.luau', MOST_SCRIPT + 1), fits('mod.json', MOST_MANIFEST + 1)], [true, false, true, false, false, true, false, false]);
  // a model or a picture under assets/, for a mod that draws its own: 32 MB
  assert.deepEqual(['assets/a.glb', 'assets/a.png', 'assets/b/a.JPG', 'assets/a.mesh', 'a.glb'].map((p) => fits(p, MOST_FILE + 1)), [true, true, true, false, false]);
  assert.deepEqual([kept('assets/a.glb'), kept('assets/a.png'), kept('assets/b/a.JPG'), fits('assets/a.glb', (32 << 20) + 1)], [true, true, true, false]);
  // a file that is kept and cannot be in a mod refuses it, as the kit's packer does: with it left out it would be another mod
  await assert.rejects(packFiles(mod('hover-test', {}, { 'assets/big.mesh': new Uint8Array((2 << 20) + 1) })), /^Error: assets\/big\.mesh is too large for a mod: a file is 2 MB at the most\.$/);
  await assert.rejects(packFiles(mod('hover-test', {}, { 'rules.luau': new Uint8Array((256 << 10) + 1) })), /^Error: rules\.luau is too large for a mod: a script is 256 KB at the most\.$/);
  await assert.rejects(packFiles(mod('hover-test', {}, Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`part${i}.luau`, new Uint8Array(250 << 10)])))), /^Error: Its scripts are over 1 MB together: too much for a mod\.$/);
  await assert.rejects(packFiles(mod('hover-test', {}, Object.fromEntries(Array.from({ length: 33 }, (_, i) => i).map((i) => [`assets/part${i}`, new Uint8Array(2 << 20)])))), /^Error: Its files are over 64 MB together: too much for a mod\.$/);
  await assert.rejects(packFiles(mod('hover-test', { note: 'x'.repeat(33 << 10) })), /^Error: mod\.json is too large for a mod: mod\.json is 32 KB at the most\.$/);
  await assert.rejects(packFiles(mod('hover-test', {}, { 'assets/my file.txt': te.encode('x') })), /^Error: A file in it has a name a mod cannot have \(assets\/my file\.txt\): a name has only A-Z a-z 0-9 _ - \. and \/, 120 at the most\.$/);
  // ... and one that is left out anyway may be anything
  const left = await packFiles(mod('hover-test', {}, { 'notes/my file.txt': te.encode('x'), 'film.mp4': new Uint8Array((4 << 20) + 9), 'lib/rules.luau': new Uint8Array((256 << 10) + 1) }));
  assert.deepEqual([left.files, left.left], [['mod.json', 'main.luau'], ['film.mp4', 'lib/rules.luau', 'notes/my file.txt']]);
});

test('a program mod: "engine": "program", a built program for a chip, and the chips it is for', async () => {
  const prog = (more = {}, extra = {}) => ({ 'mod.json': te.encode(manifest('ring-race', { kind: 'ar-game', name: 'RING RACE', engine: 'program', api: '1.0', ...more })), 'src/main.c': te.encode('int main(void) { return 0; }'), 'README.md': te.encode('# Ring Race'), ...extra });
  const one = await packFiles(prog({}, { 'bin/rk3568/main': noise(3000), 'bin/ar9311/main': noise(2000, 3), 'bin/rk3568/notes.bin': noise(5) }));
  assert.equal(one.manifest.engine, 'program');
  assert.deepEqual(one.socs, ['ar9311', 'rk3568']);
  assert.deepEqual(one.files, ['mod.json', 'README.md', 'bin/ar9311/main', 'bin/rk3568/main', 'bin/rk3568/notes.bin']);
  assert.deepEqual(one.left, ['src/main.c']);
  assert.deepEqual([one.untouched, one.size, one.sha256], [false, one.zip.length, await sha256Of(one.zip)]);
  assert.deepEqual(unzipSync(one.zip)['bin/rk3568/main'], noise(3000));
  const NONE = /^Error: A mod with a program of its own needs one built for the goggles’ chip \(bin\/<chip>\/main\): this one has none\.$/;
  await assert.rejects(packFiles(prog()), NONE);
  await assert.rejects(packFiles(prog({}, { 'bin/rk3568/other': noise(10), 'bin/main': noise(10), 'bin/rk3568/sub/main': noise(10) })), NONE);
  // a build for a computer is in no mod, and a chip's folder is named as chips are
  await assert.rejects(packFiles(prog({}, { 'bin/rk3568/main': noise(10), 'bin/pc/main': noise(10) })), /^Error: It has a program built for a computer in it \(bin\/pc\/\): that is never part of a mod\.$/);
  await assert.rejects(packFiles(mod('hover-test', {}, { 'bin/pc/notes': noise(10) })), /built for a computer/);
  await assert.rejects(packFiles(prog({}, { 'bin/RK3568/main': noise(10) })), /^Error: bin\/RK3568\/main: a chip’s folder is named like "rk3568" \(a-z 0-9 -\)\.$/);
  // a program of 3 MB is kept (any other file is 2 MB at the most); one over 4 MB is not
  const big = await packFiles(prog({}, { 'bin/rk3568/main': new Uint8Array(3 << 20) }));
  assert.deepEqual([big.files, big.left], [['mod.json', 'README.md', 'bin/rk3568/main'], ['src/main.c']]);
  await assert.rejects(packFiles(prog({}, { 'bin/rk3568/main': new Uint8Array((4 << 20) + 1) })), /^Error: bin\/rk3568\/main is too large for a mod: a file under bin\/ is 4 MB at the most\.$/);
  // a script's chips: the ones its "devices" names
  assert.deepEqual((await packFiles(mod('hover-test', { devices: ['soc:rk3568', 'caddx-ascent-vrx-pro', 'soc:ar9311'] }))).socs, ['rk3568', 'ar9311']);
  await assert.rejects(packFiles(mod('hover-test', { engine: 'wasm' })), /^Error: mod\.json: "engine" must be "luau" or "program"\.$/);
  // a theme still runs no code: no program either
  const theme = { 'mod.json': te.encode(JSON.stringify({ format: 1, kind: 'theme', id: 'night-ink', name: 'NIGHT INK', version: '1.0.0', devices: ['soc:rk3568'] })), 'assets/theme.css': te.encode('x') };
  assert.deepEqual((await packFiles(theme)).socs, ['rk3568']);
  await assert.rejects(packFiles({ ...theme, 'bin/rk3568/main': noise(10) }), /^Error: A theme runs no code: this one has a program in it \(bin\/rk3568\/main\)\.$/);
});

// The kit's own packer (fpvOS ModKit's modkit/tools/pack.mjs, in the goggles' tree): in the folder kestrel-gnd beside
// this repository, or where MODKIT_PACK says. Not there: the test that packs with both is skipped, and says so.
const KIT_PACK = process.env.MODKIT_PACK || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../kestrel-gnd/modkit/tools/pack.mjs');
// A made-up JPEG's head: enough for its size to be read.
const jpegOf = (w, h) => Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
test('one folder packed here and by the kit’s own packer: the same files in it, the same zip, the same SHA-256',
  { skip: existsSync(KIT_PACK) ? false : 'the kit’s own packer (modkit/tools/pack.mjs in the goggles’ tree) is not there, so the two were not compared: MODKIT_PACK can say where it is' }, async () => {
  const kit = await import(pathToFileURL(KIT_PACK).href);
  if (kit.old) kit.old.ways = true;   // (the kit takes no program and no API 1.x from an author now; the goggles from before still do, so both still pack them the same)
  const json = (more) => JSON.stringify({ format: 1, kind: 'ar-game', id: 'sky-loops', name: 'SKY LOOPS', version: '1.2.0', author: 'Example Pilot', engine: 'luau', api: '1.0', devices: ['soc:rk3568', 'caddx-ascent-vrx-pro'], ...more }, null, 2);
  // a made-up mod's folder: what goes in (with folders under assets/, a licence, names whose byte order is not the alphabet's) ...
  const goes = { 'mod.json': json(), 'main.luau': SCRIPT, 'rules.luau': 'return { loops = 3 }\n', 'Zed.luau': 'return {}\n', 'README.md': '# Sky Loops\n', 'LICENSE': 'Made-up licence.\n', 'LICENSE-assets.txt': 'The same.\n',
    'assets/a.mesh': noise(700), 'assets/Zed': noise(9), 'assets/a-b': noise(8), 'assets/a.b': noise(7), 'assets/a/b': noise(6), 'assets/sub/deep/c.txt': 'deep\n', 'assets/sub/table.luau': 'return {}\n', 'assets/empty': '', 'assets/skin.PNG': noise(40), 'assets/cover.jpg': noise(41), 'assets/dragon.glb': noise(50, 9), 'assets/data.bin': noise(300, 5),
    'sounds.json': '{ "hit": { "file": "sounds/hit.wav" } }\n', 'sounds/hit.wav': noise(900, 7),   // (and its sounds)
    'cover.jpg': jpegOf(1280, 720), 'cover-world-1.jpg': jpegOf(640, 360) };   // (its covers)
  // ... and what is left out
  const out = { '.gitignore': 'build/\n', '.github/workflows/release.yml': 'name: release\n', 'assets/.hidden': 'x', 'shots/one.txt': 'x', 'docs/how.md': 'x', 'Tests/t.luau': 'x', 'node_modules/x/y.js': 'x', 'src/main.c': 'x', 'build/main.o': 'x',
    'hit.wav': 'x', 'sounds/hit.mp3': 'x', 'notes.txt': 'x', 'AGENTS.md': 'x', 'readme.md': 'x', 'lib/rules.luau': 'x', 'theme.css': 'x', 'shot.png': 'x', 'assets/film.mov': 'x', 'old.zip': 'x', 'bin': 'x',
    // (covers that cannot be shown: not a JPEG, too large a picture, not a .jpg, not at the top)
    'cover-world-2.jpg': 'no picture', 'cover-world-3.jpg': jpegOf(1920, 1080), 'cover.png': jpegOf(1280, 720) };
  const all = enc({ ...goes, ...out });
  const ours = await packFiles(all), theirs = kit.packFiles(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, Buffer.from(v)])));
  for (const name of Object.keys(all)) assert.equal(kept(name), kit.goesIn(name), name);
  assert.deepEqual([...ours.notes].sort().map((n) => n.replace(/[“”]/g, '"')), theirs.notes);   // (the same is said of the covers left out)
  assert.equal(theirs.notes.length, 3);
  assert.deepEqual([ours.sha256, ours.size, Object.keys(await filesOfZip(ours.zip)), [...ours.left].sort()], [theirs.sha256, theirs.size, theirs.names, [...theirs.left].sort()]);
  assert.deepEqual(Buffer.from(ours.zip), theirs.zip);
  assert.deepEqual([...ours.files].sort(), Object.keys(goes).sort());
  // the folder itself, as the kit reads it from a disk: the same again, and the zip the kit reads back as one of its own
  const dir = mkdtempSync(path.join(tmpdir(), 'mods-kit-'));
  try {
    // (not readme.md: on a disk that takes README.md and readme.md for one file it would be written over the other)
    for (const [name, bytes] of Object.entries(all).filter(([name]) => name !== 'readme.md')) { mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); writeFileSync(path.join(dir, name), bytes); }
    assert.equal(kit.packFolder(dir).sha256, ours.sha256);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(kit.readZip(Buffer.from(ours.zip)).map((f) => f.name), theirs.names);
  assert.deepEqual((await packZip(new Blob([theirs.zip]))).untouched, true);
  // a program mod and a theme: the same zips too, and the same chips
  const program = enc({ 'mod.json': json({ id: 'ring-race', name: 'RING RACE', engine: 'program' }), 'README.md': '# Ring Race\n', 'src/main.c': 'int main(void) { return 0; }\n', 'build/pc/main': 'x',
    'bin/rk3568/main': noise(4000), 'bin/rk3568/lib.so': noise(500, 2), 'bin/ar9311/main': noise(3000, 3), 'assets/gate.mesh': noise(100) });
  const p1 = await packFiles(program), p2 = kit.packFiles(Object.fromEntries(Object.entries(program).map(([k, v]) => [k, Buffer.from(v)])));
  assert.deepEqual([p1.sha256, p1.socs, p1.left], [p2.sha256, p2.socs, p2.left]);
  const { engine: _none, ...themeJson } = JSON.parse(json({ kind: 'theme', id: 'night-ink', name: 'NIGHT INK' }));
  const theme = enc({ 'mod.json': JSON.stringify(themeJson), 'assets/theme.css': ':root { --ink: #101418 }\n', 'theme.css': 'left out', 'README.md': '# Night Ink\n' });
  assert.equal((await packFiles(theme)).sha256, kit.packFiles(Object.fromEntries(Object.entries(theme).map(([k, v]) => [k, Buffer.from(v)]))).sha256);
  // what one refuses the other refuses: a build for a computer, a kept file with a name a mod cannot have, a file too large
  for (const [name, bytes] of [['bin/pc/main', noise(9)], ['assets/my file.txt', noise(9)], ['assets/big.mesh', new Uint8Array((2 << 20) + 1)], ['big.luau', new Uint8Array((256 << 10) + 1)], ['bin/rk3568/main', new Uint8Array((4 << 20) + 1)]]) {
    await assert.rejects(packFiles({ ...all, [name]: bytes }), Error, name);
    assert.throws(() => kit.packFiles({ ...Object.fromEntries(Object.entries(all).map(([k, v]) => [k, Buffer.from(v)])), [name]: Buffer.from(bytes) }), kit.PackError, name);
  }
});

test('a zip that is the kit’s own is answered as it came, never packed again; any other is packed to the kit’s', async () => {
  const files = mod('hover-test', {}, { 'README.md': te.encode('# Hover'), 'assets/a.mesh': noise(500) });
  const first = await packFiles(files);
  assert.deepEqual([first.untouched, first.size, first.sha256], [false, first.zip.length, await sha256Of(first.zip)]);
  const again = await packZip(new Blob([first.zip]));
  assert.deepEqual([again.untouched, again.sha256, again.size, again.left, again.mark, again.files], [true, first.sha256, first.zip.length, [], first.mark, first.files]);
  assert.deepEqual(again.zip, first.zip);
  assert.deepEqual(Object.keys(await filesOfZip(first.zip)), ['mod.json', 'README.md', 'assets/a.mesh', 'main.luau']);
  // the same files from another tool (packed small, dated, in another order), and with a folder round them: packed again, to the very same zip
  const other = await packZip(new Blob([otherZip(files)]));
  assert.deepEqual([other.untouched, other.sha256], [false, first.sha256]);
  const folder = await packZip(new Blob([await zipOf(Object.fromEntries(Object.entries(files).map(([k, v]) => [`hover-test-main/${k}`, v])))]));
  assert.deepEqual([folder.untouched, folder.sha256], [false, first.sha256]);
  // the kit's own zip is carried with all that is in it, a file this Companion would leave out too: leaving it out would make another zip
  const picture = await zipOf({ ...files, 'assets/skin.png': noise(40) });
  const carried = await packZip(new Blob([picture]));
  assert.deepEqual([carried.untouched, carried.files.includes('assets/skin.png'), carried.sha256], [true, true, await sha256Of(picture)]);
  assert.deepEqual(carried.zip, picture);
  // ... so what a mod cannot have at all refuses the whole of it
  await assert.rejects(packZip(new Blob([await zipOf({ ...files, '.env': te.encode('x') })])), /^Error: A file in it has a name a mod cannot have \(\.env\): no part of a name starts with a dot\.$/);
  await assert.rejects(packZip(new Blob([await zipOf({ ...files, 'my notes.txt': te.encode('x') })])), /a name a mod cannot have \(my notes\.txt\): a name has only/);
  await assert.rejects(packZip(new Blob([await zipOf({ ...files, 'assets/big.mesh': new Uint8Array((2 << 20) + 1) })])), /^Error: assets\/big\.mesh is too large for a mod: a file is 2 MB at the most\.$/);
  await assert.rejects(packZip(new Blob([await zipOf({ ...files, 'bin/pc/main': noise(9) })])), /built for a computer/);
  // a file may be called anything: names that mean something to a script's objects are files like any other, kept or left out
  const odd = { ...files, ['__proto__']: te.encode('a'), constructor: te.encode('b'), 'assets/__proto__': te.encode('c'), 'assets/constructor': te.encode('d'), 'lib/toString': te.encode('e') };
  const named = await packFiles(odd);
  assert.deepEqual([named.files, named.left, Object.keys(await filesOfZip(named.zip))], [['mod.json', 'main.luau', 'README.md', 'assets/__proto__', 'assets/a.mesh', 'assets/constructor'], ['__proto__', 'constructor', 'lib/toString'],
    ['mod.json', 'README.md', 'assets/__proto__', 'assets/a.mesh', 'assets/constructor', 'main.luau']]);
  assert.deepEqual([(await packZip(new Blob([otherZip(odd)]))).sha256, {}.a], [named.sha256, undefined]);
  // (and carried, in a zip that is the kit's own)
  const whole = await zipOf(odd), back = await packZip(new Blob([whole]));
  assert.deepEqual([back.untouched, back.sha256, back.files, td.decode((await filesOfZip(whole)).constructor)],
    [true, await sha256Of(whole), ['mod.json', 'main.luau', 'README.md', '__proto__', 'assets/__proto__', 'assets/a.mesh', 'assets/constructor', 'constructor', 'lib/toString'], 'b']);
  // and it is still checked as a mod
  await assert.rejects(packZip(new Blob([await zipOf({ 'mod.json': files['mod.json'] })])), /no main\.luau/);
  await assert.rejects(packZip(new Blob([await zipOf({ 'mod.json': te.encode(manifest('x')) , 'main.luau': files['main.luau'] })])), /"id"/);
});

test('goggles that take releases: their engines, each mod’s SHA-256, and both ways of saying where a mod came from', () => {
  const S = 'ab'.repeat(32), where = 'github:example-pilot/ten-rings@';
  const l = said(`mod.a1: 1.2.0 0123abcd ok\nsum.a1: ${S}\nfrom.a1: ${where}v1.2.0 sha256:${S}\n`
    + `mod.b1: 1.0.0 0123abcd ok\nsum.b1: not a sum\nfrom.b1: ${where}${A} v1.0.0\n`
    + `mod.c1: 1.0.0 0123abcd ok\nsum.c1: ${S.toUpperCase()}\nfrom.c1: ${where}v1.2.0 sha256:${S.slice(1)}\n`
    + `mod.d1: 1.0.0 0123abcd ok\nfrom.d1: ${where}v1.2.0 sha256:${S} more\n`);
  assert.deepEqual([l.api, l.most, l.engines, l.releases], ['1.0', 4194304, ['luau', 'program'], true]);
  assert.deepEqual(l.list.map((x) => [x.id, x.sum ?? null, x.from]), [
    ['a1', S, { owner: 'example-pilot', repo: 'ten-rings', tag: 'v1.2.0', sha256: S }],
    ['b1', null, { owner: 'example-pilot', repo: 'ten-rings', commit: A, ref: 'v1.0.0' }],
    ['c1', null, null],
    ['d1', null, null],
  ]);
  // goggles that send no "engines:" run scripts only, and take no release's origin
  const old = parseList('api: 0.1\nmost: 524288\ntakes.ar-game: AR games\n');
  assert.deepEqual([old.engines, old.releases, old.most], [['luau'], false, 524288]);
  assert.deepEqual(parseList('engines: luau Bad! program luau x\n').engines, ['luau', 'program', 'x']);
  assert.deepEqual([parseList('engines: \n').engines, parseList('engines: \n').releases], [[], true]);
  // the line itself: either form, 260 characters at the most
  const release = { owner: 'example-pilot', repo: 'ten-rings', tag: 'v1.2.0', sha256: S }, commit = { owner: 'example-pilot', repo: 'ten-rings', commit: A, ref: 'v1.0.0' };
  assert.equal(fromText(release), `${where}v1.2.0 sha256:${S}`); assert.deepEqual(parseFrom(fromText(release)), release);
  assert.equal(fromText(commit), `${where}${A} v1.0.0`); assert.deepEqual(parseFrom(fromText(commit)), commit);
  assert.equal(fromText({ ...release, tag: 'fix#3' }), '');   // (a release has no way of leaving its tag out)
  assert.equal(fromText({ ...release, sha256: 'abc' }), '');
  assert.deepEqual(parseFrom(`${where}${A} sha256:${S}`), { owner: 'example-pilot', repo: 'ten-rings', tag: A, sha256: S });   // (a tag that looks like a commit is still a tag, with a SHA-256 after it)
  const long = (n) => `github:${'o'.repeat(39)}/${'r'.repeat(80)}@${A} ${'t'.repeat(n)}`;
  assert.deepEqual([long(91).length, parseFrom(long(91))?.ref.length, long(92).length, parseFrom(long(92))], [260, 91, 261, null]);
  // what each age of goggles is told
  const first = parseList('api: 0.1\n');
  assert.deepEqual([fromFor(l, release), fromFor(l, commit), fromFor(l, null)], [`${where}v1.2.0 sha256:${S}`, `${where}${A} v1.0.0`, '']);
  assert.deepEqual([fromFor(old, release, B), fromFor(old, release), fromFor(old, commit)], [`${where}${B} v1.2.0`, '', `${where}${A} v1.0.0`]);
  assert.deepEqual([fromFor(first, release, B), fromFor(first, commit)], ['', '']);
});

test('where a mod came from is written only in words the goggles take: a tag or branch with @ or : in it goes by its commit', async () => {
  const S = 'ab'.repeat(32), f = { owner: 'example-pilot', repo: 'ten-rings', commit: A, ref: 'v1.0.0' }, base = `github:example-pilot/ten-rings@${A}`;
  // (kestrel-gnd's from_ok: a tag or branch is A-Z a-z 0-9 . _ / - and no more)
  for (const ref of ['feature@2', 'ten-rings@1.2.0', 'a:b', 'sha256:x']) {
    assert.equal(fromText({ ...f, ref }), base, ref);   // at a commit: the commit says it all
    assert.equal(fromText({ owner: f.owner, repo: f.repo, tag: ref, sha256: S }), '', ref);
    assert.equal(parseFrom(`${base} ${ref}`), null, ref);
    assert.equal(readRelease({ version: '1.2.0', tag: ref, sha256: S, zip: 'v1.2.0/fpvos-mod.zip', size: 1000 }), null, ref);   // no release that can be put on
  }
  assert.equal(fromText({ ...f, ref: 'work/next_2.x' }), `${base} work/next_2.x`);
  // an owner: A-Z a-z 0-9 and -, 39 at the most
  for (const owner of ['example.pilot', 'example_pilot', 'o'.repeat(40)]) assert.equal(fromText({ ...f, owner }), '', owner);
  assert.equal(fromText({ ...f, owner: 'o'.repeat(39) }), `github:${'o'.repeat(39)}/ten-rings@${A} v1.0.0`);
  // a branch "feature@2": read at its commit and put on; the goggles are told the commit, and take it
  const repos = REPOS();
  repos['example-pilot/ten-rings'].branches['feature@2'] = C;
  let got = await fetchMod('example-pilot/ten-rings@feature@2', { fetch: github(repos).fetch });
  assert.deepEqual(got.from, { owner: 'example-pilot', repo: 'ten-rings', commit: C, ref: 'feature@2' });
  let { session, g } = await goggle({}, NEW);
  let l = await sendMod(session, got.zip, { from: got.from });
  assert.deepEqual(l.list.map((x) => [x.id, x.version, x.from]), [['ten-rings', '1.2.0', { owner: 'example-pilot', repo: 'ten-rings', commit: C, ref: '' }]]);
  assert.deepEqual(g.asked.filter((a) => a.startsWith('mods: from')), [`mods: from github:example-pilot/ten-rings@${C}`]);
  // a release whose tag has an @: not put on as that release (the goggles would refuse it after all of it was sent), but read at the tag's commit
  const { repo, releases, list } = await released('ten-rings', 'TEN RINGS', [['1.2.0']]);
  releases[0].tag = 'ten-rings@1.2.0'; repo.tags['ten-rings@1.2.0'] = releases[0].commit; list();
  got = await fetchMod('example-pilot/ten-rings@ten-rings@1.2.0', { fetch: github({ 'example-pilot/ten-rings': repo }).fetch });
  assert.deepEqual(got.from, { owner: 'example-pilot', repo: 'ten-rings', commit: releases[0].commit, ref: 'ten-rings@1.2.0' });
  ({ session, g } = await goggle({}, NEW));
  l = await sendMod(session, got.zip, { from: got.from });
  assert.deepEqual([l.list.map((x) => [x.id, x.from?.commit]), g.asked.filter((a) => a.startsWith('mods: from'))], [[['ten-rings', releases[0].commit]], [`mods: from github:example-pilot/ten-rings@${releases[0].commit}`]]);
});

test('a release goes on with its tag and SHA-256; a zip that is not the one named is refused; older goggles are told what they take', async () => {
  const { repo } = await released('ten-rings', 'TEN RINGS', [['1.2.0']]);
  const got = await fetchMod('example-pilot/ten-rings', { fetch: github({ 'example-pilot/ten-rings': repo }).fetch });
  let { session, g } = await goggle({}, NEW);
  let l = await readList(session);
  assert.deepEqual([l.most, l.engines, l.releases, l.api], [4194304, ['luau', 'program'], true, '1.0']);
  l = await sendMod(session, got.zip, { from: got.from, commit: got.release.commit });
  assert.deepEqual(l.list.map((x) => [x.id, x.version, x.from, x.sum]), [['ten-rings', '1.2.0', got.from, got.sha256]]);
  const line = `mods: from github:example-pilot/ten-rings@v1.2.0 sha256:${got.sha256}`;
  assert.deepEqual(g.asked.filter((a) => a.startsWith('mods:')).slice(-2), [line, 'mods: install']);
  assert.ok(line.length - 'mods: from '.length <= 260);
  assert.deepEqual(g.mods['ten-rings'].zip, repo.dist['v1.2.0/fpvos-mod.zip']);   // the release's very bytes
  // the goggles work out the SHA-256 of what came: not the one named, not put on
  await assert.rejects(sendMod(session, got.zip, { from: { ...got.from, sha256: 'f'.repeat(64) } }), /^Error: The zip is not the one that release names\.$/);
  assert.deepEqual(g.taken, ['ten-rings']);
  // goggles from before releases, which keep a commit: told the commit the tag names, and the tag; when that is not known, nothing
  ({ session, g } = await goggle({}, MODKIT));
  l = await sendMod(session, got.zip, { from: got.from, commit: got.release.commit });
  assert.deepEqual([l.list[0].from, l.list[0].sum], [{ owner: 'example-pilot', repo: 'ten-rings', commit: got.release.commit, ref: 'v1.2.0' }, undefined]);
  assert.deepEqual(g.asked.filter((a) => a.startsWith('mods: from')), [`mods: from github:example-pilot/ten-rings@${got.release.commit} v1.2.0`]);
  l = await sendMod(session, got.zip, { from: got.from });
  assert.deepEqual([l.list[0].from, g.asked.filter((a) => a.startsWith('mods: from')).length], [null, 1]);
  // the first goggles: never told, and the release goes on all the same
  ({ session, g } = await goggle({}));
  l = await sendMod(session, got.zip, { from: got.from, commit: got.release.commit });
  assert.deepEqual([l.list.map((x) => [x.id, x.version, x.from]), g.asked.filter((a) => a.startsWith('mods: from'))], [[['ten-rings', '1.2.0', null]], []]);
  // how large a zip may be is what the goggles say: 32 MB onto a card, 4 MB without, 512 KB before
  const big = await packFiles(mod('big-mod', {}, { 'assets/a.mesh': noise(600 << 10) }));
  await assert.rejects(sendMod(session, big.zip), /^Error: This mod is 60\d KB, and these goggles take 512 KB at the most over USB\./);
  ({ session, g } = await goggle({}, NEW));
  l = await sendMod(session, big.zip);
  assert.deepEqual(l.list.map((x) => [x.id, x.mark]), [['big-mod', big.mark]]);
  await assert.rejects(sendMod(session, new Uint8Array((4 << 20) + 1)), /^Error: This mod is just over 4 MB, and these goggles take 4 MB at the most over USB\./);
});

test('a repository with releases: the list on its branch "dist", the newest release these goggles can run, its zip checked and carried as it is', async () => {
  const { repo, releases } = await released('ten-rings', 'TEN RINGS', [['1.0.0'], ['1.1.0', { source: { 'rules.luau': 'return {}' } }], ['1.2.0', { more: { devices: ['soc:ar9311'] } }]]);
  const [r120, r110, r100] = releases, at = (r) => ({ owner: 'example-pilot', repo: 'ten-rings', tag: r.tag, sha256: r.sha256 });
  let gh = github({ 'example-pilot/ten-rings': repo });
  // no goggles to go by: the newest. Two requests, neither of them counted.
  let got = await fetchMod('https://github.com/example-pilot/ten-rings', { fetch: gh.fetch });
  assert.deepEqual(got.from, at(r120));
  assert.deepEqual([got.apiCalls, gh.api(), got.untouched, got.sha256, got.size, got.manifest.version], [0, 0, true, r120.sha256, r120.size, '1.2.0']);
  assert.deepEqual(gh.paths(), ['raw/dist/index.json', 'raw/dist/v1.2.0/fpvos-mod.zip']);
  assert.deepEqual(got.zip, repo.dist['v1.2.0/fpvos-mod.zip']);
  assert.deepEqual(got.release, r120);
  // goggles on another chip than 1.2.0 is for: the newest they can run
  got = await fetchMod('example-pilot/ten-rings', { fetch: gh.fetch, goggles: said() });
  assert.deepEqual([got.from, got.manifest.version, got.files], [at(r110), '1.1.0', ['mod.json', 'main.luau', 'README.md', 'rules.luau']]);
  assert.equal(previewOf(got, said()).blocked, '');
  // a tag asked for: that release, whatever the goggles (the card says when it cannot go on them)
  for (const address of ['example-pilot/ten-rings@v1.0.0', 'https://github.com/example-pilot/ten-rings/releases/tag/v1.0.0', 'example-pilot/ten-rings@1.0.0']) {
    gh = github({ 'example-pilot/ten-rings': repo });
    got = await fetchMod(address, { fetch: gh.fetch, goggles: said() });
    assert.deepEqual([got.from, got.apiCalls, gh.api()], [at(r100), 0, 0], address);
  }
  got = await fetchMod('example-pilot/ten-rings@v1.2.0', { fetch: gh.fetch, goggles: said() });
  assert.deepEqual([got.from.tag, previewOf(got, said()).blocked], ['v1.2.0', 'TEN RINGS is not for these goggles: its "devices" lists soc:ar9311.']);
  // no release these goggles can run (their fpvOS is older than every one's API): the newest all the same, and the goggles' own word when it is sent
  got = await fetchMod('example-pilot/ten-rings', { fetch: gh.fetch, goggles: said('', 'api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\nmost: 524288\n') });
  assert.equal(got.from.tag, 'v1.2.0');
  // a branch asked for is no release: read file by file at its commit, as before releases
  gh = github({ 'example-pilot/ten-rings': repo });
  got = await fetchMod('https://github.com/example-pilot/ten-rings/tree/main', { fetch: gh.fetch });
  assert.deepEqual([got.from, got.apiCalls, got.untouched], [{ owner: 'example-pilot', repo: 'ten-rings', commit: r120.commit, ref: 'main' }, 2, false]);
  // ... and packed here to the very zip the release is: the kit and the Companion pack alike
  assert.equal(got.sha256, r120.sha256);
  // what the list says of each release, and what the goggles are asked to run
  assert.deepEqual([cannotRun(r120, 'ar-game', said()), cannotRun(r110, 'ar-game', said()), cannotRun(r110, 'ar-game', null)], ['It is not for these goggles.', '', '']);
  assert.equal(cannotRun(r110, 'ar-game', said('', 'api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\n')), 'It needs a newer fpvOS on the goggles.');
  assert.equal(cannotRun({ ...r110, api: '0.1' }, 'ar-game', said('', 'api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\n')), '');
  assert.equal(cannotRun({ ...r110, devices: ['caddx-ascent-vrx-pro'], socs: [] }, 'ar-game', said()), '');
  assert.equal(cannotRun({ ...r110, engine: 'program' }, 'ar-game', said('', 'api: 1.0\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\ntakes.ar-game: AR games\n')), 'These goggles do not run a mod with a program of its own: update their fpvOS first.');
  assert.equal(cannotRun({ ...r110, engine: 'program', socs: ['ar9311'] }, 'ar-game', said()), 'It has no program built for these goggles.');
  assert.equal(cannotRun(r110, 'theme', said()), 'Themes: not on these goggles yet.');
  assert.equal(cannotRun(r110, 'sound-pack', said()), 'These goggles do not take this kind of mod.');
  assert.equal(cannotRun(r110, 'theme', parseList('api: 0.1\n')), 'These goggles take AR games only: update their fpvOS first.');
  assert.deepEqual([apiNewer('1.1', '1.0'), apiNewer('1.0', '1.0'), apiNewer('0.1', '1.0'), apiNewer('2.0', '1.9'), apiNewer('1.10', '1.9'), apiNewer('', '1.0'), apiNewer('1.0', '')], [true, false, false, true, true, false, false]);
});

test('a release that is not what its list says is not taken; a list that is not right is said', async () => {
  const make = () => released('ten-rings', 'TEN RINGS', [['1.0.0']]);
  const read = (repo, address = 'example-pilot/ten-rings') => fetchMod(address, { fetch: github({ 'example-pilot/ten-rings': repo }).fetch });
  const NOT = /^Error: The zip of example-pilot\/ten-rings v1\.0\.0 is not the one that release names\.$/;
  // another zip on the branch than the one the list names; one byte of it changed; the list naming another size
  let { repo, releases, list } = await make();
  repo.dist['v1.0.0/fpvos-mod.zip'] = (await packFiles(mod('ten-rings', { kind: 'ar-game' }, { 'extra.luau': te.encode('x') }))).zip;
  await assert.rejects(read(repo), NOT);
  ({ repo, releases, list } = await make());
  repo.dist['v1.0.0/fpvos-mod.zip'] = repo.dist['v1.0.0/fpvos-mod.zip'].map((b, i) => (i === 40 ? b ^ 1 : b));
  await assert.rejects(read(repo), NOT);
  ({ repo, releases, list } = await make());
  releases[0].size += 1; list();
  await assert.rejects(read(repo), NOT);
  // the zip gone from the branch
  ({ repo, releases, list } = await make());
  delete repo.dist['v1.0.0/fpvos-mod.zip'];
  await assert.rejects(read(repo), /^Error: The zip of example-pilot\/ten-rings v1\.0\.0 is not there \(v1\.0\.0\/fpvos-mod\.zip\)\.$/);
  // a zip that is the size and SHA-256 named, and another mod, or another version, than the list says
  const swap = async (files) => { const made = await make(), p = await packFiles(files); made.repo.dist['v1.0.0/fpvos-mod.zip'] = p.zip; Object.assign(made.releases[0], { sha256: p.sha256, size: p.size }); made.list(); return made.repo; };
  await assert.rejects(read(await swap(mod('hover-test'))), /^Error: The zip of example-pilot\/ten-rings v1\.0\.0 is another mod than that release says: hover-test 1\.0\.0\.$/);
  await assert.rejects(read(await swap(mod('ten-rings', { version: '9.0.0' }))), /is another mod than that release says: ten-rings 9\.0\.0\./);
  // ... and one that is not packed as the kit packs (it would have to be packed again, which a release never is)
  ({ repo, releases, list } = await make());
  const loose = otherZip(mod('ten-rings'));
  repo.dist['v1.0.0/fpvos-mod.zip'] = loose; Object.assign(releases[0], { sha256: await sha256Of(loose), size: loose.length }); list();
  await assert.rejects(read(repo), /^Error: The zip of example-pilot\/ten-rings v1\.0\.0 is not packed the way fpvOS ModKit packs a mod\.$/);
  // the list itself: not one, of a later kind, and one with no release that can be used (then the repository is read file by file, as with none)
  ({ repo } = await make()); repo.dist['index.json'] = '<html>not found</html>';
  await assert.rejects(read(repo), /^Error: The list of releases of example-pilot\/ten-rings cannot be read: it is not one fpvOS ModKit made\.$/);
  ({ repo } = await make()); repo.dist['index.json'] = JSON.stringify({ format: 2, id: 'ten-rings', releases: [] });
  await assert.rejects(read(repo), /^Error: The list of releases of example-pilot\/ten-rings is of a kind this Companion does not know\. It may need a newer Companion\.$/);
  ({ repo, releases } = await make()); repo.dist['index.json'] = JSON.stringify({ format: 1, id: 'ten-rings', kind: 'ar-game', name: 'TEN RINGS', releases: [{ ...releases[0], zip: '../../other/zip' }] });
  assert.deepEqual((await read(repo)).from, { owner: 'example-pilot', repo: 'ten-rings', commit: releases[0].commit, ref: 'v1.0.0' });
  // a line of the list, field by field: what is not right makes it no release, what is not known is left out
  const ok = releases[0];
  for (const bad of [null, 'x', [], {}, { ...ok, zip: '../x.zip' }, { ...ok, zip: '/abs.zip' }, { ...ok, zip: 'a//b.zip' }, { ...ok, zip: 'https://example.org/x.zip' }, { ...ok, zip: 'a b.zip' }, { ...ok, sha256: 'F'.repeat(64) }, { ...ok, sha256: 'abc' },
    { ...ok, size: 9e9 }, { ...ok, size: '12' }, { ...ok, size: 12.5 }, { ...ok, size: -1 }, { ...ok, version: '1.0' }, { ...ok, version: 1 }, { ...ok, tag: 'v1 0' }, { ...ok, tag: 't'.repeat(101) }]) assert.equal(readRelease(bad), null, JSON.stringify(bad));
  assert.deepEqual(readRelease({ ...ok, api: 7, engine: 'Bad Engine', devices: 'x', socs: ['rk3568', 'BAD', 5, 'rk3568'], commit: 'zz', date: 'soon', extra: { a: 1 } }), { ...ok, api: '', engine: '', devices: [], socs: ['rk3568'], commit: '', date: '' });
  assert.deepEqual(readRelease(ok), ok);
  // newest first by its numbers, however the list was written; a mod's name is text and no more
  const index = readIndex(JSON.stringify({ format: 1, id: 'ten-rings', name: 'TEN\u0000RINGS\n<b>' + 'x'.repeat(80), releases: [{ ...ok, version: '1.9.0' }, { ...ok, version: '1.10.0' }, 'x', { ...ok, version: '0.9.0' }] }));
  assert.deepEqual([index.kind, index.name, index.releases.map((r) => r.version)], ['ar-game', 'TEN RINGS <b>xxxxxxxxxxx', ['1.10.0', '1.9.0', '0.9.0']]);
  assert.throws(() => readIndex(JSON.stringify({ format: 1, id: 'Bad Id', releases: [] })), /cannot be read/);
});

test('what the card says of a release’s place in the catalog; GitHub is never asked for a build record', async () => {
  const from = { owner: 'example-pilot', repo: 'ten-rings', tag: 'v1.0.0', sha256: 'ab'.repeat(32) }, packed = { from };
  // the catalog read: listed with its build checked, listed, or not in it
  assert.equal(checkOf(packed, { catalog: 'read', listed: { level: 'listed', attested: true } }), 'Approved by us, in the fpvOS catalog, build checked');
  assert.equal(checkOf(packed, { catalog: 'read', listed: { level: 'official', attested: false } }), 'Approved by us, in the fpvOS catalog');
  assert.equal(checkOf(packed, { catalog: 'read', listed: { level: 'listed', attested: 'yes' } }), 'Approved by us, in the fpvOS catalog');
  assert.equal(checkOf(packed, { catalog: 'read' }), 'Not approved by us: this file is not in the fpvOS catalog');
  // not read: said, since nobody knows
  assert.deepEqual([checkOf(packed, { catalog: 'unread' }), checkOf(packed)], Array(2).fill('Not known: the fpvOS catalog was not read'));
  // one read file by file is no release we approved; a zip file may be the very one
  assert.equal(checkOf({ from: { owner: 'example-pilot', repo: 'ten-rings', commit: A, ref: '' } }, { catalog: 'read' }), 'Not approved by us: this file is not in the fpvOS catalog');
  assert.equal(checkOf({ from: null }, { catalog: 'read', listed: { level: 'official', attested: true } }), 'Approved by us, in the fpvOS catalog, build checked');
  // the page reads no build record: there is nothing here that would, and no word of one in what it says
  assert.deepEqual(Object.keys(sources).filter((k) => /attest|record/i.test(k)), []);
  for (const file of ['sources.js', 'preview.js', 'mods-view.js', 'catalog.js', 'goggles.js', 'pack.js']) {
    const text = readFileSync(new URL(`../mods/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /attestations\/|readAttestation|recordMatches/, file);
  }
});

test('a mod with a program of its own: put on from the catalog only, on goggles that run programs and have its chip', async () => {
  const { repo, releases } = await released('ring-race', 'RING RACE', [['1.0.0', { more: { engine: 'program' }, built: { 'bin/rk3568/main': noise(4000) } }]]);
  const R = releases[0], from = { owner: 'example-pilot', repo: 'ring-race', tag: 'v1.0.0', sha256: R.sha256 };
  assert.deepEqual([R.engine, R.socs], ['program', ['rk3568']]);
  const gh = github({ 'example-pilot/ring-race': repo });
  const got = await fetchMod('example-pilot/ring-race', { fetch: gh.fetch, goggles: said() });
  assert.deepEqual([got.from, got.apiCalls, got.socs, got.manifest.engine, got.untouched], [from, 0, ['rk3568'], 'program', true]);
  assert.deepEqual(got.files, ['mod.json', 'README.md', 'bin/rk3568/main']);   // (not what it was built from)
  assert.deepEqual([PROGRAM_FROM_CATALOG, PROGRAM_NO_CATALOG], ['A mod with a program of its own is put on from the catalog only: that is where its build is checked.',
    'The catalog cannot be read right now, and a mod with a program of its own is put on from it only.']);
  const entry = (attested, more = {}) => readCatalog(JSON.stringify({ format: 1, mods: [{ repo: 'example-pilot/ring-race', level: 'listed', id: 'ring-race', kind: 'ar-game', name: 'RING RACE', releases: [{ ...R, checked: true, attested, ...more }], ...more.mod }] }));
  const card = (catalog, state = catalog ? 'read' : 'unread', goggles = said(), mod = got) => previewOf(mod, goggles, { listed: listedAs(catalog, mod.from), catalog: state });
  // the catalog lists this very zip with its build checked: it goes on, and the card says so
  let p = card(entry(true));
  assert.equal(p.blocked, '');
  assert.deepEqual(p.rows, [['Version', '1.0.0'], ['Kind', 'AR game'], ['By', 'Example Pilot'], ['Repository', 'example-pilot/ring-race'], ['Tag', 'v1.0.0'], ['SHA-256', `${R.sha256.slice(0, 12)}…`], ['Check', 'Approved by us, in the fpvOS catalog, build checked'],
    ['Files', `3 files, ${Math.round(got.size / 1024)} KB`], ['Picture', 'None: the goggles show a drawing'], ['For these goggles', 'Yes'], ['On the goggles', 'New: not on the goggles yet']]);
  // not in it: the Check line says why, and that is what blocks it
  for (const catalog of [readCatalog(JSON.stringify({ format: 1, mods: [] })), entry(true, { sha256: 'e'.repeat(64) }), entry(true, { mod: { repo: 'someone-else/ring-race' } })]) {
    p = card(catalog);
    assert.deepEqual([p.blocked, row(p, 'Check')], [PROGRAM_FROM_CATALOG, PROGRAM_FROM_CATALOG]);
  }
  // listed, its build not checked there (anything but true is not checked)
  for (const attested of [false, 'true', 1, undefined]) {
    p = card(entry(attested));
    assert.deepEqual([p.blocked, row(p, 'Check')], Array(2).fill('It is in the fpvOS catalog, but its build is not checked there yet: a mod with a program of its own is put on only once it is.'), String(attested));
  }
  // the catalog not read: said, and nothing goes on (not even with an entry handed over by mistake)
  for (const state of ['unread']) {
    p = card(null, state);
    assert.deepEqual([p.blocked, row(p, 'Check')], [PROGRAM_NO_CATALOG, PROGRAM_NO_CATALOG], state);
    assert.equal(previewOf(got, said(), { listed: { level: 'official', attested: true }, catalog: state }).blocked, PROGRAM_NO_CATALOG);
  }
  assert.equal(previewOf(got, said()).blocked, PROGRAM_NO_CATALOG);
  // goggles that run no programs, goggles with another chip, goggles that did not say their chip
  const NO_PROGRAMS = 'These goggles do not run a mod with a program of its own: update their fpvOS first.';
  for (const goggles of [said('', 'api: 1.0\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\ntakes.ar-game: AR games\n'), said('', 'api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\n'),
    said('', 'api: 1.0\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\nengines: luau\ntakes.ar-game: AR games\n')]) {
    p = card(entry(true), 'read', goggles);
    assert.deepEqual([p.blocked, row(p, 'Check')], [NO_PROGRAMS, NO_PROGRAMS]);
  }
  const all = { ...got, manifest: { ...got.manifest, devices: ['soc:rk3568', 'soc:ar9311'] } };
  assert.equal(card(entry(true), 'read', said('', 'api: 1.0\ndevice: other-goggles\nsoc: ar9311\nengines: luau program\ntakes.ar-game: AR games\n'), all).blocked, 'RING RACE has no program built for these goggles (ar9311): it has one for rk3568.');
  assert.equal(programWhy(got, { engines: ['luau', 'program'], soc: '' }, { listed: { attested: true }, catalog: 'read' }), 'The goggles did not say which chip they have, so a mod with a program of its own cannot be put on.');
  assert.equal(programWhy(got, { engines: ['luau', 'program'], soc: 'rk3568' }, { listed: { attested: true }, catalog: 'read' }), '');
  // its zip as a file, whatever the catalog says: there is no telling which release it is
  const file = { ...await packZip(new Blob([got.zip])), from: null };
  assert.equal(file.untouched, true);
  p = previewOf(file, said(), { file: 'fpvos-mod.zip', listed: { level: 'official', attested: true }, catalog: 'read' });
  assert.deepEqual([p.blocked, p.rows.slice(3, 5)], [PROGRAM_FROM_CATALOG, [['From', 'The zip file fpvos-mod.zip'], ['Check', PROGRAM_FROM_CATALOG]]]);
  // a repository with no release of it, and a branch of one that has: nothing built there
  const bare = { ...repo, dist: undefined };
  const NOTHING = /^Error: The mod in example-pilot\/ring-race has a program of its own, which has to be built first: such a mod is put on from the catalog only\.$/;
  const g2 = github({ 'example-pilot/ring-race': bare });
  await assert.rejects(fetchMod('example-pilot/ring-race', { fetch: g2.fetch }), NOTHING);
  assert.deepEqual(g2.paths().filter((x) => x.startsWith('raw/')), ['raw/dist/index.json', `raw/${R.commit}/mod.json`]);   // (mod.json says it: nothing more is read)
  await assert.rejects(fetchMod('https://github.com/example-pilot/ring-race/tree/main', { fetch: gh.fetch }), NOTHING);
  await assert.rejects(checkSource(got, { fetch: gh.fetch }), /^Error: A mod with a program of its own is built from its source: the two cannot be compared here\.$/);
  // in all of this GitHub was asked for no build record
  assert.deepEqual([...gh.asked, ...g2.asked].filter((a) => /attestation/.test(a.path)), []);
  // put on goggles that run programs, with which release it is; they refuse it themselves without
  let { session, g } = await goggle({}, NEW);
  let l = await sendMod(session, got.zip, { from: got.from, commit: R.commit });
  assert.deepEqual(l.list.map((x) => [x.id, x.ok, x.from, x.sum]), [['ring-race', true, from, R.sha256]]);
  assert.deepEqual(g.unpacked(g.mods['ring-race'].zip)['bin/rk3568/main'], noise(4000));
  await assert.rejects(sendMod(session, got.zip), /^Error: A program mod is put on only as a release: where it came from was not said\.$/);
  ({ session, g } = await goggle({}, MODKIT));
  await assert.rejects(sendMod(session, got.zip, { from: got.from, commit: R.commit }), /"engine": write "luau"/);
});

test('a script mod’s release compared with its source at the tag, when the pilot asks', async () => {
  const { repo, releases } = await released('ten-rings', 'TEN RINGS', [['1.0.0', { source: { 'rules.luau': 'return {}' } }]]);
  const R = releases[0], gh = github({ 'example-pilot/ten-rings': repo });
  const got = await fetchMod('example-pilot/ten-rings', { fetch: gh.fetch });
  // the files at the tag, packed here, are the release's zip
  let s = await checkSource(got, { fetch: gh.fetch });
  assert.deepEqual(s, { sourceChecked: true, differs: [], commit: R.commit, apiCalls: 2 });
  assert.deepEqual(gh.asked.filter((a) => a.host === 'api.github.com').map((a) => a.path.replace('/repos/example-pilot/ten-rings/', '')), ['commits/tags/v1.0.0', `git/trees/${R.commit}?recursive=1`]);
  assert.equal(sourceWords(s), 'The same as the source at the tag');
  assert.deepEqual(previewOf(got, said(), { catalog: 'read', source: s }).rows.slice(3, 8),
    [['Repository', 'example-pilot/ten-rings'], ['Tag', 'v1.0.0'], ['SHA-256', `${R.sha256.slice(0, 12)}…`], ['Check', 'Not approved by us: this file is not in the fpvOS catalog'], ['Source', 'The same as the source at the tag']]);
  // a script mod that is not in the catalog still goes on, as before: it is the pilot's to judge; with no catalog read that is said
  assert.equal(previewOf(got, said(), { catalog: 'read' }).blocked, '');
  assert.deepEqual([previewOf(got, said(), { source: s }).rows.slice(7, 8), previewOf(got, said()).blocked], [[['Source', 'The same as the source at the tag']], '']);
  // the tag now names other files than the ones released
  const X = sha('e'), { 'rules.luau': gone, ...rest } = repo.commits[R.commit];
  repo.commits[X] = { ...rest, 'main.luau': `${SCRIPT}-- changed after\n`, 'more.luau': 'return 1' };
  repo.tags['v1.0.0'] = X;
  s = await checkSource(got, { fetch: gh.fetch });
  assert.deepEqual(s, { sourceChecked: false, differs: [{ name: 'main.luau', how: 'changed' }, { name: 'more.luau', how: 'removed' }, { name: 'rules.luau', how: 'added' }], commit: X, apiCalls: 2 });
  assert.equal(sourceWords(s), 'Differs from the source at the tag: main.luau, more.luau (only in the source), rules.luau (only in the release)');
  assert.equal(sourceWords({ sourceChecked: false, differs: null }), 'Differs from the source at the tag');
  // only a release has a source to be compared with; a tag that is gone is said
  await assert.rejects(checkSource({ ...got, from: { owner: 'example-pilot', repo: 'ten-rings', commit: R.commit, ref: 'v1.0.0' } }, { fetch: gh.fetch }), /^Error: Only a release can be compared with its source\.$/);
  delete repo.tags['v1.0.0'];
  await assert.rejects(checkSource(got, { fetch: gh.fetch }), /There is no “tags\/v1\.0\.0” in example-pilot\/ten-rings/);
});

test('a newer release, asked for: from the list of releases, with no counted question', async () => {
  const { repo, releases } = await released('ten-rings', 'TEN RINGS', [['1.0.0'], ['1.1.0', { source: { 'main.luau': `${SCRIPT}-- faster rings\n`, 'rules.luau': 'return {}' } }], ['1.2.0', { more: { devices: ['soc:ar9311'] } }]]);
  const [r120, r110, r100] = releases, at = (r) => ({ owner: 'example-pilot', repo: 'ten-rings', tag: r.tag, sha256: r.sha256 });
  // put on at v1.0.0; the newest these goggles can run is 1.1.0 (1.2.0 is for another chip)
  let gh = github({ 'example-pilot/ten-rings': repo });
  let got = await checkNewer(at(r100), { fetch: gh.fetch, id: 'ten-rings', goggles: said() });
  assert.deepEqual([got.from, got.manifest.version, got.apiCalls, gh.api(), got.untouched], [at(r110), '1.1.0', 0, 0, true]);
  assert.deepEqual(got.changed, [{ name: 'main.luau', how: 'changed' }, { name: 'mod.json', how: 'changed' }, { name: 'rules.luau', how: 'added' }]);
  assert.deepEqual(gh.paths(), ['raw/dist/index.json', 'raw/dist/v1.1.0/fpvos-mod.zip', 'raw/dist/v1.0.0/fpvos-mod.zip']);
  const p = previewOf(got, said(`mod.ten-rings: 1.0.0 0123abcd ok\nfrom.ten-rings: ${fromText(at(r100))}\n`), { catalog: 'unread' });
  assert.deepEqual(p.rows.slice(-2), [['On the goggles', '1.0.0 → 1.1.0'], ['Files changed', 'main.luau, mod.json, rules.luau (new)']]);
  // nothing newer that they can run: one request, nothing downloaded
  gh = github({ 'example-pilot/ten-rings': repo });
  assert.equal(await checkNewer(at(r110), { fetch: gh.fetch, id: 'ten-rings', goggles: said() }), null);
  assert.deepEqual(gh.paths(), ['raw/dist/index.json']);
  // with no goggles to go by, the newest of all
  assert.deepEqual((await checkNewer(at(r110), { fetch: gh.fetch })).from, at(r120));
  assert.equal(await checkNewer(at(r120), { fetch: gh.fetch }), null);
  // the one on the goggles is no longer in the list: its tag's number is gone by, and what changed is not said
  got = await checkNewer({ ...at(r100), tag: 'v0.9.0', sha256: 'e'.repeat(64) }, { fetch: gh.fetch, goggles: said() });
  assert.deepEqual([got.from, got.changed], [at(r110), null]);
  assert.equal(await checkNewer({ ...at(r100), tag: 'v3.0.0', sha256: 'e'.repeat(64) }, { fetch: gh.fetch, goggles: said() }), null);
  // the older zip on the branch is not the one the goggles have: the newer one all the same, without the list of changes
  gh = github({ 'example-pilot/ten-rings': { ...repo, dist: { ...repo.dist, 'v1.0.0/fpvos-mod.zip': repo.dist['v1.1.0/fpvos-mod.zip'] } } });
  assert.equal((await checkNewer(at(r100), { fetch: gh.fetch, goggles: said() })).changed, null);
  // the list gone, or another mod's now
  await assert.rejects(checkNewer(at(r100), { fetch: github({ 'example-pilot/ten-rings': { ...repo, dist: undefined } }).fetch }), /^Error: example-pilot\/ten-rings has no list of releases now\.$/);
  await assert.rejects(checkNewer(at(r100), { fetch: gh.fetch, id: 'hover-test' }), /^Error: example-pilot\/ten-rings has another mod now \(TEN RINGS\)\.$/);
});

test('the catalog: a file of the Companion’s own; read, checked field by field, and matched to the goggles', async () => {
  // the one in the repository, beside the module that reads it, made from the list kept by hand
  assert.equal(CATALOG, new URL('../mods/catalog.json', import.meta.url).href);
  const file = JSON.parse(readFileSync(new URL(CATALOG), 'utf8')), byHand = JSON.parse(readFileSync(new URL('../tools/mods-list.json', import.meta.url), 'utf8'));
  const own = readCatalog(JSON.stringify(file));
  assert.ok(own.made);
  assert.deepEqual([own.mods.length, own.mods.map((m) => m.releases.length)], [file.mods.length, file.mods.map((m) => m.releases.filter((r) => !m.withdrawn.includes(r.version)).length)]);   // (nothing of it is left out)
  assert.deepEqual(file.mods.filter((m) => !byHand.some((x) => x.repo === m.repo && x.level === m.level)), []);
  // three listed mods: a script with a release for another chip, a program, a theme
  const rings = await released('ten-rings', 'TEN RINGS', [['1.0.0'], ['1.1.0', { source: { 'rules.luau': 'return {}' } }], ['1.2.0', { more: { devices: ['soc:ar9311'] } }]]);
  const race = await released('ring-race', 'RING RACE', [['1.0.0', { more: { engine: 'program' }, built: { 'bin/rk3568/main': noise(4000) } }]]);
  const ink = await released('night-ink', 'NIGHT INK', [['2.0.0']], { kind: 'theme' });
  const listed = (r, more = {}) => ({ ...r, checked: true, attested: true, ...more });
  const entry = (repo, level, made, more = {}) => ({ repo, level, id: JSON.parse(made.repo.dist['index.json']).id, kind: JSON.parse(made.repo.dist['index.json']).kind, name: JSON.parse(made.repo.dist['index.json']).name,
    author: 'Example Pilot', summary: 'Ten rings to fly through, one after the other.', picture: '', releases: made.releases.map((r) => listed(r)), withdrawn: [], ...more });
  const text = JSON.stringify({ format: 1, made: '2026-01-02T04:00:00Z', mods: [entry('example-pilot/ten-rings', 'listed', rings), entry('example-pilot/ring-race', 'official', race), entry('example-pilot/night-ink', 'listed', ink)] });
  const asked = [];
  const catalog = await fetchCatalog({ fetch: async (url) => { asked.push(url); return new Response(text); } });
  assert.deepEqual(asked, [CATALOG]);
  assert.equal(catalog.made, '2026-01-02T04:00:00Z');
  assert.deepEqual(catalog.mods.map((m) => [m.repo, m.level, m.id, m.kind, m.name, m.author, m.releases.map((r) => `${r.version}${r.attested ? '' : '?'}`)]), [
    ['example-pilot/ten-rings', 'listed', 'ten-rings', 'ar-game', 'TEN RINGS', 'Example Pilot', ['1.2.0', '1.1.0', '1.0.0']],
    ['example-pilot/ring-race', 'official', 'ring-race', 'ar-game', 'RING RACE', 'Example Pilot', ['1.0.0']],
    ['example-pilot/night-ink', 'listed', 'night-ink', 'theme', 'NIGHT INK', 'Example Pilot', ['2.0.0']]]);
  assert.deepEqual(Object.keys(catalog.mods[0]), ['repo', 'level', 'id', 'kind', 'name', 'author', 'summary', 'help', 'plays', 'options', 'picture', 'maps', 'courses', 'releases', 'withdrawn']);   // (and nothing else of the file)
  // what it offers goggles that take releases: per mod the newest release they can run, or why none
  const offers = (g) => offersFor(catalog, g).map((o) => [o.mod.id, o.release?.version ?? null, o.why, o.state]);
  assert.deepEqual(offers(said()), [['ten-rings', '1.1.0', '', 'new'], ['ring-race', '1.0.0', '', 'new'], ['night-ink', null, 'Themes: not on these goggles yet.', 'new']]);
  assert.deepEqual(offers(null), [['ten-rings', '1.2.0', '', 'new'], ['ring-race', '1.0.0', '', 'new'], ['night-ink', '2.0.0', '', 'new']]);
  // goggles from before releases (their API is older; they run no programs), the first goggles, and goggles with another chip
  assert.deepEqual(offers(parseList('api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\nmost: 524288\ntakes.ar-game: AR games\n')),
    [['ten-rings', null, 'It needs a newer fpvOS on the goggles.', 'new'], ['ring-race', null, 'These goggles do not run a mod with a program of its own: update their fpvOS first.', 'new'], ['night-ink', null, 'These goggles do not take this kind of mod.', 'new']]);   // (the newest ten-rings is for another chip; a newer fpvOS would run the one before it, and that is what is said)
  assert.deepEqual(offers(parseList('api: 0.1\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\nmost: 524288\n')).map((o) => o[2]),
    ['It needs a newer fpvOS on the goggles.', 'These goggles do not run a mod with a program of its own: update their fpvOS first.', 'These goggles take AR games only: update their fpvOS first.']);
  assert.deepEqual(offers(said('', 'api: 1.0\ndevice: other-goggles\nsoc: ar9311\nengines: luau program\ntakes.ar-game: AR games\ntakes.theme: Themes\n')),
    [['ten-rings', '1.2.0', '', 'new'], ['ring-race', null, 'It has no program built for these goggles.', 'new'], ['night-ink', null, 'It is not for these goggles.', 'new']]);
  // against what is on the goggles: a newer listed release, with no request at all
  const at = (owner, r) => fromText({ owner, repo: 'ten-rings', tag: r.tag, sha256: r.sha256 });
  const [r120, r110, r100] = rings.releases;
  const on = said(`mod.ten-rings: 1.0.0 0123abcd ok\nname.ten-rings: TEN RINGS\nfrom.ten-rings: ${at('example-pilot', r100)}\nmod.ring-race: 1.0.0 0123abcd ok\nfrom.ring-race: github:example-pilot/ring-race@v1.0.0 sha256:${race.releases[0].sha256}\n`);
  assert.deepEqual(offersFor(catalog, on).map((o) => [o.mod.id, o.state, o.was?.version ?? null]), [['ten-rings', 'newer', '1.0.0'], ['ring-race', 'on', '1.0.0'], ['night-ink', 'new', null]]);
  assert.deepEqual(newerFor(catalog, on).map((n) => [n.id, n.name, n.was, n.release.version, n.mod.repo, n.withdrawn]), [['ten-rings', 'TEN RINGS', '1.0.0', '1.1.0', 'example-pilot/ten-rings', false]]);
  // (one read file by file from the listed repository counts too; one from a zip, or from another repository, is not the catalog's)
  assert.deepEqual(newerFor(catalog, said(`mod.ten-rings: 1.0.0 0123abcd ok\nfrom.ten-rings: github:Example-Pilot/ten-rings@${A} v1.0.0\n`)).map((n) => n.release.version), ['1.1.0']);
  assert.deepEqual(newerFor(catalog, said('mod.ten-rings: 1.0.0 0123abcd ok\n')), []);
  assert.deepEqual(newerFor(catalog, said(`mod.ten-rings: 1.0.0 0123abcd ok\nfrom.ten-rings: ${at('someone-else', r100)}\n`)), []);
  assert.deepEqual(newerFor(catalog, said(`mod.ten-rings: 1.1.0 0123abcd ok\nfrom.ten-rings: ${at('example-pilot', r110)}\n`)), []);
  assert.deepEqual([newerFor(null, on), offersFor(null, on)], [[], []]);
  // a mod of another repository that has the id of a listed one, or one from a zip, is not the catalog's either way: the catalog's own stays there to install
  const state = (more) => offersFor(catalog, said(more)).map((o) => [o.mod.id, o.state, o.was?.version ?? null])[0];
  assert.deepEqual(state(`mod.ten-rings: 99.0.0 0123abcd ok\nfrom.ten-rings: github:someone-else/ten-rings@v99.0.0 sha256:${'e'.repeat(64)}\n`), ['ten-rings', 'new', null]);
  assert.deepEqual(state(`mod.ten-rings: 1.1.0 0123abcd ok\nfrom.ten-rings: github:someone-else/other-rings@${A} main\n`), ['ten-rings', 'new', null]);
  assert.deepEqual(state('mod.ten-rings: 1.1.0 0123abcd ok\n'), ['ten-rings', 'new', null]);
  assert.deepEqual(state(`mod.ten-rings: 1.1.0 0123abcd ok\nfrom.ten-rings: ${at('Example-Pilot', r110)}\n`), ['ten-rings', 'on', '1.1.0']);
  assert.deepEqual(state(`mod.ten-rings: 1.0.0 0123abcd ok\nfrom.ten-rings: github:example-pilot/ten-rings@${A} v1.0.0\n`), ['ten-rings', 'newer', '1.0.0']);
  // whether a zip is in the catalog: this repository and this SHA-256
  const from = (owner, r) => ({ owner, repo: 'ten-rings', tag: r.tag, sha256: r.sha256 });
  assert.deepEqual([listedAs(catalog, from('example-pilot', r110))?.level, listedAs(catalog, from('example-pilot', r110))?.attested, listedAs(catalog, from('EXAMPLE-pilot', r110))?.release.version], ['listed', true, '1.1.0']);
  assert.deepEqual([listedAs(catalog, from('someone-else', r110)), listedAs(catalog, { ...from('example-pilot', r110), sha256: 'e'.repeat(64) }), listedAs(null, from('example-pilot', r110)), listedAs(catalog, null),
    listedAs(catalog, { owner: 'example-pilot', repo: 'ten-rings', commit: A, ref: '' })], [null, null, null, null, null]);
  // put on from the catalog: the zip alone is read, from the mod's own repository, and must be the one the catalog names
  const gh = github({ 'example-pilot/ten-rings': rings.repo, 'example-pilot/ring-race': race.repo });
  const offer = offersFor(catalog, said())[0];
  const got = await fetchRelease(offer.mod, offer.release, { fetch: gh.fetch });
  assert.deepEqual([got.from, got.apiCalls, got.untouched, gh.paths()], [from('example-pilot', r110), 0, true, ['raw/dist/v1.1.0/fpvos-mod.zip']]);
  const p = previewOf(got, said(), { listed: listedAs(catalog, got.from), catalog: 'read' });
  assert.deepEqual([p.blocked, p.rows.slice(3, 7)], ['', [['Repository', 'example-pilot/ten-rings'], ['Tag', 'v1.1.0'], ['SHA-256', `${r110.sha256.slice(0, 12)}…`], ['Check', 'Approved by us, in the fpvOS catalog, build checked']]]);
  // what each level means, said beside its label
  assert.deepEqual([LEVELS, LEVEL_MEANS], [{ official: 'Official', listed: 'Third-party' }, { official: 'Made by fpvOS.', listed: 'Approved by fpvOS.' }]);
  await assert.rejects(fetchRelease(offer.mod, { ...offer.release, sha256: 'e'.repeat(64) }, { fetch: gh.fetch }), /^Error: The zip of example-pilot\/ten-rings v1\.1\.0 is not the one that release names\.$/);
  // a listed program, its build checked by the catalog: it can go on with no question to GitHub
  const program = await fetchRelease(catalog.mods[1], catalog.mods[1].releases[0], { fetch: gh.fetch });
  assert.deepEqual([previewOf(program, said(), { listed: listedAs(catalog, program.from), catalog: 'read' }).blocked, gh.api()], ['', 0]);
  // releases taken out by hand, not checked, or not right: not offered; the rest stay
  const cut = readCatalog(JSON.stringify({ format: 1, mods: [entry('example-pilot/ten-rings', 'listed', rings, { withdrawn: ['1.1.0', 7, 'x'], releases: [listed(r120, { checked: false }), listed(r110), listed(r100, { attested: 'yes' }), listed(r100, { version: '0.5.0', checked: 1 })] })] }));
  assert.deepEqual([cut.mods[0].releases.map((r) => [r.version, r.attested]), cut.mods[0].withdrawn], [[['1.0.0', false]], ['1.1.0']]);
  assert.deepEqual(newerFor(readCatalog(JSON.stringify({ format: 1, mods: [entry('example-pilot/ten-rings', 'listed', rings, { withdrawn: ['1.0.0'] })] })), on).map((n) => [n.release.version, n.withdrawn]), [['1.1.0', true]]);
  assert.deepEqual(offersFor(readCatalog(JSON.stringify({ format: 1, mods: [entry('example-pilot/ten-rings', 'listed', rings, { releases: [] })] })), said()).map((o) => o.why), ['It has no release in the catalog now.']);
  // a version taken back is said to who has it, with nothing newer to offer too; not of a mod from elsewhere
  const back = readCatalog(JSON.stringify({ format: 1, mods: [entry('example-pilot/ten-rings', 'listed', rings, { withdrawn: ['1.2.0', '1.1.0', '1.0.0'], releases: [] })] }));
  assert.deepEqual([takenBack(back, on), newerFor(back, on), takenBack(catalog, on), takenBack(null, on), takenBack(back, null)], [['ten-rings'], [], [], [], []]);
  assert.deepEqual(takenBack(back, said(`mod.ten-rings: 1.0.0 0123abcd ok\nfrom.ten-rings: ${at('someone-else', r100)}\n`)), []);
  // one whose id is a game's of these goggles is not offered: they would refuse it once all of it was sent
  const taken = offersFor(catalog, { ...said(), own: [{ id: 'ten-rings', name: 'TEN RINGS', version: '1.0.0' }] })[0];
  assert.deepEqual([taken.release, taken.why, taken.state], [null, 'It came with these goggles already.', 'new']);
});

test('a catalog with hostile values: what is not right is left out, text is cut and stays text, and nothing is trusted for its size', async () => {
  const { releases } = await released('ten-rings', 'TEN RINGS', [['1.0.0']]);
  const ok = { ...releases[0], checked: true, attested: true };
  const hostile = JSON.stringify({ format: 1, made: '<script>alert(1)</script>', __proto__: { polluted: true }, mods: [
    null, 'x', 7, [], {},
    { repo: 'example-pilot/ten-rings', level: 'listed', id: 'ten-rings', kind: 'ar-game', name: `<img src=x onerror=alert(1)>\u0000\n${'N'.repeat(500)}`, author: { toString: 'x' }, summary: `\u001b[31m${'S'.repeat(5000)}`, picture: 'javascript:alert(1)', onclick: 'alert(1)',
      releases: [ok, { ...ok, version: '3.0.0', checked: 'true' }, { ...ok, version: '2.0.0', zip: '../../x' }, { ...ok, version: '1.5.0', sha256: 'g'.repeat(64) }, { ...ok, version: '1.4.0', size: 1e12 }, 'x', null, ...Array.from({ length: 900 }, (_, i) => ({ ...ok, version: `0.0.${i}` }))], withdrawn: 'all', constructor: { prototype: { polluted: true } } },
    { repo: 'https://evil.example.org/x', level: 'listed', id: 'bad-repo', releases: [ok] },
    { repo: '../etc/passwd', level: 'listed', id: 'bad-path', releases: [ok] },
    { repo: 'example-pilot/x', level: 'trusted', id: 'bad-level', releases: [ok] },
    { repo: 'example-pilot/x', level: '__proto__', id: 'proto-level', releases: [ok] },
    { repo: 'example-pilot/x', level: 'toString', id: 'word-level', releases: [ok] },
    { repo: 'example-pilot/x', level: 'listed', id: 'Bad Id', releases: [ok] },
    { repo: 'example-pilot/x', level: 'listed', id: '__proto__', releases: [ok] },
    { repo: 'example-pilot/x', level: 'listed', id: 'bad-kind', kind: 'Bad Kind!', releases: [ok] },
    { repo: 'example-pilot/x', level: 'listed', id: 'odd-kind', kind: 7, releases: [ok] },
    { repo: 'example-pilot/other', level: 'official', id: 'ten-rings', name: 'TAKEN OVER', releases: [ok] },   // an id is one mod's: the first that has it
    { repo: 'example-pilot/no-releases', level: 'official', id: 'no-releases', name: 7, releases: { length: 5 }, withdrawn: [{}] },
    ...Array.from({ length: 3000 }, (_, i) => ({ repo: `example-pilot/m${i}`, level: 'listed', id: `m-${i}`, releases: [] })),
  ] });
  const c = readCatalog(hostile);
  assert.equal(c.made, '');
  assert.equal(c.mods.length, 500);   // (cut to a size)
  assert.deepEqual(c.mods.slice(0, 3).map((m) => m.id), ['ten-rings', 'no-releases', 'm-0']);
  const m = c.mods[0];
  assert.deepEqual([m.repo, m.level, m.name, m.author, m.summary.length, m.summary.slice(0, 8), m.withdrawn], ['example-pilot/ten-rings', 'listed', '<img src=x onerror=alert', '', 160, '[31mSSSS', []]);
  assert.deepEqual([m.releases.length, m.releases[0].version, m.picture, 'onclick' in m, {}.polluted], [50, '1.0.0', '', false, undefined]);
  assert.deepEqual([m.help, m.plays, m.options], ['', [], []]);
  const told = readCatalog(JSON.stringify({ format: 1, mods: [{ repo: 'example-pilot/ten-rings', level: 'listed', id: 'ten-rings', releases: [], help: `\u0000${'H'.repeat(5000)}`, plays: ['indoor', 'gps', 'x', '__proto__'], options: ['RING\nSIZE', 7, null, 'O'.repeat(500), ...Array(100).fill('x')] }] })).mods[0];
  assert.deepEqual([told.help.length, told.plays, told.options.length <= 16, told.options.slice(0, 2)], [600, ['gps', 'indoor'], true, ['RING SIZE', 'O'.repeat(32)]]);
  // a picture: the one name the kit gives it, beside the catalog on the page's own server
  const pictured = (picture) => readCatalog(JSON.stringify({ format: 1, mods: [{ repo: 'example-pilot/ten-rings', level: 'listed', id: 'ten-rings', releases: [], picture }] })).mods[0].picture;
  assert.equal(pictured('pictures/ten-rings.jpg'), new URL('pictures/ten-rings.jpg', CATALOG).href);
  for (const bad of [undefined, null, '', 7, 'pictures/other.jpg', 'pictures/../ten-rings.jpg', 'https://evil.example.org/pictures/ten-rings.jpg', '//evil.example.org/ten-rings.jpg', ['pictures/ten-rings.jpg']]) assert.equal(pictured(bad), '', String(bad));
  assert.deepEqual([c.mods[1].name, c.mods[1].releases, c.mods[1].withdrawn], ['no-releases', [], []]);
  // offered like any other, as text
  assert.deepEqual(offersFor(c, said()).slice(0, 2).map((o) => [o.mod.name, o.release?.version ?? null, o.why]), [['<img src=x onerror=alert', '1.0.0', ''], ['no-releases', null, 'It has no release in the catalog now.']]);
  // what is no catalog at all
  for (const bad of ['', 'not json', 'null', '[]', '7', '{}', '{"format":1}', '{"format":1,"mods":{}}']) assert.throws(() => readCatalog(bad), /^Error: The catalog cannot be read: it is not as fpvOS ModKit makes it\.$/, bad);
  assert.throws(() => readCatalog('{"format":2,"mods":[]}'), /^Error: The catalog is of a kind this Companion does not know\. It may need a newer Companion\.$/);
  assert.deepEqual(readCatalog('{"format":1,"mods":[]}'), { made: '', mods: [] });
  // reading it: too large (said by its length, or found out), not there, no way to it, the server's own trouble
  const read = (fetch) => fetchCatalog({ fetch });
  await assert.rejects(read(async () => new Response('{}', { headers: { 'content-length': String(64 << 20) } })), /^Error: The catalog cannot be read: it is too large\.$/);
  await assert.rejects(read(async () => new Response(`{"format":1,"mods":[],"x":"${'x'.repeat(4 << 20)}"}`)), /it is too large/);
  await assert.rejects(read(async () => new Response('', { status: 404 })), /^Error: The catalog is not there now\. Try again later\.$/);
  await assert.rejects(read(async () => new Response('', { status: 500 })), /^Error: The catalog could not be read: this page’s server answered 500\.$/);
  await assert.rejects(read(async () => { throw new TypeError('Failed to fetch'); }), /^Error: The catalog could not be read from here\. Try again later\.$/);
  await assert.rejects(read(async () => new Response('<html>')), /it is not as fpvOS ModKit makes it/);
});

test('approved versions only: a listed mod’s address gives the version we approved, whatever its repository has besides', async () => {
  const rings = await released('ten-rings', 'TEN RINGS', [['1.0.0'], ['1.1.0'], ['1.2.0', { source: { 'rules.luau': 'return {}' } }]]), [r120, r110, r100] = rings.releases;
  const of = (releases, more = {}) => readCatalog(JSON.stringify({ format: 1, mods: [{ repo: 'example-pilot/ten-rings', level: 'listed', id: 'ten-rings', kind: 'ar-game', name: 'TEN RINGS', releases: releases.map((x) => ({ ...x, checked: true })), ...more }] }));
  const catalog = of([r110, r100]), mod = listedRepo(catalog, { owner: 'Example-Pilot', repo: 'ten-rings' });
  assert.equal(mod.id, 'ten-rings');
  assert.deepEqual([listedRepo(catalog, { owner: 'someone-else', repo: 'ten-rings' }), listedRepo(null, mod), listedRepo(catalog, null), listedRepo(catalog, { kind: 'zip', url: 'https://git.example.org/a.zip' })], [null, null, null, null]);
  // 1.2.0 is released and waits: never given, asked for or not; an approved one asked for by its tag is
  assert.deepEqual(['', 'v1.2.0', 'main', 'v1.0.0', '1.0.0'].map((ref) => approvedOf(catalog, mod, said(), ref).release.version), ['1.1.0', '1.1.0', '1.1.0', '1.0.0', '1.0.0']);
  const on = said(`mod.ten-rings: 1.0.0 0123abcd ok\nfrom.ten-rings: github:example-pilot/ten-rings@v1.0.0 sha256:${r100.sha256}\n`);
  assert.equal(approvedOf(catalog, mod, on).was.version, '1.0.0');
  assert.deepEqual(newerFor(catalog, on).map((n) => n.release.version), ['1.1.0']);
  // taken back whole, and none for these goggles
  assert.throws(() => approvedOf(of([], { withdrawn: ['1.0.0'] }), of([], { withdrawn: ['1.0.0'] }).mods[0], said()), /^Error: TEN RINGS was taken out of the catalog\.$/);
  assert.throws(() => approvedOf(catalog, mod, said('', 'api: 1.0\ndevice: other-goggles\nsoc: ar9311\nengines: luau\ntakes.ar-game: AR games\n')), /^Error: TEN RINGS is in the catalog, but there is none for these goggles\. It is not for these goggles\.$/);
  // a zip file that is the very one we approved is known by its SHA-256; another one is not
  assert.equal(listedAs(catalog, null, r110.sha256).release.version, '1.1.0');
  assert.deepEqual([listedAs(catalog, null, r120.sha256), listedAs(catalog, null), listedAs(null, null, r110.sha256)], [null, null, null]);
});

test('not approved: said on the card, and it goes on all the same; another author’s mod of the same id is asked about first', async () => {
  const ours = await packFiles(mod('ten-rings', { name: 'TEN RINGS', version: '1.1.0', author: 'Example Pilot' })), at = (owner) => ({ owner, repo: 'ten-rings', tag: 'v1.0.0', sha256: 'e'.repeat(64) });
  const on = (from, by = 'Example Pilot') => said(`mod.ten-rings: 1.0.0 0123abcd ok\nname.ten-rings: TEN RINGS\nby.ten-rings: ${by}\n${from ? `from.ten-rings: ${fromText(from)}\n` : ''}`);
  const card = (packed, list, more = { catalog: 'read' }) => previewOf(packed, list, more);
  let p = card({ ...ours, from: at('example-pilot') }, said());
  assert.deepEqual([p.blocked, p.other, p.notes, p.rows.find(([k]) => k === 'Check')[1]], ['', '', [NOT_APPROVED], 'Not approved by us: this file is not in the fpvOS catalog']);
  assert.deepEqual(card({ ...ours, from: null }, said(), { catalog: 'read', listed: { level: 'listed', attested: true } }).notes, []);
  // the same repository, or the same author where one came from a zip: a newer one of the same mod
  for (const [from, was] of [[at('example-pilot'), at('Example-Pilot')], [null, at('example-pilot')], [at('example-pilot'), null], [null, null]]) assert.equal(card({ ...ours, from }, on(was)).other, '');
  p = card({ ...ours, from: at('someone-else') }, on(at('example-pilot')));
  assert.deepEqual([p.blocked, p.other, p.notes.at(-1)], ['', 'TEN RINGS by Example Pilot from example-pilot/ten-rings', 'The goggles have another mod with the id “ten-rings”: TEN RINGS by Example Pilot from example-pilot/ten-rings. This one takes its place.']);
  assert.equal(card({ ...ours, from: null }, on(null, 'Somebody Else')).other, 'TEN RINGS by Somebody Else');
  assert.equal(otherOnes(ours, { mark: ours.mark, by: 'Somebody Else' }), '');      // (the very same files: nothing is lost)
});

test('goggles with ModKit 2 do not play a mod made the older way: said before anything is sent', async () => {
  const two = (engines = 'luau') => said('', `api: 2.0\ndevice: caddx-ascent-vrx-pro\nsoc: rk3568\nmost: 33554432\nengines: ${engines}\nkeeps: card\ntakes.ar-game: AR games\n`), old = 'It was made for an older fpvOS: these goggles need a newer version of it.';
  const of = async (more, extra) => ({ ...await packFiles(mod('hover-test', more, extra)), from: null });
  assert.equal(previewOf(await of({ api: '1.1' }), two()).blocked, old);
  assert.equal(previewOf(await of({ api: '2.0' }), two()).blocked, '');
  assert.equal(previewOf(await of({ api: '1.1' }), two('luau program')).blocked, '');
  const release = { socs: ['rk3568'], devices: ['soc:rk3568'], engine: 'luau' };
  assert.deepEqual([cannotRun({ ...release, api: '1.0' }, 'ar-game', two()), cannotRun({ ...release, api: '2.0' }, 'ar-game', two()), cannotRun({ ...release, api: '1.0' }, 'ar-game', said())], [old, '', '']);
});

test('a large mod: as large as the goggles say, a model of over 4 MB in it, its download said as it comes', async () => {
  const glb = noise((4 << 20) + 5000), { repo, releases } = await released('big-city', 'BIG CITY', [['1.0.0', { more: { api: '2.0' }, source: { 'assets/city.glb': glb } }]]);
  const gh = github({ 'example-pilot/big-city': repo }), said1 = [];
  const got = await fetchMod('example-pilot/big-city', { fetch: gh.fetch, onProgress: (t) => said1.push(t) });
  assert.deepEqual([got.untouched, got.size, (await filesOfZip(got.zip))['assets/city.glb'].length], [true, releases[0].size, glb.length]);
  assert.equal(said1.at(-1), 'Downloading BIG CITY 1.0.0… 100%');
  // packed small by another tool, in a folder of its own: read again from what is in it
  const again = await packZip(new Blob([otherZip({ 'big-city-main/mod.json': te.encode(manifest('big-city', { api: '2.0' })), 'big-city-main/main.luau': te.encode(SCRIPT), 'big-city-main/assets/city.glb': glb })]));
  assert.ok(again.files.includes('assets/city.glb'));
  await assert.rejects(packFiles(mod('big-city', {}, { 'assets/a.glb': new Uint8Array(20 << 20), 'assets/b.glb': new Uint8Array(20 << 20) })), /^Error: It is 41 MB: over 32 MB is too large to be a mod\.$/);
  // onto a card goggles say they take it, and it goes; without one they do not
  const { session, g } = await goggle({}, { ...NEW, mostZip: 32 << 20 }), on = [];
  const l = await sendMod(session, got.zip, { from: got.from, onProgress: (f) => on.push(f) });
  assert.deepEqual([l.most, l.list[0].sum, on.at(-1), g.taken], [32 << 20, got.sha256, 1, ['big-city']]);
});

test('goggles that take longer than their answer has time for: whether the mod went on is asked for, not guessed', async () => {
  const packed = await packFiles(mod('hover-test')), waits = [], wait = async (ms) => { waits.push(ms); };
  const slow = async (then) => {
    const { session, g } = await goggle({}, NEW), set = g.set.bind(g);
    let left = 3, real = null;
    g.set = (text) => {
      if (/^mods: install/.test(text)) { real = () => then(g, () => set(text)); return 'the receiver app did not answer'; }
      if (real && /^show: mods/.test(text) && --left === 0) { real(); real = null; }
      return set(text);
    };
    return session;
  };
  const l = await sendMod(await slow((g, install) => install()), packed.zip, { wait });
  assert.deepEqual([l.list.map((m) => [m.id, m.mark]), waits.every((ms) => ms === 2000), waits.length], [[['hover-test', packed.mark]], true, waits.length]);
  // refused in the end: their reason; never on: said that they did not answer
  await assert.rejects(sendMod(await slow((g) => g.refuse('this mod does not run: main.luau:1: it took too long')), packed.zip, { wait }), /^Error: This mod does not run: main\.luau:1: it took too long\.$/);
  await assert.rejects(sendMod(await slow(() => {}), packed.zip, { wait }), /did not answer/);
});
