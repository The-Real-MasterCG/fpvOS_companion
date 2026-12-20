// A recovery loaded on a unit it is not for. Units that share a stock USB id
// and a bootloader (the SteadyDigital and the Draco) are told apart by the
// user; told wrong, the other unit's recovery runs from RAM, finds a flash
// that is not its own, takes nothing, and says whose it is. The page must read
// that, stop, and say which unit to choose: never offer the install.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wrongUnitOf, wrongUnitText, parseDeviceInfo, CMD } from '../transports/ascent.js';
import { preparationNamed, preparationsForUsb, PROFILES } from '../devices/index.js';
import { wrongUnitNext, notTheRecovery } from '../install-flow.js';
import { FPVOS_PREPARE } from '../stages/fpvos.js';

// The two lines fpvOS's updater writes (fpvos-update, backends/skyzone-steadydigital/p1.h
// SD_WRONG_UNIT; its tests pin the same text).
const ON_A_STEADYDIGITAL = "wrong unit: flash is a SteadyDigital's, not a Draco's";
const ON_A_DRACO = "wrong unit: flash is a Draco's, not a SteadyDigital's";

test('the recovery\'s reason is read from FIND_DEVICE\'s detail and from a refusal', () => {
  assert.deepEqual(wrongUnitOf({ detail: ON_A_STEADYDIGITAL }), { is: 'SteadyDigital', chosen: 'Draco' });
  assert.deepEqual(wrongUnitOf(ON_A_DRACO), { is: 'Draco', chosen: 'SteadyDigital' });
  // as it comes over USB: 300 bytes, status 0 (fpvOS never sets it), the detail in its 64 bytes
  const reply = new Uint8Array(300);
  new DataView(reply.buffer).setInt32(0, 1 << 20, true);
  const put = (at, text) => reply.set(new TextEncoder().encode(text), at);
  put(36, 'fpvOS updater'); put(168, 'fpvos-draco'); put(200, 'DRACO_VRX'); put(236, ON_A_STEADYDIGITAL);
  assert.ok(ON_A_STEADYDIGITAL.length < 60 && ON_A_DRACO.length < 60);   // the receiver's reason: 59 characters
  const info = parseDeviceInfo(reply);
  assert.equal(info.status, 0);
  assert.deepEqual(wrongUnitOf(info), { is: 'SteadyDigital', chosen: 'Draco' });
  // a name of several words, "an" before a vowel
  assert.deepEqual(wrongUnitOf("wrong unit: flash is an Ascent VRX's, not a P1 Nano VRX's"), { is: 'Ascent VRX', chosen: 'P1 Nano VRX' });
});

test('nothing else is taken for it', () => {
  for (const detail of ['clean RAM mode', 'normal mode', 'bridge mode', 'OK', '', undefined,
    'clean-mode startup failed (helper status 1)', 'clean-mode preparation failed',
    'Unrecognized Draco partition layout/selection', 'wrong unit', 'wrong unit: flash is a',
    // more after it, or before it: not the line the updater writes
    `${ON_A_DRACO} and more`, ` ${ON_A_DRACO}`, `error: ${ON_A_DRACO}`,
    // names the page would not print: markup, a line break, one far too long
    "wrong unit: flash is a <b>X</b>'s, not a Draco's", "wrong unit: flash is a Dra\nco's, not a SteadyDigital's",
    `wrong unit: flash is a ${'X'.repeat(25)}'s, not a Draco's`, "wrong unit: flash is a 's, not a Draco's"])
    assert.equal(wrongUnitOf({ detail }), null, JSON.stringify(detail));
  assert.equal(wrongUnitOf(null), null);
  assert.equal(wrongUnitOf(undefined), null);
  assert.equal(wrongUnitOf({}), null);
});

test('what the page says: the unit it is, that nothing was written, and the unit to choose', () => {
  const wrong = wrongUnitOf(ON_A_STEADYDIGITAL);
  assert.equal(wrongUnitText(wrong), 'This unit is a SteadyDigital, not a Draco. Nothing was written to it.');
  assert.equal(wrongUnitNext(wrong, 'Skyzone SteadyDigital'),
    'Unplug it and its power for five seconds and plug it back in: it starts on stock again. Then press Connect and choose Skyzone SteadyDigital.');
  // a unit this page has no stock install for: no choice is named
  assert.equal(wrongUnitNext({ is: 'Draco', chosen: 'SteadyDigital' }, null),
    'Unplug it and its power for five seconds and plug it back in: it starts on stock again. This page has no fpvOS install for a Draco yet.');
});

