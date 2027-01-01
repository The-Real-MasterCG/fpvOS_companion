// A page's tools/<page>-firmware.json with "link": true (tools/build-page.sh):
// its files are downloaded and checked, then listed at their own URLs (a
// gist's), and none is copied into the site.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { airImage } from './fixtures.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const has = (cmd) => spawnSync(cmd, ['--version']).status === 0;
const skip = ['jq', 'sha256sum'].find((c) => !has(c)) ? 'no jq or sha256sum here' : false;
const card = Buffer.from('a whole card, not opened');
const sha256 = createHash('sha256').update(card).digest('hex');
const base = 'https://gist.githubusercontent.com/someone/abc/raw/0123/';

// build-page.sh PAGE with LISTED as its tools/<page>-firmware.json; every
// download answers with the same bytes (curl faked). RELEASES: the fpvOS releases, each with an Ascent Lite image.
function build(listed, page = 'next', releases = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'next-firmware-'));
  try {
    const tree = path.join(tmp, 'tree'), bin = path.join(tmp, 'bin'), fw = path.join(tmp, 'fw'), out = path.join(tmp, 'out');
    for (const d of [bin, fw, tree]) fs.mkdirSync(d);
    for (const f of fs.readdirSync(root)) if (!['.git', 'tools', 'node_modules'].includes(f)) fs.symlinkSync(path.join(root, f), path.join(tree, f));
    fs.mkdirSync(path.join(tree, 'tools'));
    for (const f of ['build-page.sh', 'make-catalog.mjs']) fs.copyFileSync(path.join(root, 'tools', f), path.join(tree, 'tools', f));
    fs.writeFileSync(path.join(tree, `tools/${page}-firmware.json`), JSON.stringify(listed));
    fs.writeFileSync(path.join(fw, 'tags'), releases.map((r) => `${r}\n`).join(''));
    for (const r of releases) { fs.mkdirSync(path.join(fw, r)); fs.writeFileSync(path.join(fw, r, 'Ascent_H_Sky_18_21_10.img'), airImage()); }
    fs.writeFileSync(path.join(tmp, 'card'), card);
    fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/sh\nwhile [ "$1" != -o ]; do shift; done\ncp '${path.join(tmp, 'card')}' "$2"\n`, { mode: 0o755 });
    const run = spawnSync('bash', [path.join(tree, 'tools/build-page.sh'), page, out, fw], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    if (run.status !== 0) return { failed: true };
    return { files: fs.readdirSync(out, { recursive: true }), catalog: JSON.parse(fs.readFileSync(path.join(out, 'catalog.json'), 'utf8')) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const file = (more = {}) => ({ name: 'card.img.xz', url: `${base}card.img.xz`, sha256, card: 'fpvos-vrx-pro', ...more });

test('"link": true lists the files at their URLs and copies none', { skip }, () => {
  const { files, catalog } = build({ release: '2026.12.beta2', link: true, files: [file()] });
  assert.deepEqual(files, ['catalog.json']);
  assert.equal(catalog.releases[0].release, '2026.12.beta2');
  assert.equal(catalog.releases[0].cards[0].file, `${base}card.img.xz`);
});

test('the live page lists its own the same way', { skip }, () => {
  const { files, catalog } = build({ release: '2026.12.beta2', link: true, files: [file()] }, 'live');
  assert.deepEqual(files, ['catalog.json']);
  assert.equal(catalog.releases[0].cards[0].file, `${base}card.img.xz`);
});

test('a card may be in another gist than the images', { skip }, () => {
  const cards = 'https://gist.githubusercontent.com/someone/def/raw/4567/';
  const image = { name: 'image.fwu', url: `${base}image.fwu`, sha256 };   // (nothing the page flashes: not listed)
  const { files, catalog } = build({ release: '2026.12.beta2', link: true, files: [image, file({ url: `${cards}card.img.xz` })] });
  assert.deepEqual(files, ['catalog.json']);
  assert.equal(catalog.releases[0].cards[0].file, `${cards}card.img.xz`);
  // the images themselves stay in one
  assert.deepEqual(build({ release: 'x', link: true, files: [image, { ...image, name: 'b.fwu', url: `${cards}b.fwu` }, file()] }), { failed: true });
});

test('without it they are copied into the site', { skip }, () => {
  const { files, catalog } = build({ release: '2026.12.beta2', files: [file()] });
  assert.ok(files.includes(path.join('2026.12.beta2', 'fpvos-vrx-pro', 'card.img.xz')));
  assert.equal(catalog.releases[0].cards[0].file, '2026.12.beta2/fpvos-vrx-pro/card.img.xz');
});

test('a wrong checksum, or one release in two folders, fails the page', { skip }, () => {
  assert.deepEqual(build({ release: 'x', link: true, files: [file({ sha256: '0'.repeat(64) })] }), { failed: true });
  assert.deepEqual(build({ release: 'x', link: true, files: [file(), file({ name: 'b.img.xz', url: 'https://example.com/b.img.xz', card: 'other' })] }), { failed: true });
});

test('a release the page lists itself stays as listed there once it is an fpvOS release too', { skip }, () => {
  for (const page of ['live', 'next']) {
    const { catalog } = build({ release: '2026.12.beta2', link: true, files: [file()] }, page, ['2026.12.beta2.1', '2026.12.beta2', '2026.12.beta1']);
    assert.deepEqual(catalog.releases.map((r) => [r.release, r.images.length, r.cards?.length ?? 0]), [['2026.12.beta2', 0, 1], ['2026.12.beta1', 1, 0]]);
  }
});

test('a release on hold is not listed, and the others are', { skip }, () => {
  const { catalog } = build({ hold: ['2027.1.beta1'], release: '2026.12.beta2', link: true, files: [file()] }, 'live', ['2027.1.beta1', '2026.12.beta2', '2026.12.beta1']);
  assert.deepEqual(catalog.releases.map((r) => r.release), ['2026.12.beta2', '2026.12.beta1']);
});
