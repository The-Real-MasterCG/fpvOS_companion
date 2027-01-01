// The Mods page (fpvOS ModKit), in a real browser: its three tabs (Catalog, Installed, Manual install) and the kinds of
// mod; a mod looked up from a zip file and from a repository's address, shown in a window, put on a simulated goggle only
// by the button there, removed, refused, and a newer one asked for. Then, with a made-up catalog: a release put on from it
// and from an address with its tag and SHA-256, a mod with a program of its own from the catalog only, a release compared
// with its source. No server is asked: a made-up GitHub answers. Every mod, owner and commit here is made up.
//   CHROME=<browser> node test/mods-browser-check.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './browser-harness.mjs';
import { ArGoggle } from './ar-goggle.mjs';
import { ModsGoggle } from './mods-goggle.mjs';
import { packFiles, zipOf } from '../mods/pack.js';
import { fromText } from '../mods/goggles.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'mods-check-')));
fs.mkdirSync(out, { recursive: true });
const te = new TextEncoder();
const manifest = (id, more = {}) => JSON.stringify({ format: 1, kind: 'ar-game', id, name: 'HOVER TEST', version: '1.0.0', author: 'Nobody', engine: 'luau', api: '0.1', devices: ['soc:rk3568'], ...more });
const SCRIPT = 'local mode = {}\nfunction mode.show() hud.title("HOVER") end\nreturn mode\n';

// The made-up GitHub: example-pilot/ring-run (0.3.0 at v0.3.0; 0.4.0 comes with release()), and
// example-pilot/ten-rings (1.0.0 at v1.0.0, 1.1.0 at v1.1.0).
const A = 'a1'.repeat(20), B = 'b2'.repeat(20), T1 = '1c'.repeat(20), T2 = '2d'.repeat(20);
const game = (id, name, version, more = {}) => ({ 'README.md': `# ${name}`, 'mod.json': manifest(id, { name, version, author: 'Example Pilot' }), 'main.luau': SCRIPT, 'shot.png': 'x', ...more });
const repos = {
  'example-pilot/ring-run': { head: 'main', branches: { main: A }, tags: { 'v0.3.0': A }, commits: { [A]: game('ring-run', 'RING RUN', '0.3.0'), [B]: game('ring-run', 'RING RUN', '0.4.0', { 'main.luau': `${SCRIPT}-- wider rings\n`, 'rules.luau': 'return {}' }) } },
  'example-pilot/ten-rings': { head: 'main', branches: { main: T2 }, tags: { 'v1.0.0': T1, 'v1.1.0': T2 }, commits: { [T1]: game('ten-rings', 'TEN RINGS', '1.0.0'), [T2]: game('ten-rings', 'TEN RINGS', '1.1.0', { 'main.luau': `${SCRIPT}-- ten of them\n`, 'rings.luau': 'return {}' }) } },
};
const release = () => { repos['example-pilot/ring-run'].tags['v0.4.0'] = B; repos['example-pilot/ring-run'].branches.main = B; };
function github(url) {
  const u = new URL(url), json = (o, status = 200) => ({ status, body: JSON.stringify(o) });
  if (u.host === 'api.github.com') {
    const m = /^\/repos\/([^/]+\/[^/]+)\/(.+)$/.exec(decodeURIComponent(u.pathname)), r = repos[m?.[1]];
    let x;
    if (!r) return json({ message: 'Not Found' }, 404);
    if (m[2] === 'tags') return json(Object.entries(r.tags).map(([name, sha]) => ({ name, commit: { sha } })));
    if ((x = /^commits\/(.+)$/.exec(m[2]))) { const c = x[1] === 'HEAD' ? r.branches[r.head] : r.tags[x[1].replace(/^tags\//, '')] ?? r.branches[x[1]]; return c ? { status: 200, body: c } : json({ message: 'No commit found' }, 422); }
    if ((x = /^git\/trees\/([0-9a-f]{40})$/.exec(m[2])) && r.commits[x[1]]) return json({ sha: x[1], truncated: false, tree: Object.entries(r.commits[x[1]]).map(([p, t]) => ({ path: p, type: 'blob', size: t.length })) });
    if ((x = /^compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(m[2])) && r.commits[x[1]] && r.commits[x[2]]) {
      const a = r.commits[x[1]], b = r.commits[x[2]];
      return json({ files: [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((f) => a[f] !== b[f]).map((filename) => ({ filename, status: !(filename in a) ? 'added' : !(filename in b) ? 'removed' : 'modified' })) });
    }
    return json({ message: 'Not Found' }, 404);
  }
  if (u.host === 'raw.githubusercontent.com') {
    // (by a commit's id; a repository that makes releases has its branch "dist" here too, and the ModKit repository its "main")
    const m = /^\/([^/]+\/[^/]+)\/([^/]+)\/(.+)$/.exec(decodeURIComponent(u.pathname)), text = repos[m?.[1]]?.commits[m[2]]?.[m[3]];
    return text == null ? { status: 404, body: '' } : { status: 200, body: text };
  }
  return null;   // no other host is the page's to ask
}
const ok = (what) => console.log(`ok  ${what}`);
// The page in a browser, with the made-up GitHub behind it and a simulated goggle. modsScript: what the page's fake
// receiver is handed for its mods; catalog: the text of the page's mods/catalog.json, written to catalogFile
// (null: the page's own).
let b, asked, cdp, js, until, screenshot, open, rows, listing, kinds, turn, note, card, press, idle, put, cancel, sent, choose, lookUp, github0, to, one, refresh;
const catalogFile = path.join(out, 'made-up-catalog.json');
async function page(modsScript, catalog = null) {
  const asked = [], extra = {};
  if (catalog !== null) { fs.writeFileSync(catalogFile, catalog); extra['mods/catalog.json'] = catalogFile; extra['mods/pictures/sky-loops.jpg'] = path.join(root, 'mods/covers/coin-run-cover.jpg'); }
  let b;
  b = await openBrowser({ root, out, extra, onEvent: (e) => {
    if (e.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = e.params;
    asked.push(request.url);
    const got = github(request.url);
    if (!got) { b.cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}); return; }
    b.cdp('Fetch.fulfillRequest', { requestId, responseCode: got.status, responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }], body: Buffer.from(got.body).toString('base64') }).catch(() => {});
  } });
  const { cdp, evaluate: js, until, screenshot, origin } = b;
  await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `${fs.readFileSync(path.join(root, 'test/fake-serial.js'), 'utf8')}
    ;window.__ArGoggle = ${ArGoggle}; window.__arText = ${JSON.stringify(fs.readFileSync(path.join(root, 'test/fixtures/ar-page.txt'), 'utf8'))};
    window.__ModsGoggle = ${ModsGoggle}; ${modsScript}` });
  // Mods from its card at home, or a tab of Configuration
  const to = async (tab) => {
    await js(`location.hash = '#${tab === 'mods' ? 'home' : 'configure'}'`);
    const at = tab === 'mods' ? '#go-mods' : `#tab-${tab}`;
    await until(`document.querySelector('${at}').checkVisibility()`, 10000, at);
    await js(`document.querySelector('${at}').click()`);
  };
  const open = async (query, tab = 'mods') => {
    await cdp('Page.navigate', { url: `${origin}/?device=fpvos&${query}#configure` });
    await until("document.readyState === 'complete' && !document.querySelector('#header-connect').hidden", 10000, 'the page, before Connect');
    await js("document.querySelector('#header-connect').click()");
    await until("document.querySelector('#header-connect').hasAttribute('data-connected')", 10000, 'connected');
    await to(tab);
    if (tab === 'mods') await until("!document.querySelector('#ar-mods').hidden && !fpvosMods.st.work && !fpvosMods.st.checking", 10000, 'the mods read');
    else await until("!document.querySelector('#ar-editor').hidden", 10000, 'AR settings read');
  };
  // the tiles of a tab, of the kind chosen: 'NAME | whose | version and maker | what is said of it [its buttons, or the word there]'
  const tiles = (id) => js(`[...document.querySelectorAll('#${id} .mod')].map((t) => { const s = (q) => t.querySelector(q)?.textContent ?? ''; return [s('h4'), s('.mods-level'), s('.facts'), s('.state')].filter(Boolean).join(' | ') + ' [' + [...t.querySelector('.acts').children].map((x) => x.textContent).join() + ']'; })`);
  const rows = () => tiles('mods-list'), listing = () => tiles('mods-catalog-list');
  const one = async (name) => (await rows()).find((r) => r.startsWith(`${name} |`));
  // the kinds to choose from, the one chosen in brackets
  const kinds = () => js("[...document.querySelectorAll('#mods-kinds button')].map((k) => k.getAttribute('aria-pressed') === 'true' ? `[${k.textContent}]` : k.textContent).join()");
  const turn = (tab) => js(`document.querySelector('#mods-tab-${tab}').click()`);
  const note = () => js("document.querySelector('#mods-note').textContent");
  // the window: null when it is shut, else { name, facts, state, rows: { label: words } of its details, said: what it says of the mod, blocked, put: its button's words, off: whether that is disabled }
  const card = () => js(`(() => { const c = document.querySelector('#mods-card'); if (!c.open) return null; const s = (q) => c.querySelector(q)?.textContent ?? '', dl = [...c.querySelectorAll('dl > *')].map((e) => e.textContent);
    return { name: s('h3'), facts: s('.facts'), state: c.dataset.state, rows: Object.fromEntries(dl.flatMap((t, i) => i % 2 ? [] : [[t, dl[i + 1]]])),
      against: s('.against'), checked: s('.checked'), blocked: s('.blocked'), put: s('#mods-put'), off: c.querySelector('#mods-put').disabled }; })()`);
  // a button by its label, in the tab it is on
  const press = async (label) => { await js(`(() => { const b = [...document.querySelectorAll('#ar-mods button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)}); document.querySelector('#mods-tab-' + b.closest('section').id.slice(5)).click(); [...document.querySelectorAll('#ar-mods button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)}).click(); })()`); };
  const idle = () => until('!globalThis.fpvosMods.st.work', 10000, 'the page is done');
  const put = async () => { await js("document.querySelector('#mods-put').click()"); await idle(); };
  const cancel = () => js("document.querySelector('#mods-cancel').click()");
  const refresh = async () => { await js("document.querySelector('#mods-reload').click()"); await until('!fpvosMods.st.work && !fpvosMods.st.checking', 10000, 'read again'); };
  const sent = (word) => js(`__fake.mods.asked.filter((a) => a.startsWith('mods: ${word}')).length`);
  const choose = async (name, bytes) => {
    fs.writeFileSync(path.join(out, name), bytes);
    const { root: doc } = await cdp('DOM.getDocument');
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: doc.nodeId, selector: '#mods-file-input' });
    await cdp('DOM.setFileInputFiles', { nodeId, files: [path.join(out, name)] });
    await idle();
  };
  const lookUp = async (address) => { await js(`document.querySelector('#mods-address').value = ${JSON.stringify(address)}; document.querySelector('#mods-fetch').click()`); await idle(); };
  const github0 = () => asked.filter((u) => /github/.test(u)).map((u) => new URL(u).host.split('.')[0] + decodeURIComponent(new URL(u).pathname).replace(/^(\/repos)?\/example-pilot\/[^/]+/, '').replace(/[0-9a-f]{40}/g, (c) => ({ [A]: 'A', [B]: 'B', [T1]: 'T1', [T2]: 'T2' })[c]));
  return { b, asked, cdp, js, until, screenshot, open, rows, listing, kinds, turn, note, card, press, idle, put, cancel, sent, choose, lookUp, github0, to, one, refresh };
}

