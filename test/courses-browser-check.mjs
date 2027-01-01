// The Map Editor in a real browser: placed with the mouse, a finger and the keyboard, saved,
// opened, and looked at on a computer and a phone. No map server is asked: made-up pictures answer
// for them, at a made-up place. CHROME=<browser> node test/courses-browser-check.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './browser-harness.mjs';
import { parseCourse } from '../courses/course.js';
import { CoursesGoggle } from './courses-goggle.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'courses-check-'));
fs.mkdirSync(out, { recursive: true });
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkmPmyHgAEnQJNH8b7DQAAAABJRU5ErkJggg==';
const TWO = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNQSFCY0BAAAAYnAgEvBKQHAAAAAElFTkSuQmCC';   // two colours: a picture of something
const asked = [];
let refuse = false;   // Esri says no to the key
let deepest = 99;   // the map server has nothing deeper
let b;
b = await openBrowser({ root, out, onEvent: (e) => {
  if (e.method !== 'Fetch.requestPaused') return;
  const { requestId, request } = e.params;
  asked.push(request.url);
  const esri = /arcgis\.com/.test(request.url);
  const gone = esri ? refuse : Number(/openstreetmap\.org\/(\d+)\//.exec(request.url)?.[1]) > deepest;
  b.cdp('Fetch.fulfillRequest', { requestId, responseCode: gone ? 404 : 200, responseHeaders: [{ name: 'content-type', value: 'image/png' }, { name: 'access-control-allow-origin', value: '*' }], body: gone ? '' : esri ? TWO : PNG }).catch(() => {});
} });
const { cdp, evaluate: js, until, screenshot, origin } = b;
const ok = (what) => console.log(`ok  ${what}`);
try {
  await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
  await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: out }, false);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  // the goggles, over USB: a simulated VRX Pro with two courses; ?ring: and a course of the name of one of them begun in this browser
  const kept = (name, best, n) => `# name ${name}\n# recorded 1796441912\n${best ? `# best ${best}\n` : ''}# class quad\n# takeoff 10.00000000 20.00000000\n${Array.from({ length: n }, (_, i) => `10.000${i}0000 20.00000000 10.0 0.0 6.0\n`).join('')}`;
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `${fs.readFileSync(path.join(root, 'test/fake-serial.js'), 'utf8')}
    ;window.__CoursesGoggle = ${CoursesGoggle}; window.__courseFiles = ${JSON.stringify({ 'course-1': kept('Meadow loop', '41.200', 7), 'course-2': kept('Ring', '65.500', 5) })};
    if (/&ring/.test(location.search)) localStorage.setItem('fpvos-course-draft', ${JSON.stringify(JSON.stringify({ text: kept('Ring', '', 3), preset: 'quad', auto: [] }))});` });
  // opened from its card at home, with the goggles connected
  let visits = 0;
  const visit = async (query = '?device=vrxpro&courses') => {
    await cdp('Page.navigate', { url: `${origin}/${query}&visit=${++visits}#home` });
    await until(`new RegExp('visit=${visits}$').test(location.search) && document.readyState === 'complete' && !!globalThis.fpvosCourses && !document.querySelector('#header-connect').hidden`, 10000, 'the page');
    await js("document.querySelector('#header-connect').click()");
    await until("document.querySelector('#go-courses').checkVisibility()", 10000, 'its card');
    await js("document.querySelector('#go-courses').click()");
    await until("!document.querySelector('#courses').hidden && fpvosCourses.gog.has !== null && !fpvosCourses.gog.work", 10000, 'the view');
  };
  await cdp('Page.navigate', { url: `${origin}/?device=vrxpro&courses#courses` });
  await until("!!globalThis.fpvosCourses && document.body.dataset.view === 'home'", 10000, 'home');
  assert.deepEqual(await js("[document.querySelector('#courses').hidden, document.querySelector('#go-courses').checkVisibility()]"), [true, false]);
  await cdp('Page.navigate', { url: `${origin}/?device=vrxpro#home` });
  await until("document.readyState === 'complete' && !!globalThis.fpvosCourses && location.search === '?device=vrxpro' && !document.querySelector('#header-connect').hidden", 10000, 'the page');
  await js("document.querySelector('#header-connect').click()");
  await until("document.querySelector('#go-configure').checkVisibility() && fpvosGoggles.why === ''", 10000, 'connected');
  await new Promise((x) => setTimeout(x, 800));
  assert.equal(await js("document.querySelector('#go-courses').checkVisibility()"), false);
  await js("location.hash = '#courses'");
  await until("document.body.dataset.view === 'home'", 5000, 'home again');
  ok('no goggles, or goggles whose fpvOS takes neither courses nor maps: no card, and its address goes home');
  await visit();
  const maps = () => asked.filter((u) => /tile|wmts|arcgis|mapterhorn/i.test(u));
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(maps(), []);
  ok('no map server asked before a map is chosen');

  const c = () => js('JSON.parse(JSON.stringify(fpvosCourses.state.history.course))');
  await js("document.querySelector('[data-source=\"\"]').click(); fpvosCourses.map.go({ lat: 10, lon: 20 }, 18); document.querySelector('#cb-canvas').scrollIntoView({ block: 'center' })");
  const box = async () => js("(() => { const r = document.querySelector('#cb-canvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()");
  let r = await box();
  const at = (u, v) => ({ x: Math.round(r.x + r.w * u), y: Math.round(r.y + r.h * v) });
  const mouse = (type, p) => cdp('Input.dispatchMouseEvent', { type, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...p });
  const tap = async (u, v) => { await mouse('mousePressed', at(u, v)); await mouse('mouseReleased', at(u, v)); };
  const drag = async (from, to) => { await mouse('mousePressed', from); for (let i = 1; i <= 5; i++) await mouse('mouseMoved', { x: from.x + (to.x - from.x) * i / 5, y: from.y + (to.y - from.y) * i / 5 }); await mouse('mouseReleased', to); };
  const key = (k, more = {}) => cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, ...more }).then(() => cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, ...more }));

  await tap(0.5, 0.8);                                   // the take-off, then gates one after another
  // (the take-off alone is kept over a reload, to the last digit of where it was tapped: the next tap is gate 1, not the take-off again)
  const lone = (await c()).takeoff;
  assert.ok(String(lone.lat).split('.')[1].length > 12, 'a tapped place has more digits than a typed one may have');
  await visit();
  assert.deepEqual([(await c()).takeoff, await js('fpvosCourses.state.mode'), await js("document.querySelector('#cb-say').textContent")], [lone, 'add', 'Your course from last time, kept in this browser.']);
  await js("document.querySelector('[data-source=\"\"]').click(); fpvosCourses.map.go({ lat: 10, lon: 20 }, 18); document.querySelector('#cb-canvas').scrollIntoView({ block: 'center' })");
  r = await box();
  ok('a take-off set alone is kept over a reload, and the page comes back ready for gate 1');
  for (const [u, v] of [[0.25, 0.6], [0.3, 0.25], [0.65, 0.25], [0.7, 0.6]]) await tap(u, v);
  let now = await c();
  assert.ok(now.takeoff); assert.equal(now.gates.length, 4);
  assert.deepEqual(maps(), []);
  ok('take-off and gates by the mouse, on the grid, with no server asked');

  const px = (i) => js(`(() => { const m = fpvosCourses.map, q = m.pixel(fpvosCourses.state.history.course.gates[${i}]), r = m.canvas.getBoundingClientRect(); return { x: q.x + r.x, y: q.y + r.y }; })()`);
  const before = now.gates[1], from = await px(1);
  await drag(from, { x: from.x + 60, y: from.y });
  now = await c();
  assert.ok(now.gates[1].lon > before.lon && Math.abs(now.gates[1].lat - before.lat) < 1e-7);
  await js("document.querySelector('#cb-undo').click()");
  assert.equal((await c()).gates[1].lon, before.lon);
  ok('a gate dragged, and undone in one step');

  await js("document.querySelector('[data-mode=move]').click()");
  const p2 = await px(2); await mouse('mousePressed', p2); await mouse('mouseReleased', p2);
  await js("document.querySelector('#cb-canvas').focus()");
  for (const k of ['ArrowRight', 'PageUp', ']']) await key(k);
  const moved = (await c()).gates[2], was = now.gates[2];
  assert.ok(Math.abs((moved.lon - was.lon) * 111195 * Math.cos(10 * Math.PI / 180) - 1) < 0.01);
  assert.equal(moved.height, 11); assert.equal(moved.heading, was.heading + 5); assert.equal(moved.auto, false);
  ok('the keyboard moves it 1 m, lifts it 1 m, turns it 5 degrees');

  await js("(() => { const n = document.querySelector('#cb-name'); n.value = 'Check course'; n.dispatchEvent(new Event('input')); const s = document.querySelector('#cb-size'); s.focus(); s.value = '8'; s.dispatchEvent(new Event('input')); s.blur(); document.querySelector('#cb-export').click(); })()");
  await until("document.querySelector('#cb-save-id').textContent.includes('Course code')", 5000, 'the course code');
  await js("document.querySelector('#cb-save-course').click()");
  const file = path.join(out, 'check-course.txt');
  for (let i = 0; i < 50 && !fs.existsSync(file); i++) await new Promise((x) => setTimeout(x, 100));
  const saved = parseCourse(fs.readFileSync(file, 'utf8')).course;
  assert.deepEqual([saved.name, saved.gates.length, saved.gates[2].size, saved.gates[2].height], ['Check course', 4, 8, 11]);
  ok('saved as a course file');

  await visit();
  await until("globalThis.fpvosCourses?.state.history.course.gates.length === 4", 10000, 'the draft');
  assert.equal(await js("document.querySelector('#cb-ask').hidden"), false);
  ok('kept in the browser over a reload; the map asks again');

  // a shape, and a file that is nothing
  await js(`(() => { const d = new DataTransfer(); d.items.add(new File([${JSON.stringify('# name Ring\n# shape\n0.0003 0 10 0 6\n0 0.0003 10 90 6\n-0.0003 0 10 180 6\n')}], 'ring.txt')); document.querySelector('#courses').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true })); })()`);
  await until("!document.querySelector('#cb-whole').hidden", 5000, 'the shape to be placed');
  const first = (await c()).gates[0];
  await js("(() => { const t = document.querySelector('#cb-turn'); t.value = 90; t.dispatchEvent(new Event('input')); })()");
  const turned = (await c()).gates[0];
  assert.equal(turned.heading, 90); assert.ok(turned.lon > first.lon);
  await js("document.querySelector('#cb-whole-done').click()");
  await js("(() => { const d = new DataTransfer(); d.items.add(new File(['<b>no</b>'], 'x.txt')); document.querySelector('#courses').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true })); })()");
  await until("/no gates/.test(document.querySelector('#cb-say').textContent)", 5000, 'refused');
  assert.equal((await c()).gates.length, 3);
  ok('a shape is put on the field and turned; a wrong file is refused and changes nothing');

  await js("document.querySelector('[data-source=map]').click(); fpvosCourses.map.go({ lat: 10, lon: 20 }, 17)");
  await until("fpvosCourses.map.tiles.size > 0 && fpvosCourses.map.waiting === 0", 10000, 'tiles');
  assert.ok(maps().length && maps().every((u) => u.startsWith('https://tile.openstreetmap.org/')));
  assert.match(await js("document.querySelector('#cb-credit').textContent"), /OpenStreetMap contributors/);
  ok('a map once chosen, from that server alone, with its credit');

  // both layouts: nothing wider than the screen, the map usable
  for (const [name, width, height, mobile] of [['computer', 1360, 1000, false], ['phone', 390, 844, true]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    await js("document.querySelector('#cb-list button').click(); document.querySelector('#cb-fit').click()");
    await new Promise((x) => setTimeout(x, 400));
    const wide = await js("[document.documentElement.scrollWidth, innerWidth, ...[...document.querySelectorAll('#courses *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.right > innerWidth + 1; }).map((e) => e.id || e.className)]");
    assert.deepEqual([wide[0] <= wide[1], wide.slice(2)], [true, []], `${name}: ${wide}`);
    await screenshot(`courses-${name}`);
  }
  // a finger: tap adds, two fingers zoom, and the page behind stays
  await js("document.querySelector('[data-mode=add]').click(); document.querySelector('#cb-canvas').scrollIntoView({ block: 'center' })");
  r = await box();
  const touch = (type, ...points) => cdp('Input.dispatchTouchEvent', { type, touchPoints: points });
  const count = (await c()).gates.length;
  await touch('touchStart', at(0.5, 0.35)); await touch('touchEnd');
  assert.equal((await c()).gates.length, count + 1);
  await js('fpvosCourses.map.go(fpvosCourses.map.centre, 17)');
  const zoom = await js('fpvosCourses.map.zoom');
  await touch('touchStart', at(0.4, 0.5), at(0.6, 0.5)); await touch('touchMove', at(0.3, 0.5), at(0.7, 0.5)); await touch('touchMove', at(0.2, 0.5), at(0.8, 0.5)); await touch('touchEnd');
  assert.ok(await js('fpvosCourses.map.zoom') > zoom + 1);
  assert.equal((await c()).gates.length, count + 1);
  ok('phone: a tap adds a gate, two fingers zoom');

  // gates at their heights, taken hold of there
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  const flat = `# name Side\n# class quad\n# takeoff 10.00000000 20.00000000\n${[[3, 0, 10], [6, 4, 20], [9, 0, 30], [6, -4, 10]].map(([y, x, h]) => `${(10 + y / 10000).toFixed(8)} ${(20 + x / 10000).toFixed(8)} ${h}.0 0.0 6.0`).join('\n')}\n`;
  await js(`(() => { const t = new DataTransfer(); t.items.add(new File([${JSON.stringify(flat)}], 'side.txt')); const f = document.querySelector('#cb-file'); f.files = t.files; f.dispatchEvent(new Event('change')); })()`);
  await until("fpvosCourses.state.history.course.name === 'Side'", 5000, 'the course');
  await js("(() => { const p = document.querySelector('.cb-credit select'); p.value = 'map'; p.dispatchEvent(new Event('change')); document.querySelector('#cb-canvas').scrollIntoView({ block: 'center' }); })()");
  const still = () => until('!fpvosCourses.map.run && fpvosCourses.map.waiting === 0', 10000, 'the 3D view at rest');
  await still();
  r = await box();
  const dot = (expr) => js(`(() => { const m = fpvosCourses.map, g = fpvosCourses.state.history.course.gates, q = ${expr}, r = m.canvas.getBoundingClientRect(); return { x: q.x + r.x, y: q.y + r.y }; })()`);
  const all3 = await Promise.all([0, 1, 2, 3].map(px));
  assert.ok(all3.every((p) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h), 'the whole course is in view');
  assert.ok(await js("fpvosCourses.map.ground.works && !document.querySelector('#cb-ground3d').hidden"), 'WebGL');
  // there and back: a place's pixel is that place, on the ground and at a height, from any side
  assert.ok(await js("(() => { const m = fpvosCourses.map, was = [m.bearing, m.pitch]; let worst = 0; for (const b of [0, 77, 200, 311]) for (const p of [10, 45, 70]) { m.turnTo(b, p); for (const g of fpvosCourses.state.history.course.gates) for (const h of [0, g.height]) { const q = m.placeAt(m.pixel({ ...g, height: h }), h); worst = Math.max(worst, Math.abs(q.lat - g.lat), Math.abs(q.lon - g.lon)); } } m.turnTo(...was); return worst; })()") < 1e-7);
  const seen3 = await c(), from3 = await px(1);
  await drag(from3, { x: from3.x + 50, y: from3.y });
  let g3 = (await c()).gates[1];
  assert.ok(g3.lon > seen3.gates[1].lon && Math.abs(g3.lat - seen3.gates[1].lat) < 1e-5 && g3.height === 20, 'moved over the ground, at its height');
  assert.ok(Math.abs((await px(1)).x - from3.x - 50) < 1.5);
  await drag(await dot('(() => { const p = m.pixel({ ...g[1], height: g[1].height + 3 }); return { x: p.x, y: p.y - 46 }; })()'), await dot('(() => { const p = m.pixel({ ...g[1], height: g[1].height + 3 }); return { x: p.x, y: p.y - 96 }; })()'));
  const up3 = (await c()).gates[1];
  assert.ok(up3.height > 24 && up3.lat === g3.lat && up3.lon === g3.lon, `raised: ${up3.height}`);
  const seat = () => js('({ b: fpvosCourses.map.bearing, p: fpvosCourses.map.pitch, ...fpvosCourses.map.centre })');
  const s0 = await seat();
  await key('Escape');
  await drag(at(0.06, 0.9), { x: at(0.06, 0.9).x + 120, y: at(0.06, 0.9).y + 40 });
  const s1 = await seat();
  assert.ok(Math.abs(s1.b - s0.b - 42) < 0.01 && s1.p < s0.p && s1.lat === s0.lat, 'a drag looks around');
  await js("document.querySelector('[data-mode=add]').click()");
  const spot = at(0.5, 0.8), n3 = (await c()).gates.length;
  await mouse('mousePressed', spot); await mouse('mouseReleased', spot);
  const added = await c();
  assert.equal(added.gates.length, n3 + 1);
  const newest = added.gates.at(-1);
  const foot = await js(`(() => { const m = fpvosCourses.map, q = m.pixel({ ...${JSON.stringify(newest)}, height: 0 }), r = m.canvas.getBoundingClientRect(); return { x: q.x + r.x, y: q.y + r.y }; })()`);
  assert.ok(Math.hypot(foot.x - spot.x, foot.y - spot.y) < 1, `a gate over the spot tapped: ${JSON.stringify([foot, spot])}`);
  assert.deepEqual([...new Set(maps().map((u) => new URL(u).host))], ['tile.openstreetmap.org']);
  ok('3D: the course over the map; gates moved, raised and added there; a drag looks around');
  await screenshot('courses-3d');
  // from far off: straight down, and a drag moves
  await js('fpvosCourses.map.go({ lat: 30, lon: 10 }, 4)');
  await screenshot('courses-far');
  const w0 = await seat(); await drag(at(0.5, 0.6), at(0.6, 0.6)); const w1 = await seat();
  assert.ok(w1.b === w0.b && w1.p === w0.p && w1.lon < w0.lon - 3 && await js('fpvosCourses.map.lean === 0'), 'a drag moves the world');
  ok('from far off a drag moves the map');
  // a gap in the deep pictures: the coarser ones are asked for and shown, and the server is not blamed
  const drawn = () => js('(() => { const m = fpvosCourses.map; return [...m.tiles.values()].filter((t) => t.done && !t.bad && t.tex).length; })()');
  const blamed = () => js("/does not answer/.test(document.querySelector('#cb-credit').textContent)");
  deepest = 14;
  await js('fpvosCourses.map.go({ lat: 12, lon: 22 }, 18)'); await new Promise((x) => setTimeout(x, 200)); await still();
  assert.ok(maps().some((u) => /org\/14\//.test(u)) && await drawn() > 0, 'the coarser ones');
  await new Promise((x) => setTimeout(x, 3200));
  assert.equal(await blamed(), false);
  deepest = -1;
  await js('fpvosCourses.map.go({ lat: -30, lon: 100 }, 18)');
  await until("/does not answer/.test(document.querySelector('#cb-credit').textContent)", 8000, 'no server: said');
  deepest = 99;
  await js('fpvosCourses.map.go({ lat: 40, lon: -50 }, 18)');
  await until("!/does not answer/.test(document.querySelector('#cb-credit').textContent)", 8000, 'back: no longer said');
  ok('gaps in the pictures are filled from coarser ones; a dead server is said');
  // over a border: a country's service has blank pictures there, so it is the map instead, and that is said
  await js("(() => { const p = document.querySelector('.cb-credit select'); p.value = 'photo'; p.dispatchEvent(new Event('change')); fpvosCourses.map.go({ lat: 25, lon: -100 }, 18); })()");
  await until("fpvosCourses.map.source.id === 'osm' && /No free satellite pictures/.test(document.querySelector('#cb-credit').textContent)", 8000, 'the map instead');
  await still();
  assert.ok(await drawn() > 0);
  await js("(() => { const p = document.querySelector('.cb-credit select'); p.value = 'map'; p.dispatchEvent(new Event('change')); })()");
  ok('where a country has no pictures, the map is shown and that is said');
  // with an Esri key its pictures come first, named before anything is asked; a refused key leaves the rest
  const mark = asked.length, esriKey = 'made-up-key_for.the~tests-0000';
  await js(`(async () => { const { useEsri } = await import('./courses/sources.js'); useEsri('${esriKey}'); fpvosCourses.map.go({ lat: 15, lon: 25 }, 17); const p = document.querySelector('.cb-credit select'); p.value = 'photo'; p.dispatchEvent(new Event('change')); })()`);
  await until("fpvosCourses.map.source.id === 'esri' && /Powered by Esri/.test(document.querySelector('#cb-credit').textContent)", 5000, 'Esri');
  await until("[...fpvosCourses.map.tiles].some(([k, t]) => k.startsWith('esri/') && t.tex)", 8000, 'its pictures drawn');
  assert.ok(asked.slice(mark).some((u) => /arcgis\.com.*token=made-up-key/.test(u)));
  ok('with a key, Esri\'s pictures, with their credit');
  refuse = true;
  await js('fpvosCourses.map.go({ lat: 16, lon: 26 }, 17)');
  await until("fpvosCourses.map.source.id === 'osm' && /No free satellite pictures/.test(document.querySelector('#cb-credit').textContent)", 8000, 'the map, the key refused');
  await js("(async () => { (await import('./courses/sources.js')).useEsri(''); const p = document.querySelector('.cb-credit select'); p.value = 'map'; p.dispatchEvent(new Event('change')); })()");
  ok('a key that Esri refuses: the map');
  // to where the device is, at a field's size; a poor fix from further off; a refusal said
  await cdp('Browser.grantPermissions', { origin, permissions: ['geolocation'] }, false);
  const asWas = JSON.stringify(await c()), locate = async (accuracy) => {
    await cdp('Emulation.setGeolocationOverride', { latitude: 12.345678, longitude: 23.456789, accuracy });
    await js("fpvosCourses.map.here = null; document.querySelector('#cb-locate').click()");
    await until('fpvosCourses.map.here && !document.querySelector("#cb-locate").disabled', 5000, 'the location'); await still();
    const m = await js('(() => { const m = fpvosCourses.map; return { ...m.centre, across: m.mpp * Math.min(m.width, m.height), tall: m.pitch }; })()');
    assert.ok(Math.abs(m.lat - 12.345678) < 1e-6 && Math.abs(m.lon - 23.456789) < 1e-6 && m.tall > 30, JSON.stringify(m));
    return m.across;
  };
  assert.ok(Math.abs(await locate(12) - 300) < 1);
  assert.match(await js("document.querySelector('#cb-say').textContent"), /12 m/);
  await screenshot('courses-here');
  assert.ok(Math.abs(await locate(900) - 2160) < 5, 'all of the circle');
  assert.equal(JSON.stringify(await c()), asWas, 'the course is as it was');
  assert.ok(!(await js('JSON.stringify(localStorage)')).includes('12.345678'), 'the location is not kept');
  await js("navigator.geolocation.getCurrentPosition = (_, no) => no({ code: 1 }); document.querySelector('#cb-locate').click()");
  assert.match(await js("document.querySelector('#cb-say').textContent"), /may not see your location/);
  ok('to where the device is, in 3D, at the size of a field');
  await js("document.querySelector('#cb-fit').click()"); await still();
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  await js("document.querySelector('.cb-map').scrollIntoView({ block: 'center' }); document.querySelector('#cb-fit').click()");
  await new Promise((x) => setTimeout(x, 400));
  r = await box();
  const f0 = await seat(), finger = (type, ...p) => cdp('Input.dispatchTouchEvent', { type, touchPoints: p.map(([x, y], id) => ({ x: r.x + x, y: r.y + y, id })) });
  await finger('touchStart', [100, 300], [220, 300]); for (let i = 1; i <= 6; i++) await finger('touchMove', [100, 300 - i * 8], [220, 300 + i * 8]); await finger('touchEnd');
  const f1 = await seat();
  assert.ok(Math.abs(((f0.b - f1.b + 540) % 360) - 180 - 38.7) < 3, `two fingers turn it: ${f0.b} ${f1.b}`);
  await new Promise((x) => setTimeout(x, 300));
  await js("document.querySelector('.cb-map').scrollIntoView()");
  assert.ok(await js("(() => { const a = document.querySelector('#cb-north').getBoundingClientRect(), b = document.querySelector('.cb-credit').getBoundingClientRect(); return a.bottom <= b.top && document.documentElement.scrollWidth <= innerWidth; })()"), 'the buttons clear of the credit');
  await screenshot('courses-3d-phone');
  await js("document.querySelector('#cb-north').click()"); await still();
  assert.equal((await seat()).b, 0);
  ok('3D on a phone: two fingers turn it, the compass turns it back');

  // the goggles, over USB: a simulated VRX Pro with two courses, one of the name of what is being built
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
  const said = () => js("document.querySelector('#cb-gog-note').textContent");
  const rows = () => js("[...document.querySelectorAll('#cb-gog-list li')].map((l) => l.firstElementChild.innerText.replace(/\\s+/g, ' ').trim())");
  const press = (what) => js(`[...document.querySelectorAll('#cb-goggles button, #cb-gog-dialog button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === ${JSON.stringify(what)}).click()`);
  const save = () => js("document.querySelector('#cb-save').click()");
  await visit('?device=vrxpro&courses&ring');
  await until("document.querySelectorAll('#cb-gog-list li').length === 2", 10000, 'the list');
  assert.deepEqual(await rows(), ['Meadow loop 7 gates · best 41.20 s', 'Ring 5 gates · best 1:05.50']);
  assert.ok(!(await js('window.__fake.courses.asked')).some((x) => x.includes('/')), 'a course was read unasked');
  await js("document.querySelector('[data-source=\"\"]').click()");
  await save();
  await until("document.querySelector('#cb-gog-dialog').open", 5000, 'the question');
  assert.match(await js("document.querySelector('#cb-gog-dialog').innerText"), /Replace Ring\?[^]*saved already[^]*best lap, 1:05\.50, is cleared/i);
  assert.equal(await js("document.querySelector('#cb-gog-answers .solid').textContent"), 'Keep both');
  await screenshot('courses-save');
  await press('Cancel');
  await new Promise((x) => setTimeout(x, 200));
  assert.equal(await js('Object.keys(window.__fake.courses.files).length'), 2);
  await save();
  await until("document.querySelector('#cb-gog-dialog').open", 5000, 'the question again');
  await press('Keep both');
  await until("document.querySelector('#cb-say').textContent === 'Ring saved.'", 5000, 'saved');
  assert.equal((await rows()).length, 3);
  assert.equal(parseCourse(await js("window.__fake.courses.files['course-3']")).course.gates.length, 3);
  await js("(() => { const n = document.querySelector('#cb-name'); n.value = ''; n.dispatchEvent(new Event('input')); n.value = 'Ring'; n.dispatchEvent(new Event('input')); })()");
  await save();
  await until("document.querySelector('#cb-say').textContent === 'Ring saved.' && !fpvosCourses.gog.work", 5000, 'saved again');
  assert.equal((await rows()).length, 3);
  ok('saved: asked first where one has its name; Cancel saves nothing, Keep both adds it; saved again, it is that one, unasked');

  await press('Open Meadow loop');
  await until("fpvosCourses.state.history.course.gates.length === 7", 5000, 'opened');
  assert.equal(await js("document.querySelector('#cb-name').value"), 'Meadow loop');
  await js("(() => { const n = document.querySelector('#cb-name'); n.value = 'Long loop'; n.dispatchEvent(new Event('input')); })()");
  await save();
  await until("document.querySelector('#cb-gog-dialog').open", 5000, 'the question');
  assert.match(await js("document.querySelector('#cb-gog-dialog').innerText"), /Replace Meadow loop\?[^]*41\.20 s, stays/i);
  await press('Replace');
  await until("document.querySelector('#cb-say').textContent === 'Long loop saved.'", 5000, 'replaced');
  assert.equal((await rows())[0], 'Long loop 7 gates · best 41.20 s');
  ok('opened, renamed, saved: its best lap stays');

  await press('Delete Ring');
  await until("document.querySelector('#cb-gog-dialog').open", 5000, 'asked to delete');
  await press('Delete');
  await until("document.querySelectorAll('#cb-gog-list li').length === 2", 5000, 'deleted');
  await js('window.__fake.courses.armed = true');
  await press('Delete Long loop');
  await until("document.querySelector('#cb-gog-dialog').open", 5000, 'asked to delete');
  await press('Delete');
  await until("/armed/.test(document.querySelector('#cb-gog-note').textContent)", 5000, 'refused while armed');
  assert.equal((await rows()).length, 2);
  assert.match(await said(), /not while the aircraft is armed/);
  ok('deleted once asked; refused while armed, and said');
  const log = await js("document.querySelector('#log')?.textContent ?? ''");
  assert.ok(!/10\.000[0-9]0000|20\.00000000/.test(log), 'a place in the log');
  ok('no place of a course in the page\'s log');
  await save();
  await until("/^Not saved\\. .*armed/.test(document.querySelector('#cb-say').textContent)", 5000, 'not saved while armed');
  await js("window.__fake.courses.armed = false; document.querySelector('#cb-gog-read').click()");
  await until("!fpvosCourses.gog.work && !fpvosCourses.gog.error", 5000, 'read again');
  for (const [name, width, height] of [['computer', 1360, 1000], ['phone', 390, 844]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: name === 'phone' });
    await new Promise((x) => setTimeout(x, 400));
    assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), name);
    await screenshot(`courses-goggles-${name}`);
  }
  // a course file dropped on the Map Editor is the Map Editor's alone: the page does not take it as a file to install
  assert.equal(await js("document.querySelector('#file-name').textContent"), '');
  await js(`(() => { const d = new DataTransfer(); d.items.add(new File([${JSON.stringify('# name Dropped\n10 20 10 0 6\n10.0003 20 10 90 6\n')}], 'dropped-course.txt')); document.querySelector('#courses').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); })()`);
  await until("fpvosCourses.state.history.course.gates.length === 2 && /^Opened Dropped/.test(document.querySelector('#cb-say').textContent)", 5000, 'the dropped course opened');
  await new Promise((x) => setTimeout(x, 500));
  assert.deepEqual(await js("[document.querySelector('#file-name').textContent, /dropped-course/.test(document.querySelector('#log')?.textContent ?? '')]"), ['', false]);
  ok('a course file dropped on the Map Editor opens there, and is no file to install');
  assert.deepEqual(b.problems, []);
  console.log(`Pictures in ${out}`);
} finally { await b.close(); }
