// The HUD layout editor's text and requests (hud-config.js), against the
// simulated unit playing an fpvOS goggle's updater and kestrel-gnd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SIDES, SPOTS, FIELDS, DEFAULTS, PLACE, spotKey, kindOf, defaultOf, parseConfig, formatChanges, choicesFor,
  readHudConfig, writeHudConfig, placeSupported, scaleSupported, placeRange, placeLabel,
} from '../hud-config.js';
import { openSimulatedDevice } from './sim.mjs';
import { getProfile } from '../devices/index.js';

// kestrel-gnd's current, with its default layout (ui/remote_config.cpp snapshot()).
const CURRENT = ['format: 1',
  ...SIDES.flatMap((side) => SPOTS.map((s) => `${spotKey(side, s.id)}: ${DEFAULTS[side][s.id]}`)),
  'fields.figure: voltage,current,speed,distance,snr,altitude,link_quality,rssi,battery_percent,satellites,flight_timer',
  'fields.track: cell,sag,rc,video,battery',
  'fields.row: flight,receiver,air_unit,video_link', ''].join('\n');
const DEFAULT_VALUES = Object.fromEntries(SIDES.flatMap((side) => SPOTS.map((s) => [spotKey(side, s.id), DEFAULTS[side][s.id]])));

test('every default is a field of its spot\'s kind', () => {
  for (const side of SIDES) for (const s of SPOTS) {
    const id = DEFAULTS[side][s.id];
    assert.ok(id === 'none' || FIELDS[id]?.kind === s.kind, `${side} ${s.id}`);
    assert.equal(kindOf(spotKey(side, s.id)), s.kind);
    assert.equal(defaultOf(spotKey(side, s.id)), id);
  }
});

test('the goggle\'s settings read, unknown lines left out, a newer format refused', () => {
  const c = parseConfig(`${CURRENT}hud_theme: 2\nfields.gauge: x\n`);
  assert.deepEqual(c.values, DEFAULT_VALUES);
  assert.deepEqual(c.fields.track, ['cell', 'sag', 'rc', 'video', 'battery']);
  assert.throws(() => parseConfig('format: 2\n'), /newer format/);
  assert.throws(() => parseConfig('OK'), /Not a settings reply/);
});

test('only the changed spots are sent, a spot back at its default as "default"', () => {
  const current = { ...DEFAULT_VALUES, canopy_left_small2: 'altitude' };
  const draft = { ...current, canopy_right_big: 'none', canopy_left_small2: 'none', canopy_left_row1: 'flight' };
  assert.equal(formatChanges(current, draft), 'format: 1\ncanopy_left_small2: default\ncanopy_right_big: none\n');
  assert.equal(formatChanges(current, current), '');
  assert.throws(() => formatChanges(current, { canopy_left_big: 'speed\ncanopy_x: y' }), /Not a field/);
});

test('a spot\'s choices: the goggle\'s fields of its kind, then Hidden', () => {
  const c = choicesFor('row', { row: ['flight', 'warp'] });
  assert.deepEqual(c.map((x) => x.id), ['flight', 'warp', 'none']);
  assert.equal(c[1].name, 'warp');
  assert.ok(choicesFor('figure', {}).some((x) => x.id === 'voltage'));
});

test('read, change and read back through the updater', async () => {
  const { session, unit } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'),
    { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO', config: CURRENT, configDefaults: DEFAULT_VALUES });
  const read = await readHudConfig(session);
  assert.deepEqual(read.values, DEFAULT_VALUES);
  const after = await writeHudConfig(session, read.values, { ...read.values, canopy_right_big: 'altitude', canopy_left_bar2: 'none' });
  assert.equal(unit.configSet, 'format: 1\ncanopy_left_bar2: none\ncanopy_right_big: altitude\n');
  assert.equal(after.values.canopy_right_big, 'altitude');
  assert.equal(after.values.canopy_left_bar2, 'none');
  unit.opts.configRefuse = () => 'canopy_left_big does not take cell';
  await assert.rejects(writeHudConfig(session, after.values, { ...after.values, canopy_left_big: 'cell' }), /does not take cell/);
  await session.link?.close?.();
});

test('an older fpvOS that does not know GET_CONFIG says so', async () => {
  const { session } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'), { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO' });
  await assert.rejects(readHudConfig(session), /does not know GET_CONFIG/);
});

// A kestrel-gnd that can move the HUD (ui/remote_config.cpp: hud_height,
// hud_inset and their ranges, after the spots).
const PLACED = CURRENT.replace('fields.figure', 'hud_height: 0\nhud_inset: 0\nrange.hud_height: -20,20,2\nrange.hud_inset: 0,20,2\nfields.figure');
const PLACED_DEFAULTS = { ...DEFAULT_VALUES, hud_height: '0', hud_inset: '0' };

