// The P1 AIO recipe (recipes/p1-aio.js) against the Flasher Companion's Rust,
// which it replaces: the same install bundles byte for byte, the same boot
// records, the same commands; and its run over a faked app.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import {
  ASSET_NAMES, loadAssets, fromOd, readOf, tailFor, headFor, unitOf, updaterForm, tooOldFor, bundleTar, imagesOf,
  command, READ_COMMAND, DIAG_COMMAND, stopReason, parseP1AioBundle,
} from '../recipes/p1-aio.js';
import { crc32 } from '../checksum.js';
import { P1_AIO_RECIPE, SECRET } from '../recipes/p1-aio-recipe.js';

const runStep = (step, options) => P1_AIO_RECIPE.run(step, options);
import { makeFwu } from './fixtures/p1-aio/make-fwu.mjs';

const root = new URL('../', import.meta.url);
const fixture = (n) => new Uint8Array(fs.readFileSync(new URL(`test/fixtures/p1-aio/${n}`, root)));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const assets = await loadAssets(async (name) => new Response(fs.readFileSync(new URL(`assets/p1-aio-installer/${name}`, root))));
const reference = Object.fromEntries(fs.readFileSync(new URL('test/fixtures/p1-aio/companion-reference.txt', root), 'utf8')
  .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
    const [k, ...rest] = l.split(' ');
    return k === 'cmd' ? [`cmd ${rest[0]}`, rest.slice(1).join(' ')] : [k, rest.join(' ')];
  }));
const fwu = makeFwu();
const parsed = await parseP1AioBundle(fwu);
const images = imagesOf(fwu, parsed.sections);
const unit2 = fixture('stock-2.1.2-gpt-primary-unit2.bin');

test('the synthetic .fwu is a valid AIO bundle', () => assert.deepEqual(parsed.errors, []));

test('the build\'s own bundle (the reference unit) is the Companion\'s, byte for byte', async () => {
  assert.equal(sha(await bundleTar({ images, assets })), reference.reference);
});

test('each kind of unit gets the Companion\'s bundle, byte for byte', async () => {
  const of = (read) => bundleTar({ images, assets, unit: unitOf(read, assets) });
  assert.equal(sha(await of({ stockBank: 0, record0: unit2, tail: new Uint8Array(0x5000) })), reference.unit2);
  assert.equal(sha(await of({ stockBank: 0, record0: assets.record0u, tail: new Uint8Array(0x5000) })), reference.updater);
  assert.equal(sha(await of({ stockBank: 1, record0: new Uint8Array(34 * 512), tail: assets.tail1 })), reference.bank1);
});

test('boot records: mkgptbank.py\'s for each stock layout', () => {
  assert.deepEqual(tailFor(unit2, assets), fixture('gpt-tail-unit2.bin'));
  assert.deepEqual(tailFor(assets.record0, assets), assets.tail);
  assert.deepEqual(tailFor(assets.record0u, assets), assets.tailu);
  assert.deepEqual(headFor(assets.tail1, assets), assets.head1);
  assert.deepEqual(headFor(assets.tail1f, assets), assets.head1f);
  assert.equal(updaterForm(assets.record0u, assets), true);
  assert.equal(updaterForm(unit2, assets), false);
});

