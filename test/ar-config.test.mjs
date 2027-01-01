// The AR settings page's text and requests (ar-config.js), against what
// kestrel-gnd's own test printed (fixtures/ar-page.txt) and the simulated unit
// playing an fpvOS goggle's updater and kestrel-gnd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  arSupported, parseArPage, arItems, arValues, arTakes, arLabel, formatArChanges, readArPage, writeArPage, doArAction, withoutAddress,
} from '../ar-config.js';
import { parseConfig, readHudConfig, writeHudConfig } from '../hud-config.js';
import { ArGoggle } from './ar-goggle.mjs';
import { openSimulatedDevice } from './sim.mjs';
import { getProfile } from '../devices/index.js';

const TEXT = fs.readFileSync(new URL('./fixtures/ar-page.txt', import.meta.url), 'utf8');
const HUD = 'format: 1\ncanopy_left_big: voltage\nhud_height: 0\npages: ar\n';
const goggle = (ar, extra = {}) => openSimulatedDevice(getProfile('fpvos-vrx-pro'),
  { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO', config: HUD, configDefaults: { hud_height: '0' }, ar, ...extra });
const find = (page, key) => page.groups.flatMap((g) => g.items).find((i) => i.key === key);

test('the page is there only where the goggle names it', () => {
  assert.equal(arSupported(parseConfig(HUD)), true);
  assert.equal(arSupported(parseConfig('format: 1\ncanopy_left_big: voltage\n')), false);
  assert.equal(arSupported(null), false);
});

test('groups, quads and settings as the goggle describes them', () => {
  const page = parseArPage(TEXT);
  assert.deepEqual(page.groups.map((g) => g.title), ['Games', 'Look', 'Quads', 'Ascent Lite+ DD02', 'Air unit DD01', 'Advanced']);
  assert.equal(page.groups[3].badge, 'Linked now');
  assert.deepEqual(page.groups[4].facts[1], { value: 'Lens width', label: '141 degrees' });
  for (const i of arItems(page)) {
    assert.ok(i.label !== i.key && i.help.length > 20, i.key);
    assert.ok(arTakes(i, i.def) && arTakes(i, i.value), i.key);
    assert.equal(i.value, i.def, i.key);
  }
  const area = find(page, 'ar_area_m');
  assert.deepEqual(area.range, { min: 60, max: 300, step: 10 });
  assert.equal(arLabel(area, '120'), '120 m');
  assert.equal(arLabel(find(page, 'ar_glow_alpha'), '50'), '50%');
  assert.equal(arLabel(find(page, 'ar_room_m'), '0'), 'Not set');
  assert.match(arLabel(find(page, 'quad.00AABBCCDD02.gps'), 'm8'), /starting point/);
  assert.equal(find(page, 'ar_record').restart, true);
  assert.equal(area.restart, false);
});

test("a quad's own values: as learned or set, the fine ones folded away, and what is said once for all quads", () => {
  const page = parseArPage(TEXT);
  const keys = ['lens', 'gps', 'tilt', 'rate', 'learn', 'yaw', 'roll', 'acc', 'fc'];
  for (const [g, id] of [[page.groups[3], '00AABBCCDD02'], [page.groups[4], '00AABBCCDD01']]) {
    assert.deepEqual(g.items.map((i) => i.key), keys.map((k) => `quad.${id}.${k}`));
    assert.deepEqual(g.items.map((i) => i.fold), [...Array(5).fill(''), ...Array(4).fill('Fine tuning')]);
    const of = (k) => find(page, `quad.${id}.${k}`);
    assert.equal(arLabel(of('tilt'), 'auto'), 'As learned (25 degrees)');
    assert.equal(arLabel(of('yaw'), '-4'), '-4 degrees');
    assert.equal(arLabel(of('fc'), of('fc').def), '10 ms');
    for (const [k, yes, no] of [['tilt', ['0', '70', 'auto'], ['-1', '71']], ['yaw', ['-10', '0', '10'], ['-11', '11', '-', '--1']],
      ['rate', ['0', '5', '25'], ['1', '7']], ['acc', ['512', '4096'], ['2000']], ['fc', ['0', '60'], ['12', 'auto']]]) {
      for (const v of yes) assert.ok(arTakes(of(k), v), `${k} ${v}`);
      for (const v of no) assert.ok(!arTakes(of(k), v), `${k} ${v}`);
    }
  }
  const draft = { ...arValues(page), 'quad.00AABBCCDD01.yaw': '-4', 'quad.00AABBCCDD01.acc': '1024' };
  assert.equal(formatArChanges(page, draft), 'format: 1\nquad.00AABBCCDD01.yaw: -4\nquad.00AABBCCDD01.acc: 1024\n');
});

test('what this page does not know, or cannot draw, is left out', () => {
  const page = parseArPage(['group.a: A', 'item.x: a dial', 'x: 1', 'default.x: 1', 'item.y: a number', 'y: 1', 'default.y: 1', 'range.y: 9,1,1',
    'item.z: b switch', 'z: on', 'default.z: on', 'item.w: a switch', 'w: on', 'default.w: off', 'label.w: Say: this', 'nonsense'].join('\n'));
  assert.deepEqual(arItems(page).map((i) => [i.key, i.label]), [['w', 'Say: this']]);
});

test('only what changed is sent, a default as "default", nothing out of its range', () => {
  const page = parseArPage(TEXT.replace(/^ar_area_m: 120$/m, 'ar_area_m: 200'));
  const draft = arValues(page);
  assert.equal(formatArChanges(page, draft), '');
  Object.assign(draft, { ar_area_m: '120', ar_room_m: '8', 'quad.00AABBCCDD01.gps': '95', ar_vision: 'off' });
  assert.equal(formatArChanges(page, draft), 'format: 1\nar_area_m: default\nar_room_m: 8\nquad.00AABBCCDD01.gps: 95\nar_vision: off\n');
  for (const [key, value] of [['ar_area_m', '310'], ['ar_area_m', '125'], ['ar_area_m', '-60'], ['ar_gyro', '3'], ['ar_vision', '1'],
    ['quad.00AABBCCDD01.gps', '205'], ['quad.00AABBCCDD01.lens', '60'], ['ar_room_m', '8\nar_x: 1']]) {
    assert.throws(() => formatArChanges(page, { ...arValues(parseArPage(TEXT)), [key]: value }), /does not take/, `${key} ${value}`);
  }
});

test('read in parts, changed, read back, and the HUD layout is there again', async () => {
  const ar = new ArGoggle(TEXT);
  const { session } = await goggle(ar);
  assert.ok(arSupported(await readHudConfig(session)));
  let page = await readArPage(session);
  assert.deepEqual(page, parseArPage(TEXT));
  assert.ok(ar.parts.length > 1);   // (more of them as settings are added)
  assert.deepEqual(ar.shows, [...ar.parts.map((_, i) => `show: ar ${i + 1}`), 'show: hud']);
  const logged = [];
  page = await writeArPage(session, page, { ...arValues(page), ar_ceiling_m: '100', 'quad.00AABBCCDD02.lens': '131' }, { log: (t) => logged.push(t) });
  assert.deepEqual(ar.sets, ['format: 1\nar_ceiling_m: 100\nquad.00AABBCCDD02.lens: 131\n']);
  assert.equal(arValues(page).ar_ceiling_m, '100');
  assert.equal(arValues(page)['quad.00AABBCCDD02.lens'], '131');
  assert.equal(arValues(page)['quad.00AABBCCDD01.lens'], 'auto');
  assert.ok(!/00AABB/.test(logged.join()) && /quad\.lens: 131/.test(logged.join()), 'no address in the log');
  page = await doArAction(session, find(page, 'quad.00AABBCCDD01.learn'));
  assert.equal(ar.sets.at(-1), 'format: 1\nquad.00AABBCCDD01.learn: go\n');
  assert.equal(find(page, 'quad.00AABBCCDD01.learn'), undefined);
  assert.equal((await readHudConfig(session)).values.canopy_left_big, 'voltage');
});

test('a page left in the reply does not pass for the HUD layout, nor a refusal for a save', async () => {
  const ar = new ArGoggle(TEXT, { refuse: 'quad.00AABBCCDD01.gps does not take 95' });
  const { session } = await goggle(ar);
  ar.set('show: ar 1');
  const hud = await readHudConfig(session);
  assert.equal(hud.values.canopy_left_big, 'voltage');
  assert.equal((await writeHudConfig(session, hud.values, { ...hud.values, hud_height: '6' })).values.hud_height, '6');
  const page = await readArPage(session);
  await assert.rejects(writeArPage(session, page, { ...arValues(page), ar_area_m: '200' }), /does not take 95/);
  assert.equal(withoutAddress('quad.00AABBCCDD01.gps does not take 95'), 'quad.gps does not take 95');
});

test('a goggle whose reply is not the part asked for: said, and its usual reply put back', async () => {
  const ar = new ArGoggle(TEXT);
  const set = ar.set.bind(ar);
  ar.set = (r) => { const said = set(r); if (/ar 2/.test(r)) ar.shown = null; return said; };
  const { session } = await goggle(ar);
  await assert.rejects(readArPage(session), /did not send its AR settings whole/);
  assert.equal(ar.shows.at(-1), 'show: hud');
});

test('a goggle without AR is never asked for the page, and works as before', async () => {
  const { session, unit } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'),
    { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO', config: 'format: 1\ncanopy_left_big: voltage\n', configDefaults: { canopy_left_big: 'voltage' } });
  const hud = await readHudConfig(session);
  assert.equal(arSupported(hud), false);
  await writeHudConfig(session, hud.values, { ...hud.values, canopy_left_big: 'speed' });
  assert.equal(unit.configSet, 'format: 1\ncanopy_left_big: speed\n');
});