// ---- Made-up repositories that make releases, and a catalog of them (part 2; part 1 looks one up with the catalog off)
const enc = (files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? te.encode(v) : v]));
const noise = (n, x = 1) => Uint8Array.from({ length: n }, () => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 16) % 64 + 48; });
// A repository as the kit's release workflow leaves it: its source at each version's tag, and on the branch "dist"
// each release's zip and the list of them. versions: [[version, { source, built: what its build adds, more: of mod.json }]]
let made = 0;
async function released(where, id, name, versions, kind = 'ar-game') {
  const repo = repos[where] = { head: 'main', branches: {}, tags: {}, commits: { dist: {} } }, releases = [];
  for (const [version, { source = {}, built = {}, more = {} } = {}] of versions) {
    const commit = (++made).toString(16).padStart(2, '0').repeat(20).replace(/^../, 'c0'), tag = `v${version}`;
    const files = { 'mod.json': kind === 'theme' ? JSON.stringify({ format: 1, kind, id, name, version, author: 'Example Pilot', devices: ['soc:rk3568'] }) : manifest(id, { name, version, author: 'Example Pilot', api: '1.0', ...more }),
      ...(kind === 'theme' ? { 'assets/theme.css': ':root { --ink: #101418 }' } : more.engine === 'program' ? { 'src/main.c': 'int main(void) { return 0; }\n' } : { 'main.luau': SCRIPT }), 'README.md': `# ${name}`, 'shot.png': 'x', ...source };
    const packed = await packFiles({ ...enc(files), ...built });
    repo.commits[commit] = files; repo.tags[tag] = commit; repo.branches.main = commit;
    repo.commits.dist[`${tag}/fpvos-mod.zip`] = packed.zip;
    releases.unshift({ version, tag, commit, zip: `${tag}/fpvos-mod.zip`, sha256: packed.sha256, size: packed.size, api: packed.manifest.api, engine: packed.manifest.engine ?? '', devices: packed.manifest.devices, socs: packed.socs, date: '2026-01-02' });
  }
  repo.commits.dist['index.json'] = JSON.stringify({ format: 1, id, kind, name, releases });
  return { where, id, kind, name, repo, releases };
}
const program = { more: { engine: 'program' }, built: { 'bin/rk3568/main': noise(4000) } };
// in the catalog: a script mod with two releases (the older one for any fpvOS that takes mods), a program, a theme
const loops = await released('example-pilot/sky-loops', 'sky-loops', 'SKY LOOPS', [['1.0.0', { more: { api: '0.1' } }], ['1.1.0', { source: { 'main.luau': `${SCRIPT}-- wider loops\n`, 'rules.luau': 'return {}' } }]]);
const race = await released('example-pilot/ring-race', 'ring-race', 'RING RACE', [['1.0.0', program]]);
const [bad, moved, glide] = [await released('example-pilot/bad-file', 'bad-file', 'BAD FILE', [['1.1.0']]), await released('example-pilot/new-hands', 'new-hands', 'NEW HANDS', [['1.1.0']]), await released('example-pilot/long-glide', 'long-glide', 'LONG GLIDE', [['1.1.0']])];
const gates = await released('gehee/fpvOS_mod_ar_popup_gates', 'popup-gates', 'POP-UP GATES', [['1.1.0']]);
const ink = await released('example-pilot/night-ink', 'night-ink', 'NIGHT INK', [['2.0.0']], 'theme');
// not in it: a script mod, one whose tag names other files now, a mod with a program of its own
const pass = await released('example-pilot/low-pass', 'low-pass', 'LOW PASS', [['0.2.0']]);
const drift = await released('example-pilot/drifted', 'drifted', 'DRIFTED', [['1.0.0']]);
drift.repo.commits[drift.releases[0].commit]['main.luau'] = `${SCRIPT}-- changed after the release\n`;
await released('example-pilot/gate-dash', 'gate-dash', 'GATE DASH', [['1.0.0', program]]);
const NOT_OURS = 'Not approved by us: this file is not in the fpvOS catalog';
const NOT_LOOKED = 'We have not looked at this file. Put it on only if you trust who made it.';
const FROM_CATALOG = 'A mod with a program of its own is put on from the catalog only: that is where its build is checked.';
const NO_CATALOG = 'The catalog cannot be read right now, and a mod with a program of its own is put on from it only.';
const NO_PROGRAMS = 'These goggles do not run a mod with a program of its own: update their fpvOS first.';
const listed = (m, level, summary, more = {}) => ({ repo: m.where, level, id: m.id, kind: m.kind, name: m.name, author: 'Example Pilot', summary, picture: '', releases: m.releases.map((r) => ({ ...r, checked: true, attested: true })), withdrawn: [], ...more });
const CATALOG = JSON.stringify({ format: 1, made: '2026-01-02T04:00:00Z', mods: [
  listed(loops, 'listed', 'Loops in the sky, one after the other.', { picture: 'pictures/sky-loops.jpg', help: 'Loops in the sky, one after the other. The wider ones come first. It cannot see trees.', plays: ['gps', 'indoor'], options: ['LOOP SIZE', 'GHOST LINES'] }), listed(race, 'official', 'A race through rings.', { picture: 'pictures/ring-race.jpg' }),   // (the second's is not there)
  // (somebody else's text stays text)
  listed(loops, 'listed', '<script>window.__pwned = 1</script>', { repo: 'example-pilot/odd-name', id: 'odd-name', name: '<img src=x onerror=1>', author: '<b>x</b>', releases: [{ ...loops.releases[0], checked: true, attested: false }] }),
  listed(ink, 'listed', 'A dark theme.')] });
const [loops110, loops100] = loops.releases;
const short = (r) => `${r.sha256.slice(0, 12)}…`, size = (r) => `${Math.max(1, Math.round(r.size / 1024))} KB`;

