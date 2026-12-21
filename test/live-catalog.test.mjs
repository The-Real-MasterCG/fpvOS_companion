// The live page's catalog while tools/live-catalog.json is in the commit
// (tools/build-page.sh): {"releases": []} publishes no release, whatever fpvOS
// has published (the page then says so; a test catalog still installs);
// {"catalog": "https://..."} links a catalog elsewhere, as another page's
// tools/<page>-catalog.json does. Either way no release image is copied.
// Deleting the file lists the releases again.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const list = path.join(root, 'tools/live-catalog.json');
const noJq = spawnSync('jq', ['--version']).status !== 0 ? 'no jq here' : false;

// build-page.sh live, run in a tree of its own with LISTED as its
// tools/live-catalog.json, and a published release with an image at hand.
function buildLive(listed) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-catalog-'));
  try {
    fs.mkdirSync(path.join(tmp, 'tree/tools'), { recursive: true });
    fs.copyFileSync(path.join(root, 'tools/build-page.sh'), path.join(tmp, 'tree/tools/build-page.sh'));
    fs.writeFileSync(path.join(tmp, 'tree/tools/live-catalog.json'), JSON.stringify(listed));
    const fw = path.join(tmp, 'fw'), out = path.join(tmp, 'out');
    fs.mkdirSync(path.join(fw, '2026.11.beta1'), { recursive: true });
    fs.writeFileSync(path.join(fw, 'tags'), '2026.11.beta1\n');
    fs.writeFileSync(path.join(fw, '2026.11.beta1', 'fpvos.fwu'), 'not read');
    const run = spawnSync('bash', [path.join(tmp, 'tree/tools/build-page.sh'), 'live', out, fw]);
    if (run.status !== 0) return { failed: true };
    return { files: fs.readdirSync(out), catalog: JSON.parse(fs.readFileSync(path.join(out, 'catalog.json'), 'utf8')) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('{"releases": []} publishes no release', { skip: noJq }, () => {
  assert.deepEqual(buildLive({ releases: [] }), { files: ['catalog.json'], catalog: { releases: [] } });
});

test('{"catalog": URL} links that catalog and nothing else', { skip: noJq }, () => {
  const catalog = 'https://gist.githubusercontent.com/someone/abc/raw/0123/catalog.json';
  assert.deepEqual(buildLive({ catalog }), { files: ['catalog.json'], catalog: { catalog } });
});

test('anything else fails the page', { skip: noJq }, () => {
  assert.deepEqual(buildLive({ catalog: 'http://example.com/catalog.json' }), { failed: true });
  assert.deepEqual(buildLive({ releases: [{ release: 'x', images: [] }] }), { failed: true });
});

test('the committed tools/live-catalog.json is one the page builds', {
  skip: !fs.existsSync(list) ? 'the live page lists the releases' : noJq,
}, () => {
  const listed = JSON.parse(fs.readFileSync(list, 'utf8'));
  const built = buildLive(listed);
  assert.equal(built.failed, undefined);
  assert.deepEqual(built.catalog, 'catalog' in listed ? { catalog: listed.catalog } : { releases: [] });
});