test('a record that is not stock\'s, or whose CRC fails, is refused', () => {
  const other = Uint8Array.from(unit2); other[0x600] ^= 1;   // an entry's name
  assert.throws(() => tailFor(other, assets), /not stock 2\.1\.2's layout: it differs at byte 0x600/);
  const crc = Uint8Array.from(unit2); crc[512 + 16] ^= 1;
  assert.throws(() => tailFor(crc, assets), /header's CRC/);
  const tail = Uint8Array.from(assets.tail1); tail[0x10] ^= 1;
  assert.throws(() => headFor(tail, assets), /differ at byte 0x10/);
});

// A tester's unit (2026-12-22): stock on bank 1 by a record 1 in the factory's
// form. What it answered, from its log.
const unit4 = fs.readFileSync(new URL('test/fixtures/p1-aio/unit4-read.txt', root), 'utf8');

test('stock on bank 1 by a factory-form record: read from the unit\'s log, fpvOS goes on bank 0', () => {
  const read = readOf(unit4);
  assert.equal(read.stockBank, 1);
  assert.deepEqual(read.tail, assets.tail1f);
  assert.ok(read.record0.every((b) => b === 0xff));
  const unit = unitOf(read, assets);
  assert.deepEqual([unit.fpvosBank, unit.recordName, unit.stockName], [0, 'gpt-head.bin', 'gpt1.sha256']);
  assert.deepEqual(unit.record, assets.head1f);
  // the factory's record 0, but for the generation, env1 and uboot1 left active, GUIDs and CRCs
  const guids = (i) => (i >= 528 && i < 532) || (i >= 568 && i < 584) || (i >= 600 && i < 604)
    || (i >= 1024 && i < 1024 + 13 * 128 && i % 128 >= 16 && i % 128 < 32);
  const differs = [...assets.record0.keys()].filter((i) => !guids(i) && unit.record[i] !== assets.record0[i]);
  assert.deepEqual(differs, [532, ...[3, 4, 5, 6].map((e) => 1024 + e * 128 + 53)]);
});

test('a factory-form bank-1 record with anything else changed is refused', () => {
  const crcs = (t) => {
    const v = new DataView(t.buffer);
    v.setUint32(0x4e00 + 88, crc32(t.subarray(0xe00, 0x4e00)), true);
    v.setUint32(0x4e00 + 16, 0, true);
    v.setUint32(0x4e00 + 16, crc32(t.subarray(0x4e00, 0x4e00 + 92)), true);
    return t;
  };
  const other = Uint8Array.from(assets.tail1f);
  other[0x4e00 + 56] ^= 1; other[0xe00 + 16] ^= 1;   // another unit's GUIDs
  assert.throws(() => headFor(other, assets), /header's CRC/);
  assert.equal(headFor(crcs(other), assets)[1024 + 16], other[0xe00 + 16]);
  for (const [at, value] of [[0xe00 + 120, 1], [0xe00 + 124, 0x55], [0xe00 + 5 * 128 + 53, 0x80], [0xe00 + 8 * 128 + 32, 0x81], [0x4e00 + 20, 2], [0x4e00 + 92, 0xff], [0x100, 0]]) {
    const t = Uint8Array.from(assets.tail1f);
    t[at] = value;
    assert.throws(() => headFor(crcs(t), assets), new RegExp(`and at 0x${at.toString(16)} from the factory's form`));
  }
});

test('od\'s output, folded lines and all, is read back', () => {
  assert.deepEqual(fromOd(fs.readFileSync(new URL('test/fixtures/p1-aio/unit2-od.txt', root), 'utf8')), unit2);
  assert.throws(() => fromOd('000000 00 01\n000004 02\n'), /skips to offset 0x4/);
  assert.throws(() => fromOd('000000 00 01\n'), /ends early/);
});

test('the commands are the Companion\'s', () => {
  for (const s of ['check', 'bank1', 'select', 'install']) assert.equal(command(s), reference[`cmd ${s}`]);
  assert.equal(READ_COMMAND, reference.read);
  assert.equal(DIAG_COMMAND, reference.diag);
  assert.throws(() => command('rm'), /No such P1 AIO step/);
});

test('the installer\'s STOP line is the reason given', () => {
  assert.equal(stopReason('fpvOS: checking\nfpvOS: STOP: /proc/mtd is not stock 2.1.2\'s\nfpvOS: Nothing was written.\n'),
    'The installer stopped: /proc/mtd is not stock 2.1.2\'s. Nothing was written.');
});

// ---- the run, over a faked app ---------------------------------------------
const od = (b) => {
  let s = '';
  for (let o = 0; o < b.length; o += 16) s += `${o.toString(16).padStart(6, '0')} ${Array.from(b.subarray(o, o + 16), (x) => x.toString(16).padStart(2, '0')).join(' ')}\n`;
  return `${s}${b.length.toString(16).padStart(6, '0')}\n`;
};
const answer = (record0, bank = 0) => `== cmdline\nconsole=ttyS0 root=/dev/mtdblock${16 + bank} rootfstype=squashfs\n== gpt0\n${od(record0)}== tail\n${od(new Uint8Array(0x5000).fill(0xff))}== end\n`;

function fakeApp({ os = 'macos', secrets = [SECRET], modules = { driver: 1, net: 1, ssh: 1 }, unit = unit2, refuse = 0, installer = null, read = null } = {}) {
  const calls = [];
  let refusals = refuse;
  const app = {
    os, secrets, modules,
    needs: (w) => Object.entries(w).filter(([m, v]) => !((modules[m] ?? 0) >= v)).map(([m, v]) => `${m} ${v}`),
    driver: { prepare: async (vid, pid) => { calls.push(['driver', vid, pid]); return { present: true, installed: true }; } },
    ssh: {
      async exec(x) {
        calls.push(['ssh', x]);
        if (refusals > 0) { refusals--; throw 'no answer from 192.168.3.99:22'; }   // as Tauri rejects: a string
        x.onEvent({ link: 'RNDIS 1d6b:0101' });
        x.onEvent({ hostKey: 'ab:cd' });
        if (x.command === READ_COMMAND) return { exitStatus: 0, text: read ?? answer(unit) };
        if (x.command === DIAG_COMMAND) { x.onEvent({ line: 'mtd4 gpt' }); return { exitStatus: 0, text: 'mtd4 gpt' }; }
        x.onEvent({ sent: x.input.length });
        const lines = installer ?? ['fpvOS: checking the unit', 'fpvOS: writing kernel.img', 'fpvOS: bank 1 written and verified.', 'fpvOS: selecting it', 'fpvOS: selected. Power-cycle the AIO.', 'fpvOS: restarting the AIO'];
        lines.forEach((line) => x.onEvent({ line }));
        return { exitStatus: 0, text: lines.join('\n') };
      },
    },
  };
  return { app, calls };
}

test('install: reads the unit, sends this unit\'s bundle with the built-in password, and reports the steps', async () => {
  const { app, calls } = fakeApp({ os: 'windows' });
  const seen = [];
  assert.match(await runStep('install', { app, fwu, assets, onUpdate: (u) => seen.push(u), wait: async () => {} }), /fpvOS is installed/);
  assert.deepEqual(calls[0], ['driver', 0x1d6b, 0x0101]);
  const [read, run] = calls.slice(1).map((c) => c[1]);
  assert.equal(read.command, READ_COMMAND);
  assert.equal(read.secret, SECRET);
  assert.equal(read.password, undefined);
  assert.deepEqual(read.link.remote, [192, 168, 3, 99]);
  assert.equal(run.command, command('install'));
  assert.equal(sha(run.input), reference.unit2);
  const steps = seen.filter((u) => u.step).map((u) => u.step);
  assert.deepEqual(steps, ['driver', 'connect', 'send', 'check', 'write', 'switch']);
  assert.ok(seen.some((u) => u.progress?.total === run.input.length));
});

test('install: that bank-1 unit is sent the bundle with its own record 0', async () => {
  const { app, calls } = fakeApp({ read: unit4 });
  assert.match(await runStep('install', { app, fwu, assets, wait: async () => {} }), /fpvOS is installed/);
  const { input } = calls.at(-1)[1];
  assert.equal(sha(input), sha(await bundleTar({ images, assets, unit: unitOf(readOf(unit4), assets) })));
  assert.ok(Buffer.from(input).includes(Buffer.from(assets.head1f)));
});

test('that unit is not given a release whose updater would not know it', async () => {
  const unit = unitOf(readOf(unit4), assets);
  for (const v of ['2026.12.alpha11', '2026.12.alpha1', '2026.12.alpha11-hdz100hz', '2026.11.beta1', '2026.10']) assert.match(tooOldFor(unit, v, assets), /2026\.12\.beta1 or newer/, v);
  for (const v of ['2026.12.beta1', '2026.12.beta1-2', '2026.12', '2027.01.alpha1', '2026.12.alpha11+g1234567', '2026.11.beta1+g1234567', 'development', '2026.12.test']) assert.equal(tooOldFor(unit, v, assets), null, v);
  for (const read of [{ stockBank: 1, record0: new Uint8Array(34 * 512), tail: assets.tail1 }, { stockBank: 0, record0: unit2, tail: new Uint8Array(0x5000) }]) {
    assert.equal(tooOldFor(unitOf(read, assets), '2026.12.alpha11', assets), null);
  }
  for (const step of ['check', 'install']) {
    const { app, calls } = fakeApp({ read: unit4 });
    await assert.rejects(runStep(step, { app, fwu: makeFwu('2026.12.alpha11'), assets, wait: async () => {} }), /Nothing was written: this AIO's boot record/);
    assert.deepEqual(calls.map((c) => c[1].command), [READ_COMMAND]);
  }
});

test('a unit not yet answering is tried at both addresses until it does; a typed password goes as is', async () => {
  const { app, calls } = fakeApp({ refuse: 3, secrets: [] });
  await runStep('check', { app, fwu, assets, password: 'pw', wait: async () => {},
    onUpdate: () => {} }).catch(() => {});
  const remotes = calls.map((c) => c[1].link.remote[3]);
  assert.deepEqual(remotes.slice(0, 4), [99, 100, 99, 100]);
  assert.equal(calls[3][1].password, 'pw');
});

test('a unit that is not stock 2.1.2 is refused, read for the log, and nothing is sent', async () => {
  const other = Uint8Array.from(unit2); other[0x600] ^= 1;
  const { app, calls } = fakeApp({ unit: other });
  const seen = [];
  await assert.rejects(runStep('install', { app, fwu, assets, onUpdate: (u) => seen.push(u) }), /not stock 2\.1\.2's.*Nothing was written/);
  assert.deepEqual(calls.map((c) => c[1].command), [READ_COMMAND, DIAG_COMMAND]);
  assert.ok(seen.some((u) => u.status === 'diag mtd4 gpt'));
});

test('an installer that stops, or ends without saying it is done, fails the step', async () => {
  const stop = fakeApp({ installer: ['fpvOS: STOP: the spare bank is busy', 'fpvOS: Nothing was written.'] });
  stop.app.ssh.exec = ((exec) => async (x) => { const r = await exec(x); return x.input ? { ...r, exitStatus: 1 } : r; })(stop.app.ssh.exec);
  await assert.rejects(runStep('bank1', { app: stop.app, fwu, assets }), /stopped: the spare bank is busy\. Nothing was written\./);
  const quiet = fakeApp({ installer: ['fpvOS: checking the unit'] });
  await assert.rejects(runStep('check', { app: quiet.app, fwu, assets }), /without saying it was done/);
});

test('an older app, or no password, stops before anything is sent', async () => {
  const old = fakeApp({ modules: { usb: 1 } });
  await assert.rejects(runStep('check', { app: old.app, fwu, assets }), /newer fpvOS Companion app \(it lacks driver 1, net 1, ssh 1\)/);
  const none = fakeApp({ secrets: [] });
  await assert.rejects(runStep('check', { app: none.app, fwu, assets }), /root password/);
  assert.equal(old.calls.length + none.calls.length, 0);
});

test('every installer file the recipe loads is on the site', () => {
  for (const n of Object.values(ASSET_NAMES)) assert.ok(fs.existsSync(new URL(`assets/p1-aio-installer/${n}`, root)), n);
});