// ---- Part 1: the page as it is, with the catalog in the repository. Goggles from before releases (they say which kinds they take).
// ?one: goggles with one AR game on them, which came from a repository (the pictures); else three, none from one
({ b, asked, cdp, js, until, screenshot, open, rows, listing, kinds, turn, note, card, press, idle, put, cancel, sent, choose, lookUp, github0, to, one, refresh } = await page(
  `window.__modsOpts = { takes: { 'ar-game': 'AR games' }, later: { theme: 'Themes' }, keeps: new URLSearchParams(location.search).has('one') ? 'card' : '', ...(new URLSearchParams(location.search).has('many') ? { own: { 'ar-gates': 'AR GATES', 'air-race': 'AIR RACE', worlds: 'WORLDS', lockdown: 'LOCKDOWN' } } : {}) };
    window.__modsOn = new URLSearchParams(location.search).has('one') ? { 'ten-rings': { name: 'TEN RINGS', version: '1.0.0', by: 'Example Pilot', card: true, from: 'github:example-pilot/ten-rings@${T1} v1.0.0' } }
      : new URLSearchParams(location.search).has('many') ? Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['mod-' + (i + 1), { name: 'MOD ' + (i + 1), version: '1.0.0', by: 'Nobody', card: true }]))
      : { 'card-mod': { name: 'CARD MOD', version: '2.0.0', by: 'Nobody', card: true }, 'old-mod': { name: 'OLD MOD', version: '1.0.0', by: 'Nobody', bad: 'NEEDS A NEWER fpvOS' },
        'night-ink': { name: 'NIGHT INK', version: '1.0.0', by: 'Nobody', kind: 'theme', bad: 'NOT A KIND THESE GOGGLES TAKE' } };`));
