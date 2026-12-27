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
  old: B('\x00nothing that names it\x00'), empty: Buffer.alloc(300000, 0xff),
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
