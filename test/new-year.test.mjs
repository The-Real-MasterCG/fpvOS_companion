// fpvOS versions across the new year: 2027.1.beta1 has a month of one digit
// and comes after every 2026.12, wherever the page compares versions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFpvosVersion, fpvosNewer } from '../devices/common.js';
import { releaseCarriesRoot, p1RootIssues } from '../devices/p1-root.js';
import { cardImageUpdates } from '../devices/fpvos-vrx-pro.js';
import { gtProBridge } from '../devices/ascent-gt-pro.js';
import { keepsBridgeMode } from '../devices/ascent-air.js';

const NEW = ['2027.1.beta1', '2027.1.beta1+g1234567a', '2027.1.beta1+g1234567a-dirty', '2027.1', '2027.10.beta1'];

test('a version of 2027 is read, and is newer than every one of 2026.12', () => {
  assert.deepEqual(parseFpvosVersion('2027.1.beta1'), { year: 2027, month: 1, beta: 1, alpha: null, point: 0, ahead: 0 });
  for (const old of ['2026.12', '2026.12.beta3', '2026.12.beta2', '2026.12.beta1+g1234567a', '2026.12.alpha14', '2026.11.beta1']) {
    assert.equal(fpvosNewer('2027.1.beta1', old), true, old);
    assert.equal(fpvosNewer(old, '2027.1.beta1'), false, old);
  }
  assert.equal(fpvosNewer('2027.10', '2027.9'), true);
  assert.equal(fpvosNewer('2027.2', '2027.10'), false);
});

test('a P1 on a 2027 release installs the next one without going back to stock', () => {
  for (const sdk of NEW) {
    assert.equal(releaseCarriesRoot(sdk), true, sdk);
    assert.deepEqual(p1RootIssues({ sdk }), [], sdk);
  }
  for (const sdk of ['2026.9.beta1', '2026.11.beta1', '2026.1', '']) assert.equal(releaseCarriesRoot(sdk), false, sdk);
});

test('what came with a 2026.12 release is in the 2027 ones', () => {
  for (const sdk of NEW) {
    assert.equal(cardImageUpdates(sdk), true, sdk);
    assert.equal(keepsBridgeMode({ sdk }), true, sdk);
  }
  const gt = { name: 'Ascent_GT_pro', firmware: 'Ascent_G_Sky_17_5_16', serial: '1_', hardware: 'FPV-Ascent-Sky-486-V1.0-1.0', detail: 'normal mode' };
  for (const sdk of NEW) assert.equal(gtProBridge({ ...gt, sdk }), true, sdk);
  assert.equal(gtProBridge({ ...gt, sdk: '2026.12.beta1' }), false);
});
