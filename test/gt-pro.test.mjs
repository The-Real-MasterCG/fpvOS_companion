// The Ascent GT Pro: which unit and which file are taken, and how the flash
// ends. Its answers are those of stock 17.5.16's own updater, run under emulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getProfile, profileForDevice, leftInUpdateMode } from '../devices/index.js';
import { parseGtImage } from '../devices/ascent-gt-pro.js';
import { evaluateSelection, flashFirmware, prepareFirmware } from '../flasher.js';
import { WebSerialLink } from '../transports/web-serial.js';
import { ASCENT_LEAVES_STOCK } from '../stages/ascent.js';
import { readBanks } from '../banks.js';
import { openSimulatedDevice } from './sim.mjs';
import { airImage } from './fixtures.mjs';

const profile = getProfile('ascent-gt-pro'), usb = profile.meta.usb[0];
const unit = { name: 'Ascent_GT_pro', firmware: 'Ascent_G_Sky_17_5_16', serial: '1_GT0001', hardware: 'FPV-Ascent-Sky-486-V1.0-1.0' };
const cleanInfo = { name: 'Ascent', hardware: 'FPV-Ascent-Sky-486-V0.0-0.0' };
const NAME = 'Ascent_G_Sky_17_5_16.img';
const bank1 = (writes = [0, 0, 0, 1, 1]) => airImage([17, 5, 16], 4, writes);
const quick = Object.freeze({ ...profile, transport: Object.freeze({ ...profile.transport,
  timeouts: Object.freeze({ ...profile.transport.timeouts, poll: 5 }) }) });

test('only files that leave boot and env alone and write rootfs and fpv are taken', () => {
  assert.deepEqual(parseGtImage(bank1(), NAME).errors, []);
  assert.deepEqual(parseGtImage(bank1([0, 0, 1, 1, 1]), NAME).errors, []);
  assert.match(parseGtImage(airImage([17, 5, 16], 4), NAME).errors.join(), /also writes boot or env/);
  for (const w of [[1, 0, 0, 1, 1], [0, 1, 0, 1, 1]]) assert.match(parseGtImage(bank1(w)).errors.join(), /boot or env/);
  for (const w of [[0, 0, 1, 0, 1], [0, 0, 1, 1, 0], [0, 0, 0, 0, 0]]) assert.match(parseGtImage(bank1(w)).errors.join(), /half fpvOS/);
  assert.match(parseGtImage(airImage()).errors.join(), /not a G_Sky air unit/);
  const swapped = bank1(); swapped[0x14] = 2; swapped[0x14 + 24] = 0;   // the kernel called boot
  assert.match(parseGtImage(swapped).errors.join(), /not the ones/);
  const damaged = bank1(); damaged[damaged.length - 1] ^= 1;
  assert.match(parseGtImage(damaged).errors.join(), /Checksum/);
});

test('the GT Pro alone: not the other GTs, not a Lite, and each its own file', async () => {
  assert.equal(profileForDevice(unit, usb), profile);
  for (const name of ['Ascent', 'Ascent_GT', 'Ascent_GT_MAX_HF', 'Ascent_GT_MAX_WF', 'Roi_GT_pro', 'Ascent_lite']) {
    assert.equal(profileForDevice({ ...unit, name }, usb), null, name);
  }
  assert.equal(profileForDevice({ ...unit, firmware: 'Ascent_H_Sky_18_21_10' }, usb), null);
  assert.equal(leftInUpdateMode({ ...unit, ...cleanInfo }, usb), profile);
  const image = await prepareFirmware(new File([bank1()], NAME)), lite = await prepareFirmware(new File([airImage()], 'Ascent_H_Sky_18_21_10.img'));
  const air = getProfile('ascent-air'), liteInfo = { name: 'Ascent_H_Sky', firmware: 'Ascent_H_Sky_18_21_10', hardware: 'FPV-Ascent-Sky-482-V1.3-1.0' };
  assert.equal(evaluateSelection({ info: unit, profile, image }).canFlash, true);
  assert.equal(evaluateSelection({ info: unit, profile, image: lite }).canFlash, false);
  assert.equal(evaluateSelection({ info: liteInfo, profile: air, image }).canFlash, false);
});

test('update mode: the same serial number, or one the unit has in one mode only', () => {
  const { updateMatches } = profile.meta.identity, now = { ...unit, ...cleanInfo, status: 0 };
  assert.equal(updateMatches(now, unit, 'clean'), true);
  assert.equal(updateMatches({ ...now, serial: '' }, unit, 'clean'), true);
  assert.equal(updateMatches(now, { ...unit, serial: '' }, 'clean'), true);
  assert.equal(updateMatches({ ...now, serial: '1_OTHER' }, unit, 'clean'), false);
  assert.equal(updateMatches({ ...now, firmware: 'Ascent_G_Sky_17_5_15' }, unit, 'clean'), false);
  assert.equal(updateMatches({ ...now, hardware: 'FPV-Edu-Sky-V0.0-0.0' }, unit, 'clean'), false);
});

