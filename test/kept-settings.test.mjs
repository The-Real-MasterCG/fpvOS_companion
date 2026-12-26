// The GT Pro's settings, kept by the page over an install that erases them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKept, keepSettings, giveBackSettings } from '../kept-settings.js';
import { getProfile } from '../devices/index.js';
import { openSimulatedDevice } from './sim.mjs';

const A = '0123456789abcdef', B = 'fedcba9876543210';
const said = (unit, fresh, files = []) => ['gtpro-settings 1', `unit ${unit}`, `fresh ${fresh}`, 'autostart on', ...files, 'end', ''].join('\n');
const pairing = 'file factory/user_cfg.json eyJhIjoxfQo=';
const full = said(A, 'no', [pairing]), empty = said(A, 'yes');
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const open = (opts) => openSimulatedDevice(getProfile('ascent-gt-pro'), opts, () => {});

test('only a whole text of a unit with an ID counts', () => {
  assert.deepEqual(parseKept(full), { unit: A, fresh: false, paired: true });
  assert.deepEqual(parseKept(empty), { unit: A, fresh: true, paired: false });
  for (const bad of ['', null, full.replace('end\n', ''), full.slice(0, -1), full.replace(A, 'x'), full.replace('settings 1', 'settings 2')]) assert.equal(parseKept(bad), null);
});

test('kept before stock, given back once after the install, then let go', async () => {
  const store = memory();
  const before = await open({ kept: full });
  assert.equal((await keepSettings(before.session, store)).paired, true);
  assert.equal(store.m.size, 1);
  assert.equal(await giveBackSettings(before.session, store), false);     // it still has them
  await keepSettings(before.session, store);
  const { session, link, unit } = await open({ kept: empty });
  assert.equal(await giveBackSettings(session, store), true);
  assert.match(unit.opts.kept, /file factory\/user_cfg\.json eyJhIjoxfQo=/);
  await link.closed;
  session.reset(); await link.reopen(); session.attach(link);
  assert.equal(await giveBackSettings(session, store), false);
  assert.equal(store.m.size, 0);
});

test('another unit gets nothing, and its copy stays its own', async () => {
  const store = memory();
  await keepSettings((await open({ kept: full })).session, store);
  const other = await open({ kept: said(B, 'yes') });
  assert.equal(await giveBackSettings(other.session, store), false);
  assert.equal(store.m.size, 1);
});

test('a unit flashed twice without its settings in between does not lose the copy', async () => {
  const store = memory();
  await keepSettings((await open({ kept: full })).session, store);
  const blank = await open({ kept: empty });
  assert.equal((await keepSettings(blank.session, store)).paired, true);
  assert.equal([...store.m.values()][0], full);
});

test('what goes wrong is said, and the copy stays', async () => {
  const store = memory();
  await assert.rejects(async () => keepSettings((await open({})).session, store), /does not know KEEP_SAVE/);
  await assert.rejects(async () => keepSettings((await open({ kept: full.slice(0, 60) })).session, store), /did not arrive whole/);
  await assert.rejects(async () => keepSettings((await open({ kept: full })).session, { getItem: () => null, setItem() {} }), /did not keep them/);
  await keepSettings((await open({ kept: full })).session, store);
  await assert.rejects(async () => giveBackSettings((await open({ kept: empty, keptRefuse: "these are another unit's settings" })).session, store), /another unit's settings/);
  assert.equal(store.m.size, 1);
});