test('where the HUD sits: read with its ranges, or not offered by an older goggle', () => {
  const c = parseConfig(PLACED);
  assert.ok(placeSupported(c));
  assert.equal(c.values.hud_height, '0');
  assert.equal(c.values.hud_inset, '0');
  assert.deepEqual([c.ranges.hud_height.min, c.ranges.hud_height.max, c.ranges.hud_height.step], [-20, 20, 2]);
  assert.equal(placeRange(c, 'hud_inset').max, 20);
  const old = parseConfig(CURRENT);
  assert.ok(!placeSupported(old));
  assert.equal(placeRange(old, 'hud_height').min, PLACE.hud_height.min, 'this page\'s range without the goggle\'s');
  assert.deepEqual(parseConfig(PLACED.replace('range.hud_inset: 0,20,2', 'range.hud_inset: x')).ranges.hud_inset, undefined);
  assert.equal(placeLabel('hud_height', '6'), 'Up 6%');
  assert.equal(placeLabel('hud_height', '-10'), 'Down 10%');
  assert.equal(placeLabel('hud_height', '0'), 'Centre (0%)');
  assert.equal(placeLabel('hud_inset', '0'), 'Off');
  assert.equal(placeLabel('hud_inset', '8'), '8%');
});

test('the HUD\'s place sent as numbers, back to 0 as "default", never to a goggle that did not list it', () => {
  const current = parseConfig(PLACED).values;
  assert.equal(formatChanges(current, { ...current, hud_height: '6', hud_inset: '10' }), 'format: 1\nhud_height: 6\nhud_inset: 10\n');
  assert.equal(formatChanges({ ...current, hud_height: '-4' }, { ...current, hud_height: '0' }), 'format: 1\nhud_height: default\n');
  assert.throws(() => formatChanges(current, { ...current, hud_inset: '4\nhud_theme: 2' }), /Not a number/);
  const old = parseConfig(CURRENT).values;
  assert.equal(formatChanges(old, { ...old, hud_height: '6' }), '', 'an older goggle is not sent what it does not know');
});

// A kestrel-gnd that can size it too (ui/remote_config.cpp: ui_scale, in percent).
const SIZED = PLACED.replace('fields.figure', 'ui_scale: 100\nrange.ui_scale: 50,200,10\nfields.figure');

test('UI Scaling: read in percent with its range, sent as a number, back to 100 as "default"', () => {
  const c = parseConfig(SIZED);
  assert.ok(scaleSupported(c) && placeSupported(c));
  assert.equal(c.values.ui_scale, '100');
  assert.deepEqual([c.ranges.ui_scale.min, c.ranges.ui_scale.max, c.ranges.ui_scale.step], [50, 200, 10]);
  assert.ok(!scaleSupported(parseConfig(PLACED)), 'a goggle that moves the HUD but cannot size it');
  assert.equal(placeLabel('ui_scale', '100'), '1.0x');
  assert.equal(placeLabel('ui_scale', '150'), '1.5x');
  assert.equal(placeLabel('ui_scale', '50'), '0.5x');
  assert.equal(formatChanges(c.values, { ...c.values, ui_scale: '150' }), 'format: 1\nui_scale: 150\n');
  assert.equal(formatChanges({ ...c.values, ui_scale: '70' }, { ...c.values, ui_scale: '100' }), 'format: 1\nui_scale: default\n');
  const placed = parseConfig(PLACED).values;
  assert.equal(formatChanges(placed, { ...placed, ui_scale: '150' }), '', 'never sent to a goggle that did not list it');
});

test('the HUD\'s place through the updater, and back', async () => {
  const { session, unit } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'),
    { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO', config: PLACED, configDefaults: PLACED_DEFAULTS });
  const read = await readHudConfig(session);
  const after = await writeHudConfig(session, read.values, { ...read.values, hud_height: '8', hud_inset: '4', canopy_right_big: 'altitude' });
  assert.equal(unit.configSet, 'format: 1\ncanopy_right_big: altitude\nhud_height: 8\nhud_inset: 4\n');
  assert.equal(after.values.hud_height, '8');
  assert.equal(after.values.hud_inset, '4');
  const back = await writeHudConfig(session, after.values, { ...after.values, hud_height: '0', hud_inset: '0' });
  assert.equal(unit.configSet, 'format: 1\nhud_height: default\nhud_inset: default\n');
  assert.equal(back.values.hud_height, '0');
  await session.link?.close?.();
});