async function flash(opts = {}) {
  const { session, link, info, unit: sim } = await openSimulatedDevice(profile, { ...unit, cleanInfo, dataAckLength: 0, reopenCapMs: 300, ...opts }, () => {});
  if (opts.banks) info.banks = await readBanks(session);   // as Connect does
  const image = await prepareFirmware(new File([bank1()], NAME), { profile });
  // flashFirmware takes the registry's own profile (by its meta): the quick one shares it
  return { sim, link, after: await flashFirmware(session, quick, image, { info, usbInfo: usb }) };
}
test('flash: stock not coming back is how it went well', async () => {
  const { sim, after } = await flash({ leavesUsb: true });
  assert.equal(after, undefined);
  assert.equal(sim.file.path, `/tmp/pc/${NAME}`);
  assert.deepEqual(Buffer.from(sim.file.data).length, bank1().length);
});
test('flash: stock back, or a unit gone before it was done, is not called installed', async () => {
  await assert.rejects(flash(), /restarted on stock \(Ascent_G_Sky_17_5_16\), not on fpvOS/);
  await assert.rejects(flash({ installSteps: 10, goneAt: 90 }), (e) => /went away at 90%.*10 minutes/.test(e.message) && e.updateTriggered);
});

test('the wait for stock asks for no port, and gives the prompt back', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), now = Date.now;
  let asked = 0, skew = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serial: { getPorts: async () => { skew += 6000; return []; } } } });
  Date.now = () => now() + skew;
  try {
    const onNeedPort = async () => { asked++; return new Promise(() => {}); };
    const link = new WebSerialLink({ getInfo: () => usb, close: async () => {} }, { onNeedPort });
    const runtime = {};
    await ASCENT_LEAVES_STOCK({ session: { link, reset() {}, attach() {} }, profile, runtime, step() {}, report: { log() {} } });
    assert.equal(runtime.postflashVerified, true);
    assert.equal(asked, 0);
    assert.equal(link.onNeedPort, onNeedPort);
  } finally {
    Date.now = now;
    if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator;
  }
});

// The page was given fpvOS's port at an earlier install: it opens by itself.
// Other units on fpvOS have the same USB id, and are not taken for this one.
test('from stock: fpvOS on its own port is taken, another unit there is not', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), now = Date.now;
  let skew = 0;
  const run = async (answer, ids = profile.meta.usb[1]) => {
    const back = { getInfo: () => ids, open: async () => {}, close: async () => {},
      writable: { getWriter: () => ({ releaseLock() {} }) }, readable: null };
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serial: { getPorts: async () => { skew += 12000; return [back]; } } } });
    // as the page makes it: only the kind of port the unit was connected on
    const link = new WebSerialLink({ getInfo: () => usb, close: async () => {} }, { acceptPort: (i) => i.usbVendorId === usb.usbVendorId });
    const runtime = {};
    await ASCENT_LEAVES_STOCK({ session: { link, reset() {}, attach() {}, deviceInfo: async () => { if (!answer) throw new Error('no answer'); return answer; } },
      profile, originalDevice: unit, runtime, step() {}, report: { log() {} } });
    return { runtime, link, back };
  };
  Date.now = () => now() + skew;
  try {
    const fpvos = { ...unit, serial: '1_', sdk: '2026.12.beta1', detail: 'normal mode' };
    const { runtime, link, back } = await run(fpvos);
    assert.equal(runtime.finalInfo.sdk, '2026.12.beta1');
    assert.equal(link.port, back);
    for (const other of [{ name: 'fpvOS updater', hardware: 'ASCENT_LITE', detail: 'normal mode' }, { ...fpvos, serial: '1_OTHER' }, null]) {
      const r = (await run(other)).runtime;
      assert.equal(r.finalInfo, undefined);
      assert.equal(r.postflashVerified, true);
    }
    await assert.rejects(run({ ...unit, detail: 'OK' }, usb), /restarted on stock/);
    await assert.rejects(run(null, usb), /does not answer/);
  } finally {
    Date.now = now;
    if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator;
  }
});

