// The Caddx Ascent VRX Pro on fpvOS from its SD card: updated from this page
// by an fpvOS that keeps two copies on the card (devices/fpvos-vrx-pro.js),
// against a simulated unit that answers as fpvOS's updater does (sim.mjs
// SimCardUnit). Not run on the goggles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { getProfile, profileForDevice, profileForImage } from '../devices/index.js';
import { cardImageUpdates, parseVrxProBundle, parseCardManifest } from '../devices/fpvos-vrx-pro.js';
import { evaluateSelection, flashFirmware, prepareFirmware } from '../flasher.js';
import { readBanks, parseBanks } from '../banks.js';
import { crc32, deviceModeOf, LinkLostError } from '../transports/ascent.js';
import { openSimulatedDevice, SimCardUnit, cardUpdateProblem } from './sim.mjs';

const profile = getProfile('fpvos-vrx-pro'), usb = profile.meta.usb[0];
const quick = Object.freeze({ ...profile, transport: Object.freeze({ ...profile.transport,
  timeouts: Object.freeze({ ...profile.transport.timeouts, poll: 2 }) }) });
const sha = (b) => createHash('sha256').update(b).digest('hex');
// made by fpvOS's own packer (tools/fpvos-update/card_bundle.py) from made-up data
const FIXTURE = 'fpvos-ascent-vrxpro-2026.12.test1.fwu';
const real = new Uint8Array(fs.readFileSync(new URL(`./fixtures/vrx-pro/${FIXTURE}`, import.meta.url)));
const XZ = Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0, 0, 1, 0x69, 0x22, 0xde, 0x36, 1, 2, 3, 4]);   // an xz stream's start: nothing here unpacks it

// An update as card_bundle.py lays one out, each part of it open to a test.
function cardBundle({ version = '2026.12.test2', board = 1448237136, boot = Buffer.from(`a made-up boot image of ${version}`), packed = XZ,
  rootSize = 8192, names = ['manifest', 'boot.fit', 'rootfs.xz'], manifest } = {}) {
  manifest ??= ['fpvos-card-update 1', `version ${version}`, `boot-size ${boot.length}`, `boot-sha256 ${sha(boot)}`,
    `root-size ${rootSize}`, `root-sha256 ${'5'.repeat(64)}`, ''].join('\n');
  const parts = [Buffer.from(manifest), boot, packed];
  const h = Buffer.alloc(512);
  h.write('FPVOSUP1');
  [1, board, 512 + parts.reduce((n, p) => n + p.length, 0), parts.length].forEach((n, i) => h.writeUInt32LE(n, 8 + i * 4));
  h.write(version, 24);
  parts.forEach((p, i) => { const o = 96 + 104 * i; h.write(names[i], o); h.writeUInt32LE(p.length, o + 32); h.write(sha(p), o + 36); });
  h.writeUInt32LE(crc32(h), 508);
  return new Uint8Array(Buffer.concat([h, ...parts]));
}
const imageOf = (bytes, name = 'fpvos-ascent-vrxpro-test.fwu') => prepareFirmware(new File([bytes], name));

// A connected unit as the page holds it: what it answered, and its card.
async function connect(opts) {
  const sim = await openSimulatedDevice(quick, opts, undefined, SimCardUnit);
  assert.equal(profileForDevice(sim.info, usb), profile);
  return { ...sim, info: { ...sim.info, banks: await readBanks(sim.session) } };
}
async function install(sim, image, { info = sim.info } = {}) {
  const steps = [], logs = [];
  const run = flashFirmware(sim.session, quick, image, { info, usbInfo: usb,
    progress: (p) => steps.push(p), log: (m) => logs.push(m) });
  return { steps, logs, after: await run };
}

test('an update made by fpvOS\'s packer is taken: its parts, its manifest, its version', async () => {
  const r = await parseVrxProBundle(real);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.sections.map((s) => s.name), ['manifest', 'boot.fit', 'rootfs.xz']);
  assert.equal(r.versionText, '2026.12.test1');
  assert.equal(r.card.version, '2026.12.test1');
  assert.equal(r.card.rootSize, 8192);
  assert.equal(r.card.bootSha256, r.sections[1].sha256);
  assert.equal(r.sha256, sha(real));
  assert.equal(profileForImage(real), profile);
  // the simulated unit reads it as the goggles do
  assert.equal(cardUpdateProblem(real), null);
  const image = await imageOf(real, FIXTURE);
  assert.equal(image.parsed.profileId, 'fpvos-vrx-pro');
  assert.deepEqual(image.parsed.errors, []);
  assert.match(profile.meta.image.checks(image.parsed)[1][1], /SD card/);
  // the test's own bundles are laid out the same way
  assert.deepEqual((await parseVrxProBundle(cardBundle())).errors, []);
  assert.equal(cardUpdateProblem(cardBundle()), null);
});

