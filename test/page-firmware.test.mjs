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
// download answers with the same bytes (curl faked). RELEASES: the fpvOS releases, each with an Ascent Lite image;
// CARDS: those with a VRX Pro SD card too. No LISTED: no such file.
function build(listed, page = 'next', releases = [], cards = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'next-firmware-'));
  try {
    const tree = path.join(tmp, 'tree'), bin = path.join(tmp, 'bin'), fw = path.join(tmp, 'fw'), out = path.join(tmp, 'out');
    for (const d of [bin, fw, tree]) fs.mkdirSync(d);
    for (const f of fs.readdirSync(root)) if (!['.git', 'tools', 'node_modules'].includes(f)) fs.symlinkSync(path.join(root, f), path.join(tree, f));
    fs.mkdirSync(path.join(tree, 'tools'));
    for (const f of ['build-page.sh', 'make-catalog.mjs']) fs.copyFileSync(path.join(root, 'tools', f), path.join(tree, 'tools', f));
    if (listed) fs.writeFileSync(path.join(tree, `tools/${page}-firmware.json`), JSON.stringify(listed));
    fs.writeFileSync(path.join(fw, 'tags'), releases.map((r) => `${r}\n`).join(''));
    for (const r of releases) { fs.mkdirSync(path.join(fw, r)); fs.writeFileSync(path.join(fw, r, 'Ascent_H_Sky_18_21_10.img'), airImage()); }
    for (const r of cards) { fs.mkdirSync(path.join(fw, 'cards', r), { recursive: true }); fs.writeFileSync(path.join(fw, 'cards', r, `fpvos-ascent-vrxpro-${r}.img.xz`), card); }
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

test('the releases go newest first by version, each with its SD card at its address on the release page', { skip }, () => {
  for (const page of ['live', 'next']) {
    const { files, catalog } = build(null, page, ['2026.12.beta2', '2027.1.beta1', '2026.9.beta1', '2026.10.beta4.1', '2027.1'], ['2027.1.beta1', '2026.12.beta2']);
    assert.deepEqual(catalog.releases.map((r) => r.release), ['2027.1', '2027.1.beta1', '2026.12.beta2', '2026.10.beta4', '2026.9.beta1']);
    assert.deepEqual(catalog.releases[1].cards, [{ device: 'fpvos-vrx-pro',
      file: 'https://github.com/gehee/fpvOS/releases/download/2027.1.beta1/fpvos-ascent-vrxpro-2027.1.beta1.img.xz',
      name: 'fpvos-ascent-vrxpro-2027.1.beta1.img.xz', size: card.length, sha256 }]);
    assert.deepEqual(catalog.releases.map((r) => r.cards?.length ?? 0), [0, 1, 1, 0, 0]);
    assert.ok(files.includes('2027.1.beta1/ascent-air/Ascent_H_Sky_18_21_10.img'));
    assert.ok(!files.some((f) => f.endsWith('.xz')));
  }
});

test('an image the live page has too is kept once in the site, and the other page lists that one', () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'share-images-'));
  try {
    const put = (page, images) => {
      const dir = path.join(site, page, 'firmware');
      for (const [f, text] of Object.entries(images)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({ releases: [{ release: 'r', images: [...Object.keys(images).map((file) => ({ file, size: 4 })), { file: `${base}x.fwu`, size: 4 }] }] }));
    };
    put('.', { 'r/a/same.fwu': 'same', 'r/b/other.fwu': 'live' });
    put('next', { 'r/a/same.fwu': 'same', 'r/b/other.fwu': 'next', 'r/c/own.fwu': 'own!' });
    const run = spawnSync(process.execPath, [path.join(root, 'tools/share-images.mjs'), site, 'preview', 'next']);
    assert.equal(run.status, 0, String(run.stderr));
    const files = JSON.parse(fs.readFileSync(path.join(site, 'next/firmware/catalog.json'), 'utf8')).releases[0].images.map((i) => i.file);
    assert.deepEqual(files, ['../../firmware/r/a/same.fwu', 'r/b/other.fwu', 'r/c/own.fwu', `${base}x.fwu`]);
    assert.ok(!fs.existsSync(path.join(site, 'next/firmware/r/a/same.fwu')));
    assert.ok(fs.existsSync(path.join(site, 'firmware/r/a/same.fwu')) && fs.existsSync(path.join(site, 'next/firmware/r/b/other.fwu')));
    // as the page resolves it
    assert.equal(new URL(files[0], 'https://x.github.io/app/next/firmware/catalog.json').pathname, '/app/firmware/r/a/same.fwu');
  } finally {
    fs.rmSync(site, { recursive: true, force: true });
  }
});
