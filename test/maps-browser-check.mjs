// A mod's map in the Map Editor, in a real browser: what the mod declares is placed, changed, kept, saved on the
// goggles, exported and imported, and the mod's window in Mods leads there. Only what is on the connected goggles is offered. The mods and the place are made up; no server is asked.
// CHROME=<browser> node test/maps-browser-check.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './browser-harness.mjs';
import { CoursesGoggle } from './courses-goggle.mjs';
import { MapsGoggle } from './maps-goggle.mjs';
import { ModsGoggle } from './mods-goggle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'maps-check-'));
fs.mkdirSync(out, { recursive: true });
const CONTENT = [{ id: 'arenas', name: 'ARENAS', kind: 'map', most: 20, fields: [{ id: 'waves', name: 'WAVES', kind: 'number', from: 1, to: 10, default: 3 }],
  items: [{ id: 'turret', name: '<b>TURRET</b>', shape: 'point', most: 3, height: [3, 40], turns: true, fields: [{ id: 'boss', name: 'BOSS', kind: 'switch' }, { id: 'gun', name: 'GUN', kind: 'choice', choices: ['LASER', 'NET'] }] },
    { id: 'patrol', name: 'PATROL', shape: 'path', most: 2 }, { id: 'safe', name: 'SAFE ZONE', shape: 'zone', least: 1, most: 2, size: [5, 60] }, { id: 'ring', name: 'RING', shape: 'gate', size: [4, 10] }] }];