try {
  // a goggle with AR and no mods page (an fpvOS from before them): no Mods card, and nothing of them in AR
  await open('ar', 'ar');
  await new Promise((r) => setTimeout(r, 600));
  assert.deepEqual(await js("[document.querySelector('#go-mods').hidden, document.querySelector('#mods-settings').hidden, !!document.querySelector('#ar-settings #ar-mods'), /mod/i.test(document.querySelector('#ar-settings').innerText)]"), [true, true, false, false]);
  await js("location.hash = '#mods'");
  await until("location.hash === '#home' && document.querySelector('#home').checkVisibility() && document.querySelector('#go-mods').hidden", 5000, 'Mods opened on goggles without them: home');
  ok('an fpvOS from before mods: no Mods card, its address goes home, nothing of them in AR');

  await open('ar&mods');
  assert.deepEqual(await js("[document.body.dataset.view, document.title, document.querySelector('#app-name').textContent, document.querySelector('#configure').hidden, !!document.querySelector('#config-tabs [data-tab=mods]')]"), ['mods', 'Mods · fpvOS Companion', 'MODS', true, false]);
  // three tabs, Catalog first; the kinds over the first two; the last has the address and the zip file
  assert.equal(await js("document.querySelector('#log-panel').checkVisibility()"), false);   // (the log is the Flasher's)
  const seen = () => js("[...document.querySelectorAll('#mods-catalog, #mods-installed, #mods-manual, .mods-bar')].filter((e) => e.checkVisibility()).map((e) => e.id || 'kinds').join()");
  assert.deepEqual([await js("[...document.querySelectorAll('.mods-tabs [role=tab]')].map((t) => t.firstChild.textContent + (t.getAttribute('aria-selected') === 'true' ? '*' : '')).join()"), await seen()], ['Catalog*,Installed,Manual install', 'kinds,mods-catalog']);
  await screenshot('mods-catalog-now');
  await turn('manual');
  assert.equal(await seen(), 'mods-manual');
  await screenshot('mods-manual');
  await js("document.querySelector('[aria-selected=true][role=tab]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))");
  assert.deepEqual([await seen(), await js('document.activeElement.id')], ['kinds,mods-installed', 'mods-tab-installed']);
  // the kinds: the goggles' own, and any other there is a mod of
  assert.equal(await kinds(), '[AR games],Themes');
  assert.deepEqual(await rows(), ['CARD MOD | Third-party | 2.0.0 · Nobody | On the SD card []', 'OLD MOD | Third-party | 1.0.0 · Nobody | Needs a newer fpvOS [Remove]', 'POP-UP GATES | Official | 1.0.0 · fpvOS [Built in]']);
  await js("document.querySelector('#mods-kinds [data-kind=theme]').click()");
  assert.deepEqual([await kinds(), await rows()], ['AR games,[Themes]', ['NIGHT INK | Third-party | 1.0.0 · Nobody | Not a kind these goggles take [Remove]']]);
  await js("document.querySelector('#mods-kinds [data-kind=ar-game]').click()");
  // it only adds and removes: nothing is played or set from here
  // (whole words: a game of the catalog may have one in its name, and its tile is a button)
  assert.equal(await js("/\\b(play|stop|options?|settings?)\\b/i.test([...document.querySelectorAll('#ar-mods button')].map((x) => x.textContent).join())"), false);
  assert.deepEqual(asked.filter((u) => /github/.test(u)), []);
  // the catalog: as many mods as the file has, or that there is none yet
  const own = JSON.parse(fs.readFileSync(path.join(root, 'mods/catalog.json'), 'utf8')).mods.length;
  if (!own) assert.deepEqual([await listing(), await js("document.querySelector('#mods-catalog-why').textContent")], [[], 'Nothing here yet.']);
  await refresh();
  assert.deepEqual([await seen(), asked.filter((u) => /github/.test(u))], ['kinds,mods-installed', []]);
  ok('its own page, from its card at home: three tabs, a kind chosen over the first two, what is on the goggles with whose it is; GitHub is not asked, for the catalog neither');

  // from a zip of a repository ("Download ZIP": one folder round it): shown, and put on by the window's button alone
  await turn('manual');
  await choose('hover-test-main.zip', await zipOf({ 'hover-test-main/mod.json': te.encode(manifest('hover-test')), 'hover-test-main/main.luau': te.encode(SCRIPT), 'hover-test-main/.gitignore': te.encode('x') }));
  let c = await card();
  assert.deepEqual([c.name, c.facts, c.state, c.against, c.checked, c.blocked, c.put, c.off], ['HOVER TEST', '1.0.0 · Nobody', 'new', '', NOT_LOOKED, '', 'Install', false]);
  assert.deepEqual(c.rows, { Version: '1.0.0', Kind: 'AR game', By: 'Nobody', From: 'The zip file hover-test-main.zip', Check: NOT_OURS, Files: '2 files, 1 KB', Picture: 'None: the goggles show a drawing', 'For these goggles': 'Yes', 'On the goggles': 'New: not on the goggles yet' });
  assert.deepEqual(await js("[document.querySelector('#mods-card details').open, document.activeElement.id]"), [false, 'mods-card']);
  assert.deepEqual([await sent('begin'), (await rows()).length, await note()], [0, 3, '']);
  await screenshot('mods-window');
  // shut by Escape: nothing went on; and again, put on
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until("!document.querySelector('#mods-card').open && !fpvosMods.st.card", 5000, 'shut by Escape');
  assert.deepEqual([await sent('begin'), await seen()], [0, 'mods-manual']);
  await choose('hover-test.zip', await zipOf({ 'mod.json': te.encode(manifest('hover-test')), 'main.luau': te.encode(SCRIPT) }));
  await put();
  assert.deepEqual([await note(), await card(), await seen()], ['HOVER TEST 1.0.0 installed.', null, 'kinds,mods-installed']);
  assert.equal(await one('HOVER TEST'), 'HOVER TEST | Third-party | 1.0.0 · Nobody [Remove]');
  assert.deepEqual(await js("Object.keys(__fake.mods.unpacked(__fake.mods.mods['hover-test'].zip))"), ['mod.json', 'main.luau']);
  assert.deepEqual([await sent('begin'), await sent('from')], [1, 0]);
  ok('a zip file: looked at in its window first, then packed to the mod alone, sent, and shown under Installed');

  // dropped on the tab: the same
  await turn('manual');
  const dropped = [...await zipOf({ 'mod.json': te.encode(manifest('drop-test', { name: 'DROP TEST' })), 'main.luau': te.encode(SCRIPT) })];
  await js(`(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(${JSON.stringify(dropped)})], 'drop-test.zip')); document.querySelector('#mods-drop').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); })()`);
  await idle();
  assert.deepEqual([(await card()).name, (await card()).rows.From], ['DROP TEST', 'The zip file drop-test.zip']);
  await cancel();
  assert.deepEqual([await card(), await sent('begin')], [null, 1]);
  ok('a zip file dropped on the page: looked at the same way');

  // refused here (not for these goggles: no button to press), by the goggles (their reason, whole), and what is no zip
  await choose('other.zip', await zipOf({ 'mod.json': te.encode(manifest('other-chip', { devices: ['soc:ar9311'] })), 'main.luau': te.encode(SCRIPT) }));
  c = await card();
  assert.deepEqual([c.blocked, c.checked, c.off, c.rows['For these goggles']], ['HOVER TEST is not for these goggles: its "devices" lists soc:ar9311.', '', true, 'No: its "devices" lists soc:ar9311']);
  await screenshot('mods-refused');
  await choose('theme.zip', await zipOf({ 'mod.json': te.encode(JSON.stringify({ format: 1, kind: 'theme', id: 'day-ink', name: 'DAY INK', version: '1.0.0', devices: ['soc:rk3568'] })), 'assets/theme.css': te.encode('x') }));
  c = await card();
  assert.deepEqual([c.name, c.rows.Kind, c.blocked, c.off], ['DAY INK', 'Theme', 'Themes: not on these goggles yet.', true]);
  await choose('loops.zip', await zipOf({ 'mod.json': te.encode(manifest('loops')), 'main.luau': te.encode('while true do end') }));
  await put();
  assert.match(await note(), /This mod does not run: main\.luau:1: it took too long\./);
  // (said in the window, which stays)
  assert.deepEqual(await js("[document.querySelector('#mods-note').dataset.kind, !!document.querySelector('#mods-card #mods-note'), document.querySelector('#mods-card').open]"), ['error', true, true]);
  await cancel();
  assert.deepEqual(await js("[document.querySelector('#mods-note').textContent, !!document.querySelector('#mods-card #mods-note')]"), ['', false]);
  await choose('not.zip', te.encode('not a zip at all'));
  assert.match(await note(), /not a zip that can be read/);
  assert.equal(await card(), null);
  assert.equal((await rows()).length, 4);
  ok('refused: not for these goggles and a theme (said in the window), one that does not run, a file that is no zip');

  // from a repository's address: looked up at its highest version tag, by that commit; nothing sent until the button
  await lookUp('https://github.com/example-pilot/ring-run');
  c = await card();
  assert.deepEqual([c.name, c.state, c.put, c.off], ['RING RUN', 'new', 'Install', false]);
  assert.deepEqual(c.rows, { Version: '0.3.0', Kind: 'AR game', By: 'Example Pilot', From: 'example-pilot/ring-run at v0.3.0, commit a1a1a1a', Check: NOT_OURS, Files: '3 files, 1 KB', Picture: 'None: the goggles show a drawing', 'For these goggles': 'Yes', 'On the goggles': 'New: not on the goggles yet' });
  // (its list of releases is asked for first: it has none, so it is read file by file)
  assert.deepEqual((await github0()).sort(), ['api/git/trees/A', 'api/tags', 'raw/A/README.md', 'raw/A/main.luau', 'raw/A/mod.json', 'raw/dist/index.json']);
  assert.deepEqual([await sent('begin'), (await rows()).length], [2, 4]);
  await put();
  assert.equal(await note(), 'RING RUN 0.3.0 installed.');
  assert.equal(await one('RING RUN'), 'RING RUN | Third-party | 0.3.0 · Example Pilot [Check for update,Remove]');
  assert.deepEqual(await js("__fake.mods.asked.filter((a) => a.startsWith('mods:')).slice(-2)"), [`mods: from github:example-pilot/ring-run@${A} v0.3.0`, 'mods: install']);
  // looked up again: the goggles have exactly this
  await lookUp('example-pilot/ring-run@v0.3.0');
  c = await card();
  assert.deepEqual([c.state, c.against, c.put, c.off], ['same', 'Already installed', 'Reinstall', false]);
  await cancel();
  assert.equal(await card(), null);
  await lookUp('https://github.com/nobody/nothing');
  assert.match(await note(), /^There is no repository nobody\/nothing on GitHub, or it is private: a private one cannot be read from here\.$/);
  assert.equal(await card(), null);
  ok('a repository’s address: shown in its window, put on with where it came from; the same again is said; one that is not there is said');

  // a newer one, only when asked for
  asked.length = 0;
  await press('Check for update RING RUN'); await idle();
  assert.equal(await note(), 'RING RUN is up to date.');
  assert.deepEqual([await card(), await github0()], [null, ['api/tags']]);
  release(); asked.length = 0;
  await press('Check for update RING RUN'); await idle();
  c = await card();
  assert.deepEqual([c.name, c.state, c.against, c.put], ['RING RUN', 'newer', '0.3.0 → 0.4.0', 'Update']);
  assert.deepEqual(c.rows, { Version: '0.4.0', Kind: 'AR game', By: 'Example Pilot', From: 'example-pilot/ring-run at v0.4.0, commit b2b2b2b', Check: NOT_OURS, Files: '4 files, 1 KB', Picture: 'None: the goggles show a drawing', 'For these goggles': 'Yes', 'On the goggles': '0.3.0 → 0.4.0',
    'Files changed': 'main.luau, mod.json, rules.luau (new)' });
  assert.deepEqual((await github0()).slice(0, 2).concat((await github0()).at(-1)), ['api/tags', 'api/git/trees/B', 'api/compare/A...B']);
  assert.match(await one('RING RUN'), /0\.3\.0/);
  await put();
  assert.equal(await note(), 'RING RUN 0.4.0 installed.');
  assert.equal(await one('RING RUN'), 'RING RUN | Third-party | 0.4.0 · Example Pilot [Check for update,Remove]');
  ok('a newer one: none said, then one shown with what changed, and put on by its button');

  // removed
  await press('Remove RING RUN'); await idle();
  assert.deepEqual((await rows()).map((r) => r.split(' ')[0]), ['CARD', 'OLD', 'HOVER', 'POP-UP']);
  assert.equal(await note(), 'RING RUN removed.');
  ok('removed');
  await screenshot('mods');

  // goggles that keep the pilot's mods on their SD card: a mod on the card is taken off from here too
  await js("__fake.mods.keeps = 'card'; for (const m of Object.values(__fake.mods.mods)) m.card = true; __fake.mods.mods['old-mod'].card = false");
  await refresh();
  assert.equal(await one('CARD MOD'), 'CARD MOD | Third-party | 2.0.0 · Nobody [Remove]');
  assert.equal(await one('OLD MOD'), 'OLD MOD | Third-party | 1.0.0 · Nobody | Needs a newer fpvOS · Not on the SD card yet [Remove]');
  await choose('hover-test.zip', await zipOf({ 'mod.json': te.encode(manifest('hover-test', { version: '1.2.0' })), 'main.luau': te.encode(SCRIPT) }));
  c = await card();
  assert.deepEqual([c.state, c.against, c.put], ['newer', '1.0.0 → 1.2.0', 'Update']);
  await put();
  assert.equal(await note(), 'HOVER TEST 1.2.0 installed.');
  // the same version with other files; an older one
  await choose('hover-test-b.zip', await zipOf({ 'mod.json': te.encode(manifest('hover-test', { version: '1.2.0' })), 'main.luau': te.encode(`${SCRIPT}-- by hand\n`) }));
  c = await card();
  assert.deepEqual([c.state, c.against, c.put], ['differs', 'Same version, different files', 'Install']);
  await choose('hover-test-c.zip', await zipOf({ 'mod.json': te.encode(manifest('hover-test', { version: '1.1.0' })), 'main.luau': te.encode(SCRIPT) }));
  c = await card();
  assert.deepEqual([c.state, c.against, c.put], ['older', 'Older than yours: 1.2.0 → 1.1.0', 'Install']);
  await cancel();
  await press('Remove CARD MOD'); await idle();
  assert.equal(await js("'card-mod' in __fake.mods.mods"), false);
  // their SD card not ready: where the mod is meanwhile is said
  await js("__fake.mods.keeps = 'goggles'");
  await refresh();
  await choose('late-test.zip', await zipOf({ 'mod.json': te.encode(manifest('late-test', { name: 'LATE TEST' })), 'main.luau': te.encode(SCRIPT) }));
  await put();
  assert.equal(await note(), 'LATE TEST 1.0.0 installed. No SD card ready: it moves there once it is.');
  ok('kept on the SD card: put there, and taken off there from here');

  // the window is shut with the page: another view, and back
  await turn('manual');
  await lookUp('https://github.com/example-pilot/ring-run');
  await js("location.hash = '#home'");
  await until("!document.querySelector('#mods-card').open && document.querySelector('#home').checkVisibility()", 5000, 'home, the window shut');
  await to('mods');
  await until("document.querySelector('#mods-card').open", 5000, 'back: the mod looked up is still there');
  await cancel();
  ok('the window goes with the page, and comes back with it');

  // goggles from before kinds: all are AR games, and where a mod came from is not told
  await open('ar&mods=old');
  assert.deepEqual([await kinds(), (await rows()).length], ['[AR games]', 4]);
  await lookUp('example-pilot/ring-run');
  await put();
  assert.equal(await note(), 'RING RUN 0.4.0 installed.');
  assert.equal(await one('RING RUN'), 'RING RUN | Third-party | 0.4.0 · Example Pilot [Remove]');
  assert.deepEqual([await sent('from'), await sent('install')], [0, 1]);
  ok('goggles from before kinds: one kind, a mod from a repository put on without a word of where from');

  // the pictures: a newer one of the game that is on them
  await open('ar&mods&one');
  assert.equal(await one('TEN RINGS'), 'TEN RINGS | Third-party | 1.0.0 · Example Pilot [Check for update,Remove]');
  await press('Check for update TEN RINGS'); await idle();
  c = await card();
  assert.deepEqual([c.against, c.rows['Files changed']], ['1.0.0 → 1.1.0', 'main.luau, mod.json, rings.luau (new)']);
  await screenshot('mods-update');
  await cancel();
  ok('pictures: a newer one of a mod on the goggles');

  // many: a search, in a tab with that many
  await open('ar&mods&many');
  const names = async () => (await rows()).map((r) => r.split(' | ')[0]);
  assert.equal(await js("document.querySelector('#mods-find').checkVisibility()"), own >= 9);
  await turn('installed');
  assert.deepEqual([(await names()).length, (await names())[0], (await names()).slice(-4), await js("document.querySelector('#mods-find').checkVisibility()")], [24, 'MOD 1', ['AR GATES', 'AIR RACE', 'WORLDS', 'LOCKDOWN'], true]);
  await screenshot('mods-installed');
  const find = (t) => js(`(() => { const f = document.querySelector('#mods-find'); f.focus(); f.value = ${JSON.stringify(t)}; f.dispatchEvent(new Event('input')); return document.activeElement === f; })()`);
  assert.equal(await find('mod 1'), true);
  assert.equal((await names()).length, 11);
  await find('fpvos canyon');
  assert.deepEqual(await names(), ['WORLDS']);
  assert.equal(await js("document.querySelector('#mods-list .pic').getAttribute('src').split('/').at(-1)"), 'worlds-cover.jpg');
  await find('zzz');
  assert.deepEqual([await names(), await js("document.querySelector('#mods-list-none').textContent"), await js("document.querySelector('#mods-find').checkVisibility()")], [[], 'Nothing found for “zzz”.', true]);
  // (another tab: the search is over)
  await turn('manual'); await turn('installed');
  assert.equal((await names()).length, 24);
  // AR's tab has nothing of the games
  await to('ar');
  await until("!document.querySelector('#ar-editor').hidden", 10000, 'AR settings read');
  assert.deepEqual(await js("[document.querySelectorAll('[data-group^=\"game.\"]').length, [...document.querySelectorAll('#ar-groups > .ar-part')].map((h) => h.textContent).join()]"), [0, 'AR engine,Quads and tuning']);
  await to('mods');
  assert.equal(await seen(), 'kinds,mods-installed');
  ok('many: searched, and the tab stays; AR’s tab has none of the games');

  // a mod with a cover: in its window, on the goggles in its zip, and shown; one the goggles cannot show is said
  const cover = fs.readFileSync(path.join(root, 'mods/covers/snake-cover.jpg'));
  await choose('cover-test.zip', await zipOf({ 'mod.json': te.encode(manifest('cover-test', { name: 'COVER TEST', card: { help: 'A made-up game.' } })), 'main.luau': te.encode(SCRIPT), 'cover.jpg': new Uint8Array(cover), 'cover-size-1.jpg': te.encode('no picture') }));
  c = await card();
  assert.match(c.rows.Picture, /^1280 x 720, \d+ KB$/);
  assert.equal(await js("document.querySelector('#mods-card .left').textContent"), '“cover-size-1.jpg” is not shown: it is not a JPEG the goggles can read.');
  await until("document.querySelector('#mods-card .mod-pic img')?.naturalWidth === 1280", 5000, 'its cover in the window');
  await screenshot('mods-cover-card');
  await put();
  const TILE = "document.querySelector('#mods-list [data-id=cover-test]')";
  await until(`${TILE}?.querySelector('img.pic')?.naturalWidth === 1280 && ${TILE}.querySelector('.help').textContent === 'A made-up game.'`, 5000, 'its cover on its tile');
  assert.deepEqual(await js("Object.keys(__fake.mods.unpacked(__fake.mods.mods['cover-test'].zip))"), ['mod.json', 'cover.jpg', 'main.luau']);   // (the kit's order: mod.json, then the names by their bytes)
  // the page opened again: this browser has kept it, for the very same files
  const mark = await js("fpvosMods.st.list.list.find((e) => e.id === 'cover-test').mark");
  await open('ar&mods&many=again');
  assert.deepEqual(await js(`import('./mods/covers.js').then(async (m) => { await m.loaded; const is = (mark) => { const k = m.known({ id: 'cover-test', mark }); return [k.help, k.picture.startsWith('blob:')]; }; return [is('${mark}'), is('00000000')]; })`), [['A made-up game.', true], ['', false]]);
  ok('a mod’s cover: in its window, sent with it, on its tile, kept in this browser by its mark');

  // a phone's width: nothing runs out of the page, in any tab
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await new Promise((r) => setTimeout(r, 300));
  for (const tab of ['catalog', 'installed', 'manual']) {
    await turn(tab);
    assert.ok(await js('document.documentElement.scrollWidth <= window.innerWidth + 1'), `${tab}: wider than a phone`);
    await screenshot(`mods-phone-${tab}`);
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  ok('fits a phone');

  // not in the catalog: a mod with a program of its own does not go on, on goggles that would run it, and the window says why
  await open('ar&mods=releases');
  const before = asked.length;
  await lookUp('example-pilot/ring-race');
  let none = await card();
  assert.deepEqual([none.name, none.rows.Tag, none.off, none.blocked], ['RING RACE', 'v1.0.0', true, FROM_CATALOG]);
  assert.deepEqual(asked.slice(before).filter((u) => /github/.test(u)).map((u) => new URL(u).pathname), ['/example-pilot/ring-race/dist/index.json', '/example-pilot/ring-race/dist/v1.0.0/fpvos-mod.zip']);
  // ... while a script mod's release goes on as ever, said not to be in it
  await lookUp('example-pilot/low-pass');
  none = await card();
  assert.deepEqual([none.rows.Tag, none.rows.Check, none.checked, none.off], ['v0.2.0', NOT_OURS, NOT_LOOKED, false]);
  await cancel();
  ok('not in the catalog: a mod with a program of its own is not put on, a script mod’s release is');
  await js("document.querySelector('#header-connect').click()");
  await until("location.hash === '#home' && document.querySelector('#go-mods').hidden", 5000, 'Disconnect: home, no Mods card');
  ok('Disconnect closes it, and its card goes');
  assert.deepEqual(b.problems.filter((p) => !/404|Failed to load resource/.test(p)), []);
  assert.deepEqual(asked.filter((u) => /catalog|attestation/.test(u)), []);
  ok('no other server was ever asked for the catalog');
} finally { await b.close(); }

// ---- Part 2: a made-up catalog, releases, program mods. Goggles that take releases
// (?mods=releases), and the ones from before (?mods=old).
({ b, asked, cdp, js, until, screenshot, open, rows, listing, kinds, turn, note, card, press, idle, put, cancel, sent, choose, lookUp, github0, to, one, refresh } = await page(
  `window.__modsOpts = { takes: { 'ar-game': 'AR games' }, later: { theme: 'Themes' }, keeps: 'card', updates: new URLSearchParams(location.search).has('updates') };
    window.__modsOn = new URLSearchParams(location.search).has('older') ? { 'sky-loops': { name: 'SKY LOOPS', version: '1.0.0', by: 'Example Pilot', card: true, from: ${JSON.stringify(fromText({ owner: 'example-pilot', repo: 'sky-loops', tag: 'v1.0.0', sha256: loops100.sha256 }))} } } : {};
    if (new URLSearchParams(location.search).has('many')) Object.assign(window.__modsOn, ${JSON.stringify(Object.fromEntries([bad, moved, glide].map((m) => [m.id, { name: m.name, version: '1.0.0', by: m === moved ? 'Somebody Else' : 'Example Pilot', card: true, from: fromText({ owner: 'example-pilot', repo: m.id, tag: 'v1.0.0', sha256: 'b'.repeat(64) }) }])))});`, CATALOG));
try {
  // what GitHub was asked: host, and the path with a SHA-256 or a commit's id shortened
  const reqs = () => asked.filter((u) => /github/.test(u)).map((u) => new URL(u).host.split('.')[0] + decodeURIComponent(new URL(u).pathname).replace(/^\/repos/, '').replace(/[0-9a-f]{64}/g, 'SHA').replace(/[0-9a-f]{40}/g, 'COMMIT'));
  const last2 = () => js("__fake.mods.asked.filter((a) => a.startsWith('mods:')).slice(-2)");
  // the pilot's own mods (the game that came with the goggles is left out)
  const mine = async () => (await rows()).filter((r) => !r.startsWith('POP-UP GATES'));
  // the line over what is installed, its button, and the number on the tab; null: no such line
  const bar = () => js("(() => { const b = document.querySelector('#mods-updates'), n = document.querySelector('#mods-tab-installed .count').textContent; return b.hidden ? null : [b.querySelector('span').textContent, b.querySelector('button').textContent, n]; })()");
  const updateAll = async () => { await js("document.querySelector('#mods-updates button').click()"); await idle(); };
  const theme = async (fn) => { await js("document.querySelector('#mods-kinds [data-kind=theme]').click()"); const got = await fn(); await js("document.querySelector('#mods-kinds [data-kind=ar-game]').click()"); return got; };

  await open('ar&mods=releases');
  assert.deepEqual([await kinds(), await bar(), reqs()], ['[AR games],Themes', null, []]);
  // each of the kind chosen, with whose it is; somebody else's text stays text; what these goggles cannot take has no button
  assert.deepEqual(await listing(), ['SKY LOOPS | Third-party | 1.1.0 · Example Pilot [Install]', 'RING RACE | Official | 1.0.0 · Example Pilot [Install]', '<img src=x onerror=1> | Third-party | 1.1.0 · <b>x</b> [Install]']);
  assert.deepEqual(await js("[...document.querySelectorAll('#mods-catalog-list .help')].map((h) => h.textContent)"), ['Loops in the sky, one after the other.', 'A race through rings.', '<script>window.__pwned = 1</script>']);
  assert.deepEqual(await js("[window.__pwned ?? null, document.querySelectorAll('#mods-catalog-list script, #mods-catalog-list b').length]"), [null, 0]);
  // its picture, from the page's own server; the drawing for one without, or whose picture is not there
  await until("document.querySelector('#mods-catalog-list img')?.naturalWidth && document.querySelectorAll('#mods-catalog-list .pic.none').length === 2", 5000, 'the pictures');
  assert.equal(await js("[...document.querySelectorAll('#mods-catalog-list .mod-pic > .pic')].map((p) => p.tagName === 'IMG' ? new URL(p.src).pathname : 'drawing').join()"), '/mods/pictures/sky-loops.jpg,drawing,drawing');
  assert.deepEqual(await theme(listing), ['NIGHT INK | Third-party | 2.0.0 · Example Pilot | Not on these goggles yet []']);
  assert.equal(await js("document.querySelector('#mods-catalog-list .mods-level').title"), 'Approved by fpvOS.');
  await refresh();
  assert.deepEqual(reqs(), []);   // (the page's own file)
  await screenshot('mods-catalog');
  ok('the catalog: read by itself once the goggles’ list is, a kind at a time; what is not for these goggles says so; no word of updates');

  // from the catalog: looked at in its window first, then put on by the button there, as the release's own zip
  asked.length = 0;
  await press('Install SKY LOOPS'); await idle();
  let c = await card();
  assert.deepEqual([c.name, c.state, c.checked, c.blocked, c.put, c.off], ['SKY LOOPS', 'new', 'Approved by fpvOS.', '', 'Install', false]);
  assert.deepEqual(c.rows, { Version: '1.1.0', Kind: 'AR game', By: 'Example Pilot', Repository: 'example-pilot/sky-loops', Tag: 'v1.1.0', 'SHA-256': short(loops110), Check: 'Approved by us, in the fpvOS catalog, build checked', Files: `4 files, ${size(loops110)}`,
    Picture: 'None: the goggles show a drawing', 'For these goggles': 'Yes', 'On the goggles': 'New: not on the goggles yet' });
  assert.deepEqual([reqs(), await sent('begin'), (await mine()).length], [['raw/example-pilot/sky-loops/dist/v1.1.0/fpvos-mod.zip'], 0, 0]);
  await put();
  assert.equal(await note(), 'SKY LOOPS 1.1.0 installed.');
  assert.deepEqual(await mine(), ['SKY LOOPS | Third-party | 1.1.0 · Example Pilot [Remove]']);   // (the catalog has it: it says when there is a newer one)
  assert.deepEqual(await last2(), [`mods: from github:example-pilot/sky-loops@v1.1.0 sha256:${loops110.sha256}`, 'mods: install']);
  assert.deepEqual(await js("[...__fake.mods.mods['sky-loops'].zip]"), [...loops.repo.commits.dist['v1.1.0/fpvos-mod.zip']]);   // the very bytes
  assert.equal((await listing())[0], 'SKY LOOPS | Third-party | 1.1.0 · Example Pilot [Remove]');
  assert.equal(await js("document.querySelector('#mods-catalog').checkVisibility()"), true);   // (the tab stays)
  assert.deepEqual(reqs().filter((r) => r.startsWith('api/')), []);
  ok('a listed mod: shown with its repository, tag, SHA-256 and its place in the catalog, put on by the window’s button with which release it is; no counted question');

  // a listed mod with a program of its own: the catalog checked where it was built, so it goes on; its built file is what is sent
  await press('Install RING RACE'); await idle();
  c = await card();
  assert.deepEqual([c.rows.Check, c.rows.Tag, c.checked, c.blocked, c.off, await js("!!document.querySelector('#mods-compare')")], ['Approved by us, in the fpvOS catalog, build checked', 'v1.0.0', '', '', false, false]);
  await put();
  assert.deepEqual(await js("Object.keys(__fake.mods.unpacked(__fake.mods.mods['ring-race'].zip))"), ['mod.json', 'README.md', 'bin/rk3568/main']);
  assert.deepEqual([(await mine())[1], reqs().filter((r) => r.startsWith('api/'))], ['RING RACE | Third-party | 1.0.0 · Example Pilot [Remove]', []]);
  ok('a listed mod with a program of its own: put on as its release');

  // not in the catalog, by its address: its release, said to be not in the catalog; no counted question
  asked.length = 0;
  await lookUp('https://github.com/example-pilot/low-pass');
  c = await card();
  assert.deepEqual(c.rows, { Version: '0.2.0', Kind: 'AR game', By: 'Example Pilot', Repository: 'example-pilot/low-pass', Tag: 'v0.2.0', 'SHA-256': short(pass.releases[0]), Check: NOT_OURS, Files: `3 files, ${size(pass.releases[0])}`,
    Picture: 'None: the goggles show a drawing', 'For these goggles': 'Yes', 'On the goggles': 'New: not on the goggles yet' });
  assert.deepEqual([c.checked, c.blocked, c.off], [NOT_LOOKED, '', false]);   // (a script mod that is not listed is the pilot's to judge)
  assert.deepEqual(reqs(), ['raw/example-pilot/low-pass/dist/index.json', 'raw/example-pilot/low-pass/dist/v0.2.0/fpvos-mod.zip']);
  // compared with its source only when asked
  await js("document.querySelector('#mods-compare').click()"); await idle();
  c = await card();
  assert.deepEqual([c.rows.Source, c.rows.Check, await js("[!!document.querySelector('#mods-compare'), document.querySelector('#mods-card details').open]"), await sent('begin')], ['The same as the source at the tag', NOT_OURS, [false, true], 2]);
  assert.deepEqual(reqs().slice(2, 4), ['api/example-pilot/low-pass/commits/tags/v0.2.0', 'api/example-pilot/low-pass/git/trees/COMMIT']);
  await screenshot('mods-release');
  await put();
  assert.deepEqual(await last2(), [`mods: from github:example-pilot/low-pass@v0.2.0 sha256:${pass.releases[0].sha256}`, 'mods: install']);
  assert.equal(await one('LOW PASS'), 'LOW PASS | Third-party | 0.2.0 · Example Pilot [Check for update,Remove]');
  await lookUp('example-pilot/drifted');
  await js("document.querySelector('#mods-compare').click()"); await idle();
  assert.equal((await card()).rows.Source, 'Differs from the source at the tag: main.luau');
  await cancel();
  ok('a release from an address: repository, tag, SHA-256 and not approved by us; compared with its source on the press: the same, or what differs');

  // a mod with a program of its own that is not listed: not put on, and the window says why
  asked.length = 0;
  await lookUp('example-pilot/gate-dash');
  c = await card();
  assert.deepEqual([c.name, c.rows.Repository, c.rows.Tag, c.off, c.blocked, await js("!!document.querySelector('#mods-compare')")], ['GATE DASH', 'example-pilot/gate-dash', 'v1.0.0', true, FROM_CATALOG, false]);
  assert.deepEqual(reqs(), ['raw/example-pilot/gate-dash/dist/index.json', 'raw/example-pilot/gate-dash/dist/v1.0.0/fpvos-mod.zip']);   // (GitHub is asked for no build record)
  // ... and never from a zip file, not even the listed one's
  await choose('ring-race.zip', race.repo.commits.dist['v1.0.0/fpvos-mod.zip']);
  c = await card();
  assert.deepEqual([c.rows.From, c.off, c.blocked], ['The zip file ring-race.zip', true, FROM_CATALOG]);
  await cancel();
  assert.deepEqual([(await mine()).map((r) => r.split(' | ')[0]), await sent('begin')], [['SKY LOOPS', 'RING RACE', 'LOW PASS'], 3]);
  ok('a mod with a program of its own that is not listed: not put on, by its address or from a zip file, and the window says why');

  // goggles with an older release of a listed mod: a newer one from the catalog, which was read on opening
  await open('ar&mods=releases&older');
  assert.deepEqual([await bar(), reqs().filter((r) => /sky-loops/.test(r))], [['1 update', 'Update', '1'], []]);
  assert.deepEqual(await mine(), ['SKY LOOPS | Third-party | 1.0.0 → 1.1.0 · Example Pilot [Update,Remove]']);
  assert.equal((await listing())[0], 'SKY LOOPS | Third-party | 1.0.0 → 1.1.0 · Example Pilot [Update,Remove]');
  asked.length = 0;
  await press('Update SKY LOOPS'); await idle();
  c = await card();
  assert.deepEqual([c.state, c.against, c.rows.Check, c.put], ['newer', '1.0.0 → 1.1.0', 'Approved by us, in the fpvOS catalog, build checked', 'Update']);
  assert.deepEqual([reqs(), await sent('begin'), (await mine())[0].includes('1.0.0 →')], [['raw/example-pilot/sky-loops/dist/v1.1.0/fpvos-mod.zip'], 0, true]);   // (nothing is updated by itself)
  await put();
  assert.equal(await note(), 'SKY LOOPS 1.1.0 installed.');
  assert.deepEqual([await mine(), (await listing())[0], await bar()], [['SKY LOOPS | Third-party | 1.1.0 · Example Pilot [Remove]'], 'SKY LOOPS | Third-party | 1.1.0 · Example Pilot [Remove]', null]);
  ok('a newer release: marked from the catalog without a request, in both tabs; put on only by the window’s button');

  // the repository has a release we have not approved: never offered, not by its address either, and the window says which one this is
  fs.writeFileSync(catalogFile, JSON.stringify({ format: 1, mods: [listed(loops, 'listed', 'Loops.', { releases: [{ ...loops100, checked: true, attested: true }] })] }));
  asked.length = 0;
  await open('ar&mods=releases&older&approved');
  assert.deepEqual([await bar(), await mine(), reqs()], [null, ['SKY LOOPS | Third-party | 1.0.0 · Example Pilot [Remove]'], []]);
  asked.length = 0;
  await lookUp('https://github.com/example-pilot/sky-loops/releases/tag/v1.1.0');
  c = await card();
  assert.deepEqual([c.rows.Version, c.rows.Check, reqs()], ['1.0.0', 'Approved by us, in the fpvOS catalog, build checked', ['raw/example-pilot/sky-loops/dist/v1.0.0/fpvos-mod.zip']]);
  assert.equal(await js("document.querySelector('#mods-card .left').textContent"), 'SKY LOOPS is in the catalog. This is not v1.1.0, which we have not approved, but the version we approved last.');
  await screenshot('mods-approved');
  await cancel();
  ok('a listed mod’s newer release that we have not approved: not offered, and its address gives the approved one');

  // another author's mod with the same id, from an address: asked about before it takes the other's place
  const copy = await released('someone-else/sky-loops', 'sky-loops', 'SKY LOOPS', [['3.0.0']]);
  await lookUp('someone-else/sky-loops');
  c = await card();
  assert.deepEqual([c.rows.Check, c.checked, c.off, await js("[...document.querySelectorAll('#mods-card .left')].map((p) => p.textContent)")], [NOT_OURS, NOT_LOOKED, false, [
    'The goggles have another mod with the id “sky-loops”: SKY LOOPS by Example Pilot from example-pilot/sky-loops. This one takes its place.']]);
  await js("document.querySelector('#mods-put').click()");
  assert.deepEqual([(await card()).put, await sent('begin')], ['Replace SKY LOOPS?', 0]);
  await screenshot('mods-another-author');
  await put();
  assert.deepEqual([await sent('begin'), await js("__fake.mods.mods['sky-loops'].version")], [1, '3.0.0']);
  assert.equal(copy.releases[0].version, '3.0.0');
  fs.writeFileSync(catalogFile, CATALOG);
  ok('a mod of another author with the id of one on the goggles: asked first, then in its place');

  // a phone's width, with the window open
  await open('ar&mods=releases');
  await press('Install RING RACE'); await idle();
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(await js('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'wider than a phone');
  await screenshot('mods-catalog-phone');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cancel();
  ok('the window fits a phone');

  // a mod with a program of its own looked up by its address before the catalog was read: the catalog is read for it.
  // One that cannot be read is said, and nothing goes on; read, the listed one goes on and the other does not
  fs.writeFileSync(catalogFile, 'not a catalog');
  await open('ar&mods=releases&older&unread');
  // (the goggles' mods are there all the same, each asking its own repository; why there is no catalog is said in its tab only)
  assert.deepEqual([await mine(), await bar(), await note()], [['SKY LOOPS | Third-party | 1.0.0 · Example Pilot [Check for update,Remove]'], null, '']);
  assert.equal(await js("document.querySelector('#mods-catalog-why').textContent"), 'The catalog cannot be read: it is not as fpvOS ModKit makes it.');
  asked.length = 0;
  await press('Check for update SKY LOOPS'); await idle();
  // (which version we approved is the catalog's to say: without it none is offered)
  assert.deepEqual([await card(), reqs()], [null, []]);
  assert.match(await note(), /^The catalog cannot be read/);
  asked.length = 0;
  await lookUp('example-pilot/ring-race');
  c = await card();
  assert.deepEqual([c.blocked, c.off], [NO_CATALOG, true]);
  assert.deepEqual(reqs(), ['raw/example-pilot/ring-race/dist/index.json', 'raw/example-pilot/ring-race/dist/v1.0.0/fpvos-mod.zip']);
  fs.writeFileSync(catalogFile, CATALOG);
  await lookUp('example-pilot/ring-race');
  c = await card();
  assert.deepEqual([c.rows.Check, c.off, c.blocked, await js("document.querySelector('#mods-catalog-why').textContent")], ['Approved by us, in the fpvOS catalog, build checked', false, '', '']);
  await lookUp('example-pilot/gate-dash');
  c = await card();
  assert.deepEqual([c.blocked, c.off], [FROM_CATALOG, true]);
  assert.deepEqual(reqs().filter((r) => /catalog|^api/.test(r)), []);
  await lookUp('example-pilot/ring-race');
  await put();
  assert.equal(await note(), 'RING RACE 1.0.0 installed.');
  ok('a mod with a program of its own by its address: the catalog is read for it; not readable, or not listed there: not put on');

  // the first goggles (no kinds, no releases, an older API): offered the release they can run, told nothing of where from; a program is not for them
  await open('ar&mods=old');
  assert.deepEqual(await listing(), ['SKY LOOPS | Third-party | 1.0.0 · Example Pilot [Install]', 'RING RACE | Official | 1.0.0 · Example Pilot | Needs a newer fpvOS []', '<img src=x onerror=1> | Third-party | 1.1.0 · <b>x</b> | Needs a newer fpvOS []']);
  assert.deepEqual(await theme(listing), ['NIGHT INK | Third-party | 2.0.0 · Example Pilot | Needs a newer fpvOS []']);
  await press('Install SKY LOOPS'); await idle();
  c = await card();
  assert.deepEqual([c.rows.Version, c.rows.Tag, c.rows.Check, c.blocked], ['1.0.0', 'v1.0.0', 'Approved by us, in the fpvOS catalog, build checked', '']);
  await put();
  assert.equal(await note(), 'SKY LOOPS 1.0.0 installed.');
  assert.deepEqual([await mine(), await sent('from'), await sent('install')], [['SKY LOOPS | Third-party | 1.0.0 · Example Pilot [Remove]'], 0, 1]);
  await lookUp('example-pilot/gate-dash');
  c = await card();
  assert.deepEqual([c.off, c.blocked], [true, NO_PROGRAMS]);
  await cancel();
  ok('goggles from before releases: the release they can run goes on as before, with no word of where from; no program mod');

  // a newer one of a game that came with the goggles: offered in the catalog, in its place, and back again
  await open('ar&mods=releases&updates');
  assert.deepEqual(await rows(), ['POP-UP GATES | Official | 1.0.0 · fpvOS [Built in]']);
  fs.writeFileSync(catalogFile, JSON.stringify({ format: 1, mods: [listed(gates, 'official', 'Gates that come up ahead of you.')] }));
  await refresh();
  assert.deepEqual(await listing(), ['POP-UP GATES | Official | 1.0.0 → 1.1.0 · Example Pilot [Update]']);
  assert.equal((await rows())[0], 'POP-UP GATES | Official | 1.0.0 → 1.1.0 · fpvOS [Update]');
  await press('Update POP-UP GATES'); await idle();
  c = await card();
  assert.deepEqual([c.state, c.against, c.checked, c.off, c.blocked], ['newer', '1.0.0 → 1.1.0', '', false, '']);
  await put();
  assert.equal(await note(), 'POP-UP GATES 1.1.0 installed.');
  assert.deepEqual(await rows(), ['POP-UP GATES | Official | 1.1.0 · fpvOS [Back to 1.0.0]']);
  await press('Back to 1.0.0 POP-UP GATES'); await idle();
  assert.equal(await note(), 'POP-UP GATES is back to 1.0.0.');
  assert.deepEqual([(await rows())[0].includes('1.0.0 → 1.1.0'), await js('Object.keys(__fake.mods.mods).length')], [true, 0]);
  ok('a newer one of a game that came with the goggles: from the catalog, in its place, and back to the one that came');

  // several at once: one after another, the one in the middle whose file is not the listed one left out, and one with another maker now
  // kept for its window; a game that came with the goggles is one of them. The others are as they were
  fs.writeFileSync(catalogFile, JSON.stringify({ format: 1, mods: [listed(loops, 'listed', 'Loops.'), listed(bad, 'listed', 'Bad.', { releases: bad.releases.map((r) => ({ ...r, sha256: 'e'.repeat(64), checked: true, attested: true })) }),
    listed(moved, 'listed', 'Moved.'), listed(gates, 'official', 'Gates.'), listed(glide, 'listed', 'Glide.')] }));
  await open('ar&mods=releases&updates&older&many');
  await turn('installed');
  assert.deepEqual(await bar(), ['5 updates', 'Update all', '5']);
  assert.equal(await sent('begin'), 0);
  await screenshot('mods-updates');
  asked.length = 0;
  await updateAll();
  assert.equal(await note(), 'Updated: SKY LOOPS 1.1.0, POP-UP GATES 1.1.0, LONG GLIDE 1.1.0. Not updated: BAD FILE: The zip of example-pilot/bad-file v1.1.0 is not the one that release names. NEW HANDS: it is by Example Pilot now, not by Somebody Else. Use its own Update button.');
  assert.deepEqual([await sent('install'), await card()], [3, null]);
  assert.deepEqual(await bar(), ['2 updates', 'Update all', '2']);
  assert.deepEqual(await js("Object.entries(__fake.mods.mods).map(([id, m]) => id + ' ' + m.version).sort()"), ['bad-file 1.0.0', 'long-glide 1.1.0', 'new-hands 1.0.0', 'popup-gates 1.1.0', 'sky-loops 1.1.0']);
  assert.deepEqual(reqs().filter((r) => !/^raw\/.*\/v1\.1\.0\/fpvos-mod\.zip$/.test(r)), []);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  assert.ok(await js('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'wider than a phone');
  await screenshot('mods-updated-phone');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  // the one kept back: by its own button, its window first
  await press('Update NEW HANDS'); await idle();
  assert.equal((await card()).rows.By, 'Example Pilot');
  await put();
  assert.deepEqual(await bar(), ['1 update', 'Update', '1']);
  ok('Update all: one after another, those that cannot go on left out with why, and one with another maker kept for its window');
  fs.writeFileSync(catalogFile, CATALOG);
  await open('ar&mods=releases&older');
  await updateAll();
  assert.deepEqual([await note(), await bar()], ['Updated: SKY LOOPS 1.1.0.', null]);
  ok('one to update: the same button, and then no word of updates');

  // pressing a mod: more about it, from the catalog, with its tile's buttons; GitHub is asked when it is put on, and not before
  fs.writeFileSync(catalogFile, CATALOG);
  await open('ar&mods=releases');
  asked.length = 0;
  const more = (id, name) => js(`[...document.querySelectorAll('#${id} .mod .more')].find((x) => x.textContent === '${name}').click()`);
  const about = () => js("(() => { const c = document.querySelector('#mods-card'), s = (q) => [...c.querySelectorAll(q)].map((e) => e.textContent); return c.open ? [s('h3')[0], s('.mods-level')[0], s('.facts')[0], s('.help')[0] ?? '', s('dt').map((t, i) => t + ': ' + s('dd')[i]).filter((t) => !/^(Size|Released)/.test(t)), s('.acts button').join()] : null; })()");
  // (a press on the tile, wherever it is, is a press on its name; on its button, on the button)
  assert.deepEqual(await js("(() => { const t = document.querySelector('#mods-catalog-list .mod'), at = (e) => { const r = e.getBoundingClientRect(), h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return h.className || h.textContent; }; t.scrollIntoView(); return [at(t.querySelector('.mod-pic')), at(t.querySelector('.help')), at(t.querySelector('.acts button'))]; })()"), ['more', 'more', 'solid']);
  await more('mods-catalog-list', 'SKY LOOPS');
  const told = ['SKY LOOPS', 'Third-party', '1.1.0 · Example Pilot', 'Loops in the sky, one after the other. The wider ones come first. It cannot see trees.', ['Compatibility: GPS, Indoor, VRX Pro', 'Options: Loop size, Ghost lines', 'Source: example-pilot/sky-loops']];
  assert.deepEqual([await about(), reqs()], [[...told, 'Install,Close'], []]);
  await screenshot('mods-about');
  await js("[...document.querySelectorAll('#mods-card .acts button')][0].click()"); await idle();
  assert.deepEqual([await about(), await note(), reqs()], [[...told, 'Remove,Close'], 'SKY LOOPS 1.1.0 installed.', ['raw/example-pilot/sky-loops/dist/v1.1.0/fpvos-mod.zip']]);
  await js("[...document.querySelectorAll('#mods-card .acts button')][0].click()"); await idle();
  assert.deepEqual([(await about()).at(-1), await note()], ['Install,Close', 'SKY LOOPS removed.']);
  await cancel();
  assert.equal(await about(), null);
  // (somebody else's text stays text here too)
  await more('mods-catalog-list', '<img src=x onerror=1>');
  assert.deepEqual([(await about())[0], await js("[window.__pwned ?? null, document.querySelectorAll('#mods-card h3 *, #mods-card .facts *').length]")], ['<img src=x onerror=1>', [null, 0]]);
  await cancel();
  // (a theme for both chips and a receiver by its name)
  await js("fpvosMods.st.catalog.mods.find((m) => m.id === 'night-ink').releases[0].devices = ['soc:rk3568', 'caddx-ascent-vrx-pro', 'soc:ar9311', 'made-up-goggles']; document.querySelector('#mods-kinds [data-kind=theme]').click()");
  await more('mods-catalog-list', 'NIGHT INK');
  assert.equal((await about())[4][0], 'Compatibility: VRX Pro, AR9311, Made Up Goggles');
  await cancel();
  await js("document.querySelector('#mods-kinds [data-kind=ar-game]').click()");
  // from Installed: gone from the goggles, the window goes
  await press('Install SKY LOOPS'); await idle(); await put();
  await js("document.querySelector('#mods-tab-installed').click()");
  await more('mods-list', 'SKY LOOPS');
  assert.equal((await about()).at(-1), 'Remove,Close');
  await js("[...document.querySelectorAll('#mods-card .acts button')][0].click()"); await idle();
  assert.deepEqual([await about(), await note(), await js("document.querySelector('#mods-note').checkVisibility()")], [null, 'SKY LOOPS removed.', true]);
  ok('pressing a mod: what it is in full, how it plays, its options and source, put on and taken off from there; GitHub is asked for the zip only');
  assert.deepEqual(b.problems.filter((p) => !/404|Failed to load resource/.test(p)), []);
  assert.deepEqual(asked.filter((u) => !/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//.test(u)), []);   // no other host was ever asked
  assert.deepEqual(asked.filter((u) => /attestation/.test(u)), []);
  console.log(`all passed; pictures in ${out}`);
} finally { await b.close(); }