test('what is not an update for the card is refused before anything is sent', async () => {
  const errors = async (how) => (await parseVrxProBundle(cardBundle(how))).errors.join(' ');
  assert.match(await errors({ board: 1345406788 }), /requires Caddx Ascent VRX Pro/);
  assert.match(await errors({ names: ['kernel.img', 'vrx-pro.dtb', 'rootfs.squashfs'] }), /Invalid Caddx Ascent VRX Pro component 1/);
  assert.match(await errors({ manifest: 'something else\n' }), /manifest is not one/);
  const boot = Buffer.from('a boot image');
  assert.match(await errors({ boot, manifest: ['fpvos-card-update 1', 'version v', `boot-size ${boot.length}`, `boot-sha256 ${'0'.repeat(64)}`,
    'root-size 8192', `root-sha256 ${'5'.repeat(64)}`, ''].join('\n') }), /does not match its boot image/);
  // more than the card's second copy holds, or not whole sectors
  assert.match(await errors({ rootSize: 569344 * 512 + 512 }), /does not fit the copies/);
  assert.match(await errors({ rootSize: 8191 }), /does not fit the copies/);
  assert.equal(await errors({ rootSize: 569344 * 512 }), '');
  const cut = real.slice(0, real.length - 1);
  assert.match((await parseVrxProBundle(cut)).errors.join(' '), /length is invalid/);
  const damaged = Uint8Array.from(real); damaged[damaged.length - 1] ^= 1;
  assert.match((await parseVrxProBundle(damaged)).errors.join(' '), /SHA-256 mismatch for rootfs\.xz/);
  // another board's bundle is not this one's, and this one's is no other board's
  assert.equal(profile.meta.image.detect(cardBundle({ board: 1345406788 })), false);
  assert.equal(getProfile('fpvos-p1-gnd').meta.image.detect(real), false);
  // a manifest is these six lines and nothing else
  assert.equal(parseCardManifest('fpvos-card-update 2\nversion v\n'), null);
  assert.equal(parseCardManifest(`fpvos-card-update 1\nversion v\nboot-size 1\nboot-sha256 ${'a'.repeat(64)}\nroot-size 512\nroot-sha256 ${'b'.repeat(64)}\nmore 1\n`), null);
});

test('the unit says whether its card updates over USB, and from which copies it runs', async () => {
  assert.deepEqual(parseBanks('keeps-stock 1\ncard-update 1\nroot B\nboot Y\n'), { keepsStock: true, other: null, cardUpdate: true, root: 'B', boot: 'Y' });
  // the two-bank units' answer is read as before
  assert.deepEqual(parseBanks('keeps-stock 1\nbank 1\nother stock\n'), { keepsStock: true, other: 'stock' });
  const now = await connect();
  assert.deepEqual(now.info.banks, { keepsStock: true, other: null, cardUpdate: true, root: 'A', boot: 'X' });
  // an fpvOS from before updates over USB, and a card fpvOS cannot update
  for (const opts of [{ cardUpdate: false }, { cardRefuses: 'partition 4 is where the update would go' }]) {
    assert.deepEqual((await connect(opts)).info.banks, { keepsStock: false, other: null });
  }
});

test('only a card image after 2026.12.beta2 is said to update from the page', () => {
  for (const r of ['2026.12.beta3', '2026.12.beta10', '2026.12.beta3-test', '2026.12.rc1', '2026.12', '2027.1.alpha1', '2027.01']) assert.equal(cardImageUpdates(r), true, r);
  for (const r of ['2026.12.beta2', '2026.12.beta2-audit2', '2026.12.beta1', '2026.12.alpha14', '2026.10', '2026.12.gamma9', '2026.12.beta3x', 'test-new', '', null, undefined]) assert.equal(cardImageUpdates(r), false, String(r));
});