const mod = (id, name, more) => ({ repo: `example-pilot/${id}`, level: 'listed', id, kind: 'ar-game', name, author: 'Example Pilot', summary: 'Made up.', picture: '', withdrawn: [], releases: [], ...more });
const SUM = 'a'.repeat(64), rel = (id, v) => ({ version: v, tag: `v${v}`, zip: `v${v}/fpvos-mod.zip`, sha256: SUM, size: 1000, engine: 'luau', api: '1.0', devices: ['soc:rk3568'], date: '2026-01-02', checked: true, attested: true });
const CATALOG = JSON.stringify({ format: 1, mods: [mod('arena-test', 'ARENA', { content: CONTENT, releases: [rel('arena-test', '1.1.0'), rel('arena-test', '1.0.0')] }), mod('away-test', 'AWAY', { content: CONTENT, releases: [rel('away-test', '1.0.0')] }), mod('race-test', 'RACE', { courses: true }), mod('plain-test', 'PLAIN', {})] });
const asked = [];
let b;
b = await openBrowser({ root, out, onEvent: (e) => {
  if (e.method !== 'Fetch.requestPaused') return;
  const { requestId, request } = e.params, own = /catalog\.json/.test(request.url);
  if (!own) asked.push(request.url);
  b.cdp('Fetch.fulfillRequest', { requestId, responseCode: own ? 200 : 404, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'access-control-allow-origin', value: '*' }], body: own ? Buffer.from(CATALOG).toString('base64') : '' }).catch(() => {});
} });
const { cdp, evaluate: js, until, screenshot, origin } = b;
const ok = (what) => console.log(`ok  ${what}`);
try {
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*catalog.json*' }, { urlPattern: 'https://*' }] });
  await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: out }, false);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  // goggles with ARENA on them; ?without: not there
  const on = (version) => ({ 'arena-test': { name: 'ARENA', version, by: 'Example Pilot', card: true, from: `github:example-pilot/arena-test@v${version} sha256:${SUM}` } });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `${fs.readFileSync(path.join(root, 'test/fake-serial.js'), 'utf8')}
    ;window.__CoursesGoggle = ${CoursesGoggle}; window.__courseFiles = {}; window.__ModsGoggle = ${ModsGoggle}; window.__MapsGoggle = ${MapsGoggle};
    window.__mapFiles = {}; window.__mapsTakes = /without/.test(location.search) ? {} : ${JSON.stringify({ 'arena-test': { title: 'ARENA', content: CONTENT } })};
    window.__modsOpts = { takes: { 'ar-game': 'AR games' }, keeps: 'card', api: '1.1', own: { snake: 'SNAKE' } };
    window.__modsOn = /without/.test(location.search) ? {} : ${JSON.stringify(on('1.1.0'))};` });
  let visits = 0;
  const visit = async (more = '&courses&maps') => {
    await cdp('Page.navigate', { url: `${origin}/?device=vrxpro&mods=releases${more}&visit=${++visits}#home` });
    await until(`new RegExp('visit=${visits}$').test(location.search) && document.readyState === 'complete' && !!globalThis.fpvosCourses && !document.querySelector('#header-connect').hidden`, 10000, 'the page');
    await js("document.querySelector('#header-connect').click()");
    await until("document.querySelector('#go-courses').checkVisibility()", 10000, 'its card');
    await js("document.querySelector('#go-courses').click()");
    await until("!document.querySelector('#courses').hidden && fpvosCourses.gog.has !== null && !fpvosCourses.gog.work", 10000, 'the view');
  };
  const offered = () => js("[...document.querySelectorAll('#cb-for option')].map((o) => o.textContent)");
  await visit('&courses&maps&without');
  assert.deepEqual(await offered(), ['Race course']);
  await visit('&courses');
  assert.deepEqual(await offered(), ['Race course']);
  await visit('&maps&without');
  assert.deepEqual([await offered(), await js("[document.querySelector('#cb-none').checkVisibility(), document.querySelector('.cb-main').checkVisibility(), document.querySelector('.cb-bar').checkVisibility()]")], [[], [true, false, false]]);
  await visit('&maps');
  assert.deepEqual([await offered(), await js('fpvosCourses.state.kind')], [['ARENA · ARENAS'], 'arena-test/arenas']);
  ok('only what the goggles say their mods take; a race course only where they take one; nothing at all: said');
  await js('localStorage.clear()');
  await visit();
  const c = () => js('JSON.parse(JSON.stringify(fpvosCourses.state.history.course))'), text = (id) => js(`document.querySelector('${id}').textContent`);
  const set = (id, v, type = 'input') => js(`(() => { const e = document.querySelector('${id}'); if (e.type === 'checkbox') e.checked = ${JSON.stringify(v)}; else e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('${type}', { bubbles: true })); })()`);
  assert.deepEqual(await offered(), ['Race course', 'ARENA · ARENAS']);
  assert.deepEqual(await js("[document.querySelector('#cb-items').hidden, document.querySelector('[data-mode=add]').hidden, document.title]"), [true, false, 'Map Editor · fpvOS Companion']);
  ok('a race course as ever, and beside it the maps of the mod on the goggles');

  let r;
  const look = async () => { await js("document.querySelector('[data-source=\"\"]')?.click(); fpvosCourses.map.go({ lat: 10, lon: 20 }, 18); document.querySelector('#cb-canvas').scrollIntoView({ block: 'center' })"); r = await js("(() => { const r = document.querySelector('#cb-canvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()"); };
  const mouse = (type, p) => cdp('Input.dispatchMouseEvent', { type, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, x: Math.round(p.x), y: Math.round(p.y) });
  const tap = async (u, v) => { const p = { x: r.x + r.w * u, y: r.y + r.h * v }; await mouse('mousePressed', p); await mouse('mouseReleased', p); };
  const drag = async (from, x, y) => { await mouse('mousePressed', from); for (let i = 1; i <= 5; i++) await mouse('mouseMoved', { x: from.x + x * i / 5, y: from.y + y * i / 5 }); await mouse('mouseReleased', { x: from.x + x, y: from.y + y }); };
  const key = async (k, more = {}) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, ...more }); };
  const pick = (id) => js(`document.querySelector('#cb-items [data-item=${id}]').click()`);
  const spotAt = (what) => js(`(async () => { const d = await import('/courses/draw.js'), m = fpvosCourses.map, t = fpvosCourses.state.history.course.things, q = ${what}, r = m.canvas.getBoundingClientRect(); return { x: q.x + r.x, y: q.y + r.y }; })()`);

  await look();
  await tap(0.4, 0.4);   // a course, begun: it is there when the map is done
  await set('#cb-for', 'arena-test/arenas', 'change');
  await look();
  assert.deepEqual([(await c()).takeoff, await js("[...document.querySelectorAll('#cb-items button')].every((x) => x.disabled)"), await js("document.querySelectorAll('#cb-items b').length")], [null, true, 0]);
  await tap(0.5, 0.85);
  await pick('turret'); for (const [u, v] of [[0.4, 0.45], [0.62, 0.45], [0.75, 0.6], [0.8, 0.7]]) await tap(u, v);
  assert.match(await text('#cb-say'), /3 at most/);
  await pick('patrol'); for (const [u, v] of [[0.3, 0.6], [0.33, 0.45], [0.5, 0.35]]) await tap(u, v);
  await pick('patrol'); await tap(0.7, 0.75);
  await pick('ring'); await tap(0.55, 0.7);
  let now = await c();
  assert.deepEqual([now.things.map((t) => [t.item, t.points?.length ?? 0]), now.gates.map((g) => [g.item, g.size])], [[['turret', 0], ['turret', 0], ['turret', 0], ['patrol', 3], ['patrol', 1]], [['ring', 6]]]);
  assert.match(await text('#cb-checks'), /SAFE ZONE: 1 needed/);
  await pick('safe'); await tap(0.5, 0.55);
  assert.doesNotMatch(await text('#cb-checks'), /needed/);
  assert.deepEqual(asked, []);
  ok('the mod\'s items placed: no more than it takes, a path point by point, a second path, and what is missing said');
  await screenshot('maps-placed');

  // changed: by its circles, by its numbers and by keys
  await js("document.querySelector('#cb-list [data-thing=\"5\"]').click()");
  await drag(await spotAt('d.edgeHandle(m, t[5])'), 40, 0);
  now = await c();
  assert.ok(now.things[5].radius > 16, `${now.things[5].radius}`);
  await js("document.querySelector('#cb-list [data-thing=\"0\"]').click()");
  await drag(await spotAt('d.liftHandle(m, d.standIn(t[0]))'), 0, -40);
  assert.ok((await c()).things[0].height > 11);
  const was = (await c()).things[0];
  await drag(await spotAt('m.pixel(t[0])'), 50, 0);
  now = await c();
  assert.ok(now.things[0].lon > was.lon && now.things[0].height === was.height);
  await set('#cb-t-heading', 90); await set('#cb-t-height', 999);
  await set('#cb-thing-fields-boss', true, 'change'); await set('#cb-thing-fields-gun', '1', 'change'); await set('#cb-map-fields-waves', '7');
  await js("document.querySelector('#cb-canvas').focus()");
  await key('ArrowUp'); await key('PageUp');
  now = await c();
  assert.deepEqual([now.things[0].heading, now.things[0].height, now.things[0].values, now.things[1].values, now.values], [90, was.height + 1, { boss: true, gun: 1 }, { boss: false, gun: 0 }, { waves: 7 }]);
  assert.ok(now.things[0].lat > was.lat);
  await js("document.querySelector('#cb-list [data-thing=\"3\"]').click(); document.querySelector('#cb-canvas').focus()");
  await key('Delete');
  assert.equal((await c()).things[3].points.length, 2);
  await js("document.querySelector('#cb-thing-delete').click()");
  assert.equal((await c()).things.length, 5);
  await js("document.querySelector('#cb-undo').click()");
  assert.equal((await c()).things.length, 6);
  ok('moved, raised, turned, made larger; its own settings and the map\'s; a point, then all of it deleted, and undone');

  // kept, each with its kind
  now = await c();
  await set('#cb-for', 'course', 'change');
  assert.deepEqual([!!(await c()).takeoff, (await c()).gates.length, 'things' in await c()], [true, 0, false]);
  await set('#cb-for', 'arena-test/arenas', 'change');
  assert.deepEqual([(await c()).things.length, await js("[...document.querySelectorAll('#cb-items button')].filter((x) => x.checkVisibility()).length")], [6, 4]);
  await visit();
  await until("globalThis.fpvosCourses?.state.kind === 'arena-test/arenas'", 10000, 'the map again');
  const kept = await c();
  assert.deepEqual([kept.things.map((t) => t.item), kept.values, kept.gates.length], [now.things.map((t) => t.item), { waves: 7 }, 1]);
  ok('kept in the browser beside the course, and there again after a reload');

  // exported, imported
  await look();
  await set('#cb-name', 'My arena');
  const file = async (button, name) => {
    await js("document.querySelector('#cb-export').click()");
    await until("document.querySelector('#cb-save-dialog').open", 5000, 'the choice');
    assert.equal(await js("document.querySelector('#cb-save-dialog').checkVisibility() && document.querySelector('#cb-save-title').textContent"), 'Export the map');
    await js(`document.querySelector('${button}').click()`);
    for (let i = 0; i < 50 && !fs.existsSync(path.join(out, name)); i++) await new Promise((x) => setTimeout(x, 100));
    return fs.readFileSync(path.join(out, name), 'utf8');
  };
  await js("window.showSaveFilePicker = undefined");
  const full = await file('#cb-save-dialog .solid', 'my-arena-arena-test.json');
  assert.deepEqual([JSON.parse(full).mod, JSON.parse(full).things.length, !!JSON.parse(full).start], ['arena-test', 7, true]);
  const shape = await file('#cb-save-shape', 'my-arena-arena-test-shape.json');
  assert.ok(!('start' in JSON.parse(shape)));
  const drop = (name, content) => js(`(() => { const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(content)}], '${name}')); document.querySelector('#courses').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d })); })()`);
  await set('#cb-for', 'course', 'change');
  await drop('m.json', full);
  await until("fpvosCourses.state.kind === 'arena-test/arenas' && /^Opened My arena/.test(document.querySelector('#cb-say').textContent)", 5000, 'the map opened');
  assert.equal((await c()).things.length, 6);
  await drop('s.json', shape);
  await until("fpvosCourses.state.whole && /no place/.test(document.querySelector('#cb-say').textContent)", 5000, 'the shape opened');
  await drop('x.json', full.replace('arena-test', 'other-test'));
  await until("/not installed/.test(document.querySelector('#cb-say').textContent)", 5000, 'another mod\'s map refused');
  ok('exported with its place and without, imported again from either; one of a mod that is not installed is refused');
  await js("document.querySelector('#cb-whole-done').click()");
  await drop('m.json', full);
  await until("/^Opened My arena/.test(document.querySelector('#cb-say').textContent)", 5000, 'the whole map again');

  // saved on the goggles, opened from them, used, deleted
  const rows = () => js("[...document.querySelectorAll('#cb-gog-list li')].map((l) => l.firstElementChild.innerText.replace(/\\s+/g, ' ').trim())"), ours = () => js("JSON.parse(JSON.stringify(window.__fake.maps.files['arena-test/arenas'] ?? {}))");
  const press = (what) => js(`[...document.querySelectorAll('#cb-goggles button, #cb-gog-dialog button, #cb-save')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === ${JSON.stringify(what)}).click()`);
  const saved = (name) => until(`document.querySelector('#cb-say').textContent === '${name} saved.' && !fpvosCourses.gog.work`, 5000, `${name} saved`);
  assert.deepEqual([await rows(), await text('#cb-gog-note'), await text('#cb-save')], [[], 'Nothing yet.', 'Save']);
  await press('Save');
  await saved('My arena');
  assert.equal((await ours())[1], full);
  assert.deepEqual(await rows(), ['My arena 7 items · in use']);
  await set('#cb-map-fields-waves', '4');
  await press('Save');
  await saved('My arena');
  assert.deepEqual([Object.keys(await ours()), JSON.parse((await ours())[1]).values.waves], [['1'], 4]);
  await set('#cb-name', 'Night arena');
  await press('Save');
  await until("document.querySelector('#cb-gog-dialog').open", 5000, 'the question');
  await press('Keep both');
  await saved('Night arena');
  assert.deepEqual(await rows(), ['My arena 7 items · in use', 'Night arena 7 items']);
  await press('Use Night arena');
  await until("!fpvosCourses.gog.work && fpvosCourses.gog.lists['arena-test/arenas'].now === '2'", 5000, 'in use');
  await js("document.querySelector('#cb-new').click()");
  assert.equal(await js("document.querySelector('#cb-save').disabled"), true);
  await press('Open My arena');
  await until("/^Opened My arena/.test(document.querySelector('#cb-say').textContent) && !fpvosCourses.gog.work", 5000, 'opened');
  assert.deepEqual([(await c()).things.length, (await c()).values], [6, { waves: 4 }]);
  await screenshot('maps-saved');
  await press('Delete Night arena');
  await until("document.querySelector('#cb-gog-dialog').open", 5000, 'asked to delete');
  await press('Delete');
  await until("document.querySelectorAll('#cb-gog-list li').length === 1", 5000, 'deleted');
  await js('window.__fake.maps.armed = true');
  await press('Save');
  await until("/^Not saved\\. Not while the aircraft is armed\\.$/.test(document.querySelector('#cb-say').textContent)", 5000, 'refused while armed');
  await js('window.__fake.maps.armed = false');
  const log = await js("document.querySelector('#log')?.textContent ?? ''");
  assert.ok(/a map for arena-test was saved/.test(log) && !/10\.000|20\.000|"lat"/.test(log), 'a place in the log');
  ok('saved on the goggles, the first in use at once; saved again over itself; a new name asks; used, opened, deleted; refused while armed');
  // which saved one a map is, is the map's own: not of another begun during the save, nor of one Undo brings back
  const begun = async () => { await look(); await tap(0.5, 0.85); await pick('safe'); await tap(0.5, 0.55); assert.equal((await c()).things.length, 1); };
  const asks = async (what) => {
    await press('Save');
    await until("document.querySelector('#cb-gog-dialog').open || /saved\\.$/.test(document.querySelector('#cb-say').textContent)", 5000, 'the save');
    assert.deepEqual([await js("document.querySelector('#cb-gog-dialog').open"), await text('#cb-gog-title')], [true, 'Replace MAP?'], what);
  };
  await js("document.querySelector('#cb-new').click()");
  await begun();
  await js("document.querySelector('#cb-save').click(); document.querySelector('#cb-new').click()");
  await saved('MAP');
  const first = (await ours())[2];
  assert.ok(first);
  await begun();
  await asks('another map, begun during the save, over the one saved');
  await press('Keep both');
  await saved('MAP');
  assert.deepEqual([Object.keys(await ours()), (await ours())[2]], [['1', '2', '3'], first]);
  await js("document.querySelector('#cb-new').click()");
  await begun();
  await js("document.querySelector('#cb-gog-list [data-id=\"2\"] [aria-label=\"Open MAP\"]').click()");
  await until("/^Opened MAP/.test(document.querySelector('#cb-say').textContent) && !fpvosCourses.gog.work", 5000, 'opened');
  await js("document.querySelector('#cb-undo').click()");
  await asks('the map from before Open, over the one opened');
  await press('Cancel');
  await js("document.querySelector('#cb-redo').click()");
  await press('Save');
  await saved('MAP');
  assert.deepEqual([Object.keys(await ours()), (await ours())[2]], [['1', '2', '3'], first]);
  // a number is given again: one Undo brings back is not the map that has its number now
  for (const id of ['2', '3']) {
    await js(`document.querySelector('#cb-gog-list [data-id="${id}"] [aria-label="Delete MAP"]').click()`);
    await until("document.querySelector('#cb-gog-dialog').open", 5000, 'asked to delete');
    await press('Delete');
    await until(`!fpvosCourses.gog.work && !document.querySelector('#cb-gog-list [data-id="${id}"]')`, 5000, 'deleted');
  }
  await js("document.querySelector('#cb-new').click()");
  await begun();
  await press('Save');
  await saved('MAP');
  await js("document.querySelector('#cb-new').click(); for (let i = 0; i < 4; i++) document.querySelector('#cb-undo').click()");
  assert.equal((await c()).things.length, 1);
  await asks('a map whose saved one was deleted, over the one with its number');
  await press('Cancel');
  await press('Open My arena');
  await until("/^Opened My arena/.test(document.querySelector('#cb-say').textContent) && !fpvosCourses.gog.work", 5000, 'opened');
  ok('Save replaces, without asking, only the one this map was opened from or saved as: also after New during a save, Undo and Delete');
  assert.equal(await js("[...document.querySelectorAll('#cb-items button')].filter((x) => x.checkVisibility()).length"), 4);
  for (const [name, width, height] of [['computer', 1360, 1000], ['phone', 390, 844]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: name === 'phone' });
    await new Promise((x) => setTimeout(x, 400));
    assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), name);
    await js("document.querySelector('#cb-fit').click(); document.querySelector('#cb-list [data-thing=\"0\"]').click(); scrollTo(0, 0)");
    await new Promise((x) => setTimeout(x, 400));
    await screenshot(`maps-${name}`);
  }
  ok('fits a phone');

  // from Mods, and home when the goggles go
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  await set('#cb-for', 'course', 'change');
  await js("location.hash = '#mods'");
  await until("fpvosMods.st.list && !fpvosMods.st.work && !fpvosMods.st.checking", 10000, 'the mods read');
  const about = async (name) => { await js(`[...document.querySelectorAll('#mods-catalog-list .mod .more')].find((x) => x.textContent === '${name}').click()`); return js("[...document.querySelectorAll('#mods-card .acts button')].map((x) => x.textContent)"); };
  assert.deepEqual(await about('AWAY'), ['Install', 'Close']);
  await js("document.querySelector('#mods-cancel').click()");
  assert.deepEqual(await about('ARENA'), ['Remove', 'Edit arenas', 'Close']);
  assert.deepEqual(await js("[...document.querySelectorAll('#mods-cancel')].length"), 1);
  await js("[...document.querySelectorAll('#mods-card .acts button')][1].click()");
  await until("!document.querySelector('#courses').hidden && fpvosCourses.state.kind === 'arena-test/arenas'", 5000, 'the editor from Mods');
  const made = (await c()).things.length;
  await js("document.querySelector('#header-connect').click()");
  await until("document.body.dataset.view === 'home' && !document.querySelector('#go-courses').checkVisibility()", 5000, 'home, without goggles');
  await js("document.querySelector('#header-connect').click()");
  await until("document.querySelector('#go-courses').checkVisibility()", 10000, 'connected again');
  await js("document.querySelector('#go-courses').click()");
  await until("fpvosCourses.gog.has !== null && !fpvosCourses.gog.work", 10000, 'read again');
  assert.deepEqual([await js('fpvosCourses.state.kind'), (await c()).things.length], ['arena-test/arenas', made]);
  ok('a mod\'s window leads there only when it is on the goggles; unplugged: home, and what was made is there again after');
  assert.deepEqual(asked, []);
  assert.deepEqual(b.problems, []);
  console.log(`Pictures in ${out}`);
} finally { await b.close(); }
