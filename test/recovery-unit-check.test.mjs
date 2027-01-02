// The browser's recovery on a unit it is not for. The P1 Air, the P1 ground
// units and the Draco A2 Pro Air share a stock USB id and a bootloader, and
// their flash is laid out alike: the recovery's init reads whose stock is in
// it, and its updater refuses with the line the page reads (wrongUnitOf).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { wrongUnitOf } from '../transports/ascent.js';
import { preparationNamed, preparationsForUsb } from '../devices/index.js';
import { P1_STOCK_USB } from '../transports/p1-hid.js';

const UNITS = { p1: ['P1_SKY', 'P1 Air'], 'p1-gnd': ['P1_GND', 'P1 ground unit'], 'fpvos-draco-air': ['A1_SKY', 'Draco Air'] };
// The SteadyDigital and the Draco VRX, the same way: told apart by stock's version (their product name is one).
const NAND = { steadydigital: ['SD10P_', 'SteadyDigital'], 'fpvos-draco': ['HGLRC_', 'Draco'] };
const asset = (id, name) => fs.readFileSync(new URL(`../assets/${id}-updater/browser-v1/${name}`, import.meta.url));
const check = (id) => {
  const init = asset(id, 'recovery-init').toString(), from = init.indexOf('# Whose stock is in flash.'), to = init.indexOf(': > /run/fpvos-clean-boot');
  assert.ok(from > 0 && to > from, id);
  return init.slice(from, to);
};
// as the packages have it: LZ4 literals, between other bytes; the ground's
// stock also has a bare P1_SKY, and its 1.0.44 no quoted name at all
const B = (s) => Buffer.from(s, 'latin1');
const STOCK = {
  sky: B('\x00: P1_SKY\n\x00\xb7oductI\x00\xb2 "P1_SKY"\n}\xf4\x1f'), draco: B('\x00: P1_SKY\n\x00{product[\x00\xbf "A1_SKY"\n}\xc9'),
  gnd: B('\x00: P1_SKY\n\x00{productI\x00\xf4\n "P1_GND_VR04"\n}\n\x7f'), gnd1044: B('\x00: P1_SKY\n\x00uct_r\x011rx \x04\xf3\x0eP1_GND_MONITOR\x00\x00'),
  sd: B('\x00{"product_version"\x04 "A1_GND"\x00\xf2: "SD10P_V2.0.0B03"\n}\x1f HGL'), hglrc: B('\x00 "A1_GND"\x00\xf2: "HGLRC_VRXPro_V2.0.0B07"\n}'),
  hgl: B('\x00 "A1_GND"\x00\xf2: "HGL_GndPro_V2.0.0B02"\n}'),
  old: B('\x00nothing that names it\x00'), empty: Buffer.alloc(300000, 0xff),
  // HGLRC's V2.1.0 packages, as read in them (2027-01-01): LZ4 leaves neither
  // the product nor the whole version as text - a setting's name is what names the unit
  lite210: B('\xf0\x06fpvAirTurboC401HwVers\xf4\x1b\x00c\x1faRC_Air\xd5\x1e\x82_V2.1.0B\xa9r`"seque+f\x03iZoductX\x00\x00w\x1fQ1_SKY#\x00svendor'),
  pro210: B('\x01\xd0fpvAirProLedF\x110\x07\x00O6\xf2\x04RC_AirPro_V2.1.0B043\x00@eque6}\x03ZoductV\x00\x00a6Q1_SKY#\x00s'),
  // the Lite's 2.0.0 builds say P1_SKY, quoted (a bench unit's B02 was taken for a P1 Air by it);
  // the rest of these two is as the version is written, not read from a unit
  liteB02: B('\xf0\x06fpvAirTurboC401HwVers\x00oft(\x00 "HGLRC_AirTurbo_V2.0.0B02"\n\x00\xb7oductI\x00\xb2 "P1_SKY"\n}\xf4\x1f'),
  turbo: B('\x00oft(\x00 "HGLRC_TURBO_V2.0.0B01"\n\x00\xb7oductI\x00\xb2 "P1_SKY"\n}\xf4\x1f'),
};
const run = (id, banks) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unit-check-'));
  try {
    for (const d of ['run', 'dev', 'libexec', 'mtd/mtd4', 'mtd/mtd5']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    banks.forEach((b, i) => {
      fs.writeFileSync(path.join(dir, `mtd/mtd${4 + i}/name`), `userapp${i}\n`);
      fs.writeFileSync(path.join(dir, `dev/mtd${4 + i}`), Buffer.concat([STOCK[b], STOCK.empty]));
    });
    const helper = path.join(dir, 'libexec/fpvos-update-backend');
    fs.writeFileSync(helper, '#!/bin/sh\necho "ran $1"\n', { mode: 0o755 });
    const script = check(id).replaceAll('/sys/class/mtd/', `${dir}/mtd/`).replaceAll('"/dev/$', `"${dir}/dev/$`)
      .replaceAll('sleep 1\n', 'sleep 0.1\n').replaceAll('/run/', `${dir}/run/`).replaceAll('/usr/libexec/', `${dir}/libexec/`);
    const r = spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
    assert.equal(r.status, 0, r.stderr);
    const ask = (op) => { const a = spawnSync(helper, [op], { encoding: 'utf8' }); return { status: a.status, out: a.stdout.trim(), err: a.stderr.trim() }; };
    return { clean: ask('clean'), install: ask('install'), stock: ask('stock') };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('the three recoveries make the same check, each for its own unit, and the images carry it', () => {
  const same = (id) => check(id).replace(`unit=${UNITS[id][0]}\n`, 'unit=\n');
  for (const id of Object.keys(UNITS)) {
    assert.match(check(id), new RegExp(`^unit=${UNITS[id][0]}$`, 'm'));
    assert.equal(same(id), same('p1'), id);
    assert.ok(gunzipSync(asset(id, 'recovery-initrd.img').subarray(64)).includes(asset(id, 'recovery-init')), `${id}: the image has another init`);
  }
});

test('another unit\'s stock, on either bank: refused, in the line the page reads, and nothing reaches the updater', () => {
  for (const [id, stock, is] of [['p1', 'draco', 'Draco Air'], ['p1', 'gnd', 'P1 ground unit'], ['p1', 'gnd1044', 'P1 ground unit'],
    ['fpvos-draco-air', 'sky', 'P1 Air'], ['fpvos-draco-air', 'gnd', 'P1 ground unit'], ['p1-gnd', 'sky', 'P1 Air'], ['p1-gnd', 'draco', 'Draco Air']])
    for (const banks of [[stock, 'empty'], ['empty', stock]]) {
      const r = run(id, banks), at = `${id} on ${banks}`;
      for (const op of ['clean', 'install', 'stock']) {
        assert.equal(r[op].status, 1, `${at}: ${op}`); assert.equal(r[op].out, '', `${at}: ${op}`);
        assert.deepEqual(wrongUnitOf(r[op].err), { is, chosen: UNITS[id][1] }, `${at}: ${op}: ${r[op].err}`);
        assert.ok(r[op].err.length <= 59, r[op].err);   // the receiver keeps 59 characters
      }
    }
});

test('its own stock on either bank, or a stock that says nothing: the updater as it was', () => {
  for (const [id, ...cases] of [['p1', ['sky', 'empty'], ['empty', 'sky'], ['draco', 'sky']], ['fpvos-draco-air', ['draco', 'empty'], ['sky', 'draco']],
    ['p1-gnd', ['gnd', 'empty'], ['gnd1044', 'empty']], ...Object.keys(UNITS).map((u) => [u, ['old', 'empty'], ['empty', 'empty'], []])])
    for (const banks of cases) assert.deepEqual(run(id, banks).clean, { status: 0, out: 'ran clean', err: '' }, `${id} on ${banks}`);
});

test('the page names the unit to choose as Connect offers it', () => {
  const offered = preparationsForUsb(P1_STOCK_USB).map((c) => c.ui.name);
  for (const label of ['P1 Air', 'Draco Air']) assert.ok(offered.includes(preparationNamed(label)), `${label}: ${preparationNamed(label)}`);
  assert.match(preparationNamed('P1 ground unit'), /VR04 HD/);
  assert.match(preparationNamed('Draco'), /Draco/);
});

test('SteadyDigital and Draco VRX: one check in both recoveries, and the images carry it', () => {
  const same = (id) => check(id).replace(`unit=${NAND[id][0]}\n`, 'unit=\n');
  assert.equal(same('steadydigital'), same('fpvos-draco'));
  for (const id of Object.keys(NAND)) {
    assert.match(check(id), new RegExp(`^unit=${NAND[id][0]}$`, 'm'));
    assert.ok(gunzipSync(asset(id, 'recovery-initrd.img').subarray(64)).includes(asset(id, 'recovery-init')), `${id}: the image has another init`);
  }
});

test('the other one\'s stock on either bank: refused by name; its own, both or neither: as it was', () => {
  for (const [id, stock, is] of [['steadydigital', 'hglrc', 'Draco'], ['steadydigital', 'hgl', 'Draco'], ['fpvos-draco', 'sd', 'SteadyDigital']])
    for (const banks of [[stock, 'empty'], ['empty', stock], [stock, stock]]) {
      const r = run(id, banks);
      for (const op of ['clean', 'install', 'stock']) {
        assert.equal(r[op].status, 1); assert.equal(r[op].out, '');
        assert.deepEqual(wrongUnitOf(r[op].err), { is, chosen: NAND[id][1] }, `${id} on ${banks}: ${r[op].err}`);
        assert.ok(r[op].err.length <= 59, r[op].err);
      }
    }
  for (const [id, ...cases] of [['steadydigital', ['sd', 'empty'], ['empty', 'sd'], ['hglrc', 'sd']], ['fpvos-draco', ['hglrc', 'empty'], ['empty', 'hgl'], ['sd', 'hgl']],
    ...Object.keys(NAND).map((u) => [u, ['old', 'empty'], ['empty', 'empty'], ['gnd', 'empty'], []])])
    for (const banks of cases) assert.deepEqual(run(id, banks).clean, { status: 0, out: 'ran clean', err: '' }, `${id} on ${banks}`);
});

// The Draco Lite Air: its stock's product is the P1 Air's on its 2.0.0 builds
// and the Draco A2 Pro Air's on V2.1.0, so its recovery goes by the names that
// are its own (AirTurbo, TURBO) and refuses on another unit's.
const LITE = 'fpvos-draco-lite-air';
test('Draco Lite Air: its own check, in the image, under the name the page finds it by', () => {
  assert.match(check(LITE), /^own='Draco Lite'$/m);
  assert.doesNotMatch(check(LITE), /^unit=/m);
  assert.ok(gunzipSync(asset(LITE, 'recovery-initrd.img').subarray(64)).includes(asset(LITE, 'recovery-init')), 'the image has another init');
  assert.equal(preparationNamed('Draco Lite'), 'HGLRC Draco Lite Air');
  assert.ok(preparationsForUsb(P1_STOCK_USB).map((c) => c.ui.name).includes(preparationNamed('Draco Lite')));
});

test('Draco Lite Air: another unit\'s stock on either bank is refused by name, in a line the receiver keeps whole', () => {
  for (const [stock, is] of [['sky', 'P1 Air'], ['draco', 'Draco Air'], ['pro210', 'Draco Air'], ['gnd', 'P1 ground unit'], ['gnd1044', 'P1 ground unit']])
    for (const banks of [[stock, 'empty'], ['empty', stock], [stock, stock], [stock, 'old']]) {
      const r = run(LITE, banks), at = `on ${banks}`;
      for (const op of ['clean', 'install', 'stock']) {
        assert.equal(r[op].status, 1, `${at}: ${op}`); assert.equal(r[op].out, '', `${at}: ${op}`);
        assert.deepEqual(wrongUnitOf(r[op].err), { is, chosen: 'Draco Lite' }, `${at}: ${op}: ${r[op].err}`);
        assert.ok(r[op].err.length <= 59, r[op].err);   // the receiver keeps 59 characters
      }
    }
});

test('Draco Lite Air: each of its stock builds on either bank, beside anything, or a stock that says nothing: the updater as it was', () => {
  for (const own of ['lite210', 'liteB02', 'turbo'])
    for (const banks of [[own, 'empty'], ['empty', own], [own, own], [own, 'old'], ['sky', own], [own, 'pro210'], ['gnd', own]])
      assert.deepEqual(run(LITE, banks).clean, { status: 0, out: 'ran clean', err: '' }, `on ${banks}`);
  for (const banks of [['old', 'empty'], ['empty', 'empty'], ['old', 'old'], []])
    assert.deepEqual(run(LITE, banks).clean, { status: 0, out: 'ran clean', err: '' }, `on ${banks}`);
});
