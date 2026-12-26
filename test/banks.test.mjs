// Whether an install over fpvOS keeps the stock on the other bank (banks.js):
// the Lite, the Lite+ and the GT Pro.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBanks, parseBanks } from '../banks.js';
import { getProfile } from '../devices/index.js';
import { evaluateSelection, prepareFirmware } from '../flasher.js';
import { openSimulatedDevice } from './sim.mjs';
import { airImage } from './fixtures.mjs';

const air = getProfile('ascent-air');
const lite = { name: 'Ascent_lite', firmware: 'Ascent_H_Sky_18_21_10', serial: '1_L1', hardware: 'FPV-Ascent-Sky-482-V1.3-1.1',
  detail: 'normal mode', sdk: '2026.12.beta1' };

test('the unit says it, and one that does not know the command does not keep stock', async () => {
  const ask = async (banks) => readBanks((await openSimulatedDevice(air, { ...lite, banks }, () => {})).session);
  assert.deepEqual(await ask('stock'), { keepsStock: true, other: 'stock' });
  assert.deepEqual(await ask('fpvos'), { keepsStock: true, other: 'fpvos' });
  assert.deepEqual(await ask(undefined), { keepsStock: false, other: null });
  assert.deepEqual(parseBanks('something else'), { keepsStock: false, other: null });
});

test('the Lite: an install over fpvOS only where stock stays, or is gone', async () => {
  const image = await prepareFirmware(new File([airImage()], 'Ascent_H_Sky_18_21_10.img'));
  const select = (banks, more = {}) => evaluateSelection({ info: { ...lite, ...more, banks }, profile: air, image });
  const old = { keepsStock: false, other: null };
  assert.equal(select({ keepsStock: true, other: 'stock' }).canFlash, true);
  assert.equal(select(old).canFlash, false);
  assert.ok(select(old).issues.some((i) => i.action === 'stock' && /Switch it to stock/.test(i.text)));
  assert.equal(select({ ...old, stockGone: true }).canFlash, true);
  // before 2026.11 the unit cannot switch: told, not stopped
  const beta = select(old, { sdk: '2026.10.beta5' });
  assert.equal(beta.canFlash, true);
  assert.ok(beta.issues.some((i) => i.level === 'warn' && /writes over it/.test(i.text)));
  assert.equal(select(undefined, { detail: 'OK', sdk: '' }).canFlash, true, 'stock');
});

test('the Lite: the way back to stock follows what the other bank holds', () => {
  const { stockReturn } = air.meta;
  assert.equal(stockReturn({ ...lite, banks: { keepsStock: true, other: 'stock' } }), 'bank');
  assert.equal(stockReturn({ ...lite, banks: { keepsStock: true, other: 'fpvos' } }), 'flash');
  assert.equal(stockReturn({ ...lite, banks: { keepsStock: false, other: null } }), 'bank-if-kept');
});