test('an install is offered only on a unit that can update its card', async () => {
  const image = await imageOf(real, FIXTURE);
  const { installs, installIssues } = profile.meta;
  const now = await connect(), old = await connect({ cardUpdate: false });
  assert.equal(installs(now.info), true);
  assert.deepEqual(installIssues(now.info), []);
  assert.equal(evaluateSelection({ info: now.info, profile, image }).canFlash, true);
  assert.equal(installs(old.info), false);
  assert.match(installIssues(old.info)[0].text, /write the VRX Pro's microSD image to the card once more/);
  assert.equal(evaluateSelection({ info: old.info, profile, image }).canFlash, false);
  // before the unit has said: no. Found in update mode: only an fpvOS that updates gets there.
  const { banks, ...asked } = now.info;
  assert.equal(installs(asked), false);
  assert.equal(installs({ ...asked, detail: 'clean RAM mode' }), true);
  assert.equal(deviceModeOf({ ...asked, detail: 'clean RAM mode' }), 'update');
  // stock is on the goggles' own flash whatever the card holds
  assert.equal(profile.meta.stockReturn, 'card');
  // no other board's file goes on it
  const p1 = await imageOf(cardBundle({ board: 1345406788 }));
  assert.equal(evaluateSelection({ info: now.info, profile, image: p1 }).canFlash, false);
});

test('an update is carried through: checked, sent, written to the other copy, restarted into and verified', async () => {
  const sim = await connect();
  const image = await imageOf(real, FIXTURE);
  const { steps, after } = await install(sim, image);
  assert.equal(after.firmware, image.parsed.sha256);
  assert.equal(after.sdk, '2026.12.test1');
  assert.equal(after.detail, 'normal mode');
  assert.equal(sim.unit.restarts, 1);
  // it asked for the card to be checked first, without a restart, and sent the update once
  const stages = [...new Set(steps.map((s) => s.stage))];
  assert.deepEqual(stages, ['clean', 'upload', 'install', 'restart', 'done']);
  assert.equal(steps[0].text, 'Checking the SD card and stopping the picture');
  const said = steps.filter((s) => s.stage === 'install').map((s) => s.text);
  assert.deepEqual(said, ['checking the update', 'writing the boot image', 'writing the system', 'checking what the card holds',
    'copying the settings', 'switching to the new system']);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].frac >= steps[i - 1].frac, `progress went back at ${steps[i].text}`);
  // it runs from the other copies now
  assert.deepEqual(await readBanks(sim.session), { keepsStock: true, other: null, cardUpdate: true, root: 'B', boot: 'Y' });

  // the next update goes back to the first copies
  const next = await imageOf(cardBundle({ version: '2026.12.test2' }));
  const again = await install(sim, next, { info: { ...after, banks: await readBanks(sim.session) } });
  assert.equal(again.after.firmware, next.parsed.sha256);
  assert.equal(again.after.sdk, '2026.12.test2');
  assert.deepEqual(await readBanks(sim.session), { keepsStock: true, other: null, cardUpdate: true, root: 'A', boot: 'X' });
  assert.equal(sim.unit.restarts, 2);
});

test('an fpvOS from before updates over USB refuses, and is left running', async () => {
  const sim = await connect({ cardUpdate: false });
  const image = await imageOf(real, FIXTURE);
  // the page offers nothing there
  await assert.rejects(install(sim, image), /validated image and matching connected hardware profile/);
  assert.deepEqual(sim.unit.received.filter((c) => c === 3 || c === 0x73), []);
  // asked anyway (the unit had not said yet): the unit itself says no, and nothing is sent
  const { banks, ...asked } = sim.info;
  await assert.rejects(install(sim, image, { info: asked }), (e) => /no update over USB on this board/.test(e.message) && e.updateTriggered === false);
  assert.equal(sim.unit.mode, 'normal');
  assert.equal(sim.unit.restarts, 0);
  assert.equal(sim.unit.file, null);
});

test('a card fpvOS cannot update is refused with the unit\'s reason, before the picture stops', async () => {
  const sim = await connect({ cardRefuses: 'partition 4 is where the update would go' });
  const { banks, ...asked } = sim.info;
  await assert.rejects(install(sim, await imageOf(real, FIXTURE), { info: asked }), /partition 4 is where the update would go/);
  assert.equal(sim.unit.mode, 'normal');
  assert.equal(sim.unit.file, null);
});

