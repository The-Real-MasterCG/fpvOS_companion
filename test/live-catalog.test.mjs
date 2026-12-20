// The live page's catalog while tools/live-catalog.json is in the commit: no
// release, whatever fpvOS has published (tools/build-page.sh). The page then
// says so; a test catalog still installs. Deleting the file lists the
// releases again, and this test then has nothing to check.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const list = path.join(root, 'tools/live-catalog.json');
const skip = !fs.existsSync(list) ? 'the live page lists the releases'
  : spawnSync('jq', ['--version']).status !== 0 ? 'no jq here' : false;

test('the live page publishes no release while tools/live-catalog.json says so', { skip }, () => {
  assert.deepEqual(JSON.parse(fs.readFileSync(list, 'utf8')), { releases: [] });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-catalog-'));
  try {
    // a release with an image at hand: not listed, not copied
    const fw = path.join(tmp, 'fw'), out = path.join(tmp, 'out');
    fs.mkdirSync(path.join(fw, '2026.11.beta1'), { recursive: true });
    fs.writeFileSync(path.join(fw, 'tags'), '2026.11.beta1\n');
    fs.writeFileSync(path.join(fw, '2026.11.beta1', 'fpvos.fwu'), 'not read');
    execFileSync('bash', [path.join(root, 'tools/build-page.sh'), 'live', out, fw]);
    assert.deepEqual(fs.readdirSync(out), ['catalog.json']);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'catalog.json'), 'utf8')), { releases: [] });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