const onFpvos = { ...unit, serial: '1_', sdk: '2026.12.alpha11+gabcdef12', detail: 'normal mode' }, fpvosUsb = profile.meta.usb[1];
test('on fpvOS: recognised, back to stock offered, no install by one that cannot', async () => {
  assert.equal(profileForDevice(onFpvos, fpvosUsb), profile);
  assert.deepEqual(profile.meta.describe(onFpvos), { model: 'Caddx Ascent GT Pro', fpvos: true, firmware: 'fpvOS 2026.12.alpha11+gabcdef12' });
  assert.equal(profile.meta.describe({ ...unit, detail: 'OK' }).fpvos, false);
  assert.equal(profile.meta.stockReturn(onFpvos), 'bank');
  assert.equal(profile.meta.stockReturn({ ...unit, detail: 'OK' }), null);
  assert.ok(!profile.meta.deviceModes?.(onFpvos));
  const image = await prepareFirmware(new File([bank1()], NAME));
  const { canFlash, issues } = evaluateSelection({ info: onFpvos, profile, image });
  assert.equal(canFlash, false);
  assert.ok(issues.some((i) => i.action === 'stock' && /Switch it to stock/.test(i.text)));
  const keeps = { ...onFpvos, banks: { keepsStock: true, other: 'stock' } };
  assert.equal(evaluateSelection({ info: keeps, profile, image }).canFlash, true);
  assert.equal(profile.meta.stockReturn(keeps), 'bank');
  assert.equal(profile.meta.stockReturn({ ...keeps, banks: { keepsStock: true, other: 'none' } }), null);
  // the AR9311 boards share fpvOS's USB id: still themselves
  assert.equal(profileForDevice({ name: 'fpvOS updater', hardware: 'ASCENT_LITE' }, fpvosUsb), null);
});
test('device modes: bridge mode from the builds after 2026.12.beta1, on the bridge\'s USB ids too', async () => {
  const { profilesForUsb } = await import('../devices/index.js');
  const on = (sdk, detail = 'normal mode') => profile.meta.deviceModes({ ...onFpvos, sdk, detail });
  // before bridge mode came to this unit: no switch
  for (const sdk of ['2026.12.alpha11+gabcdef12', '2026.12.alpha14', '2026.12.beta1', '2026.11.beta1+g304b4c79', 'development', '']) {
    assert.equal(on(sdk), false, sdk);
  }
  // a build past the beta1 tag, and every later release
  for (const sdk of ['2026.12.beta1+g624d6f17', '2026.12.beta1+g624d6f17-dirty', '2026.12.beta1.1', '2026.12.beta2', '2026.12', '2027.01.alpha1']) {
    assert.equal(on(sdk), true, sdk);
    assert.equal(on(sdk, 'bridge mode'), true, `${sdk} in bridge mode`);
  }
  // stock answers OK, whatever else it says
  assert.equal(on('2026.12.beta2', 'OK'), false);
  assert.equal(typeof profile.transport.protocol.deviceMode, 'function');
  // in bridge mode the unit is the AR8030's boot ROM, then the running chip: still this profile's
  const inBridge = { ...onFpvos, sdk: '2026.12.beta2', detail: 'bridge mode' };
  for (const usb of [{ usbVendorId: 0x4152, usbProductId: 0x8030 }, { usbVendorId: 0x1d6b, usbProductId: 0x8030 }]) {
    assert.ok(profilesForUsb(usb).includes(profile), JSON.stringify(usb));
    assert.equal(profileForDevice(inBridge, usb), profile);
  }
  // kept across a power cycle, and the question says what this unit needs
  assert.notEqual(profile.meta.bridgeKept, false);
  assert.match(profile.meta.bridgeNote, /battery/);
  assert.match(profile.meta.bridgeNote, /100 °C/);
});
test('flash: fpvOS back on a port the page already has says so', async () => {
  const { after } = await flash({ afterInstall: onFpvos });
  assert.equal(after.detail, 'normal mode');
});

test('an update over fpvOS: from its RAM system, and back on the same port', async () => {
  const { sim, after } = await flash({ ...onFpvos, serial: '1_GT0001', banks: 'stock',
    cleanInfo: { ...onFpvos, serial: '1_', detail: 'clean RAM mode' }, afterInstall: { ...onFpvos, sdk: '2026.12.beta2', serial: '1_' } });
  assert.equal(after.sdk, '2026.12.beta2');
  assert.equal(sim.file.path, `/tmp/pc/${NAME}`);
  const { updateMatches, normalMatches } = profile.meta.identity, now = { ...onFpvos, detail: 'clean RAM mode', status: 0 };
  assert.equal(updateMatches(now, onFpvos, 'clean'), true);
  assert.equal(updateMatches({ ...now, serial: '1_OTHER' }, { ...onFpvos, serial: '1_GT0001' }, 'clean'), false);
  assert.equal(updateMatches(now, unit, 'clean'), false, 'stock does not become fpvOS by a restart');
  assert.equal(normalMatches({ ...unit, serial: '1_', detail: 'OK' }, unit), false, 'stock always says its number');
  assert.equal(leftInUpdateMode(now, fpvosUsb), profile);
});