test('a write that fails leaves the copy in use: the unit says why and restarts as it was', async () => {
  const sim = await connect({ installFails: 'the card did not take the system' });
  const before = sim.info.firmware;
  await assert.rejects(install(sim, await imageOf(real, FIXTURE)),
    (e) => /installation failed \(-1\): the card did not take the system/.test(e.message) && e.updateTriggered === true);
  assert.equal(sim.unit.pending, null);
  // its restart, by hand: the fpvOS from before
  sim.unit.reboot();
  await new Promise((r) => setTimeout(r, 120));
  const back = await openAgain(sim);
  assert.equal(back.firmware, before);
  assert.deepEqual(await readBanks(sim.session), sim.info.banks);
});

async function openAgain(sim) {
  await sim.link.open();
  sim.session.reset(); sim.session.attach(sim.link);
  return sim.session.deviceInfo();
}

test('an update the unit finds wrong writes nothing', async () => {
  const sim = await connect();
  // a system part that is no xz stream: the page cannot tell, the unit can
  const image = await imageOf(cardBundle({ packed: Buffer.from('not packed at all') }));
  assert.deepEqual(image.parsed.errors, []);
  await assert.rejects(install(sim, image), /installation failed \(-1\): the system in the update did not unpack/);
  assert.equal(sim.unit.pending, null);
});

test('a unit that restarts into the copy from before is not said to be updated', async () => {
  const sim = await connect({ staysOld: true });
  await assert.rejects(install(sim, await imageOf(real, FIXTURE)), /SHA-256 was not verified after reboot/);
  assert.equal(sim.unit.restarts, 1);
});

test('the cable pulled while the card is written: the page says the unit may still be writing', async () => {
  const sim = await connect({ goneAt: 40 });
  await assert.rejects(install(sim, await imageOf(real, FIXTURE)), (e) => e instanceof LinkLostError && e.updateTriggered === true);
});

test('found while its installer writes, or installed and not yet restarted: its own word is shown, and no card is to be written again', async () => {
  const image = await imageOf(real, FIXTURE);
  const { readsBanks, installs, installIssues } = profile.meta;
  // as the page does on connecting (app.js askBanks): the unit is asked about its card only when the profile says to
  const found = async (sim) => {
    const info = await sim.session.deviceInfo();
    return readsBanks(info) ? { ...info, banks: await readBanks(sim.session) } : info;
  };
  const writing = await connect();
  writing.unit.mode = 'clean'; writing.unit.install = { step: 3, data: real };
  const done = await connect();
  done.unit.install = { done: true }; done.unit.pending = { installed: 'c'.repeat(64), root: 'B', boot: 'Y' };
  for (const [sim, says] of [[writing, 'writing the system'], [done, 'installed: restart to run it']]) {
    const before = sim.unit.received.length, info = await found(sim);
    assert.equal(info.detail, says);
    assert.equal(deviceModeOf(info), null);
    assert.ok(info.banks === undefined && !sim.unit.received.slice(before).includes(211), 'the unit is not asked about its card');
    // (it would refuse that question in these states, which says nothing of the card)
    assert.deepEqual(await readBanks(sim.session), { keepsStock: false, other: null });
    assert.equal(installs(info), true, 'the install card is not hidden');
    const issues = installIssues(info), all = evaluateSelection({ info, profile, image }).issues.map((i) => i.text).join(' ');
    // (a warning: shown with a release from the page's list too, and it stops nothing)
    assert.deepEqual(issues, [{ level: 'warn', text: `The goggles say: ${says}.` }]);
    assert.doesNotMatch(all, /once more|microSD image/);
    assert.equal(evaluateSelection({ info, profile, image }).canFlash, true);
  }
  // and what the unit answers to an install pressed then is its own reason
  await assert.rejects(install(writing, image, { info: await found(writing) }), /Update operation active/);
  await assert.rejects(install(done, image, { info: await found(done) }), /an update is already installed: restart the goggles first/);
  // an fpvOS from before updates over USB still says a mode, and is still told to write its card
  const old = await connect({ cardUpdate: false }), was = await found(old);
  assert.equal(installs(was), false);
  assert.match(installIssues(was)[0].text, /write the VRX Pro's microSD image to the card once more/);
});

test('no second update before the restart into the first', async () => {
  const sim = await connect();
  sim.unit.pending = { installed: 'c'.repeat(64), root: 'B', boot: 'Y' };
  await assert.rejects(install(sim, await imageOf(real, FIXTURE)), /an update is already installed: restart the goggles first/);
});