test('the updater\'s name for a unit finds the name Connect offers it by', () => {
  assert.equal(preparationNamed('SteadyDigital'), 'Skyzone SteadyDigital');
  assert.equal(preparationNamed('steadydigital'), 'Skyzone SteadyDigital');
  // the name is one the question of which unit is connected shows for the SteadyDigital's stock port
  const offered = preparationsForUsb({ usbVendorId: 0x1d6b, usbProductId: 0x0210 }).map((c) => c.ui.name);
  assert.ok(offered.includes(preparationNamed('SteadyDigital')), offered.join());
  // the Draco: named once this page installs it (its profile), no install before
  const hasDraco = PROFILES.some((p) => /draco/i.test(p.meta.id) && p.meta.preparation);
  if (hasDraco) assert.ok(offered.includes(preparationNamed('Draco')), `${preparationNamed('Draco')} not in ${offered.join()}`);
  else assert.equal(preparationNamed('Draco'), null);
  // whole words only, and a name taken as text, never as a pattern
  for (const label of ['Steady', 'Digital', 'kyzone', '.*', 'Steady.igital', '(', 'No such unit', ''])
    assert.equal(preparationNamed(label), null, JSON.stringify(label));
});

test('a recovery that says it at its start is still this unit\'s recovery to the flow, which stops on the reason itself', () => {
  // (app.js connectRecovery: the reason is read before this check, which would let it through)
  const sd = PROFILES.find((p) => p.meta.id === 'fpvos-steadydigital');
  assert.equal(notTheRecovery({ want: sd, got: sd, info: { name: 'fpvOS updater', detail: ON_A_DRACO }, name: 'Skyzone SteadyDigital' }), null);
  assert.ok(sd.meta.identity.matches({ name: 'fpvOS updater', hardware: 'SteadyDigital', serial: 'fpvos-steadydigital', status: 0, detail: ON_A_DRACO }));
});

const refusal = (status, detail) => {
  const reply = new Uint8Array(68);
  new DataView(reply.buffer).setInt32(0, status, true);
  reply.set(new TextEncoder().encode(detail), 4);
  return reply;
};
const prepare = async (reply) => {
  const sent = [];
  const ctx = { plan: { bootstrapSelected: false }, step() {}, options: {}, runtime: {},
    profile: PROFILES.find((p) => p.meta.id === 'fpvos-steadydigital'),
    session: { request: async (cmd, payload) => { sent.push({ cmd, name: new TextDecoder().decode(payload).replace(/\0+$/, '') }); return { payload: reply, crcOk: true }; },
      deviceInfo: async () => { sent.push({ cmd: 'info' }); return {}; } } };
  let error = null;
  await FPVOS_PREPARE(ctx).catch((e) => { error = e; });
  return { error, sent, ctx };
};

test('the install\'s first request refused for it: stopped as a wrong unit, with nothing sent after', async () => {
  const { error, sent, ctx } = await prepare(refusal(-1, ON_A_DRACO));
  assert.deepEqual(error?.wrongUnit, { is: 'Draco', chosen: 'SteadyDigital' });
  assert.equal(error.message, 'This unit is a Draco, not a SteadyDigital. Nothing was written to it.');
  assert.deepEqual(sent, [{ cmd: CMD.REBOOT, name: 'clean' }]);
  assert.equal(ctx.runtime.updateVerified, undefined);
});

test('any other refusal keeps the unit\'s own reason', async () => {
  const { error } = await prepare(refusal(-1, 'clean-mode preparation failed'));
  assert.equal(error.wrongUnit, undefined);
  assert.match(error.message, /^fpvOS refused .* \(status -1\): clean-mode preparation failed\.$/);
  // and a reply that is not a refusal is never read as one
  const ok = await prepare(refusal(0, ON_A_DRACO));
  assert.equal(ok.error?.wrongUnit, undefined);
});
