// A page left open runs the latest release: index.html's first script asks the
// server for the page again (every ten minutes, and back in view or in use)
// and loads the release it names. On the site as the Pages workflow builds it
// (tools/version-site.py), served with GitHub Pages' ten-minute cache, with a
// release published under the open page:
//   - nothing connected: the page reloads onto the new release by itself
//   - a unit connected: no reload under it; the footer says a newer version
//     is out; let go of, the page reloads
//   - a copy from the HTTP cache at the start (the release came out within
//     the ten minutes): reloaded onto the new one
//
//   CHROME=/path/to/chrome node test/page-release-check.mjs
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './browser-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'release-check-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REV = (c) => c.repeat(40);

// the site as .github/workflows/pages.yml publishes a commit: its tracked
// files but the tests, docs, tools and the app's sources, then versioned
const site = path.join(out, 'site');
for (const f of execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n')) {
  if (!f || /^(test|docs|tools|desktop|\.github)\//.test(f) || f.endsWith('.mjs') || !fs.existsSync(path.join(root, f))) continue;
  fs.mkdirSync(path.dirname(path.join(site, f)), { recursive: true });
  fs.copyFileSync(path.join(root, f), path.join(site, f));
}
execFileSync('python3', [path.join(root, 'tools/version-site.py'), site, REV('a')]);
let live = REV('a');
// the next release: its modules under its own address, the last one's gone
function publish(rev) {
  fs.renameSync(path.join(site, 'releases', live), path.join(site, 'releases', rev));
  const index = path.join(site, 'index.html');
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replaceAll(live, rev).replaceAll(`>${live.slice(0, 7)}<`, `>${rev.slice(0, 7)}<`));   // and the footer's short name
  live = rev;
}

const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.css': 'text/css', '.ttf': 'font/ttf', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname.slice(1)) || 'index.html';
  const file = path.join(site, name);
  if (!file.startsWith(site) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(name)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' });   // as GitHub Pages
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const harness = await openBrowser({ root, out });
const { cdp, evaluate: js, until } = harness;
const fail = [];
const shown = () => js("document.querySelector('#site-commit a')?.textContent ?? ''");
const onRelease = (rev) => `document.readyState === 'complete' && document.querySelector('#site-commit a')?.textContent === '${rev.slice(0, 7)}' && !document.querySelector('#header-connect').hidden`;
// the page's next look at the server: its ten minutes gone, the window in use again
const later = () => js("(() => { const now = Date.now.bind(Date); Date.now = () => now() + 11 * 60000; window.dispatchEvent(new Event('focus')); })()");
const connected = "!document.querySelector('#unit-info').hidden";

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.__fake = { regrant: true };\n${fs.readFileSync(path.join(root, 'test/fake-serial.js'), 'utf8')}` });

  // nothing connected: a release published under the open page is loaded by itself
  await cdp('Page.navigate', { url: `${origin}/#flasher` });
  await until(onRelease(REV('a')), 15000, 'the page, on the first release');
  await sleep(1500);
  publish(REV('b'));
  await sleep(1500);
  if (await shown() !== REV('a').slice(0, 7)) fail.push('reloaded before it looked at the server again');
  await later();
  try { await until(onRelease(REV('b')), 10000, 'the new release'); } catch { fail.push(`nothing connected: the open page stayed on the old release (${await shown()})`); }

  // a unit connected: not reloaded under it; said in the footer; let go of, reloaded
  await js("document.querySelector('#header-connect').click()");
  await until(connected, 10000, 'connected');
  publish(REV('c'));
  await later();
  await until("!document.querySelector('#site-newer').hidden", 10000, 'a newer version said in the footer');
  await sleep(4500);
  if (await shown() !== REV('b').slice(0, 7) || !await js(connected)) fail.push('reloaded under a connected unit');
  await harness.screenshot('newer-release-waiting');
  await js("document.querySelector('#header-connect').click()");
  try { await until(onRelease(REV('c')), 10000, 'the new release, the unit let go of'); } catch { fail.push(`the unit let go of: the page stayed on the old release (${await shown()})`); }

  // the start, on a copy the browser kept (the release is younger than the
  // cache's ten minutes): the kept page loads, asks, and reloads onto the new one
  publish(REV('d'));
  await cdp('Page.navigate', { url: 'about:blank' });
  await cdp('Page.navigate', { url: `${origin}/#flasher` });
  try { await until(onRelease(REV('d')), 15000, 'the new release at the start'); } catch { fail.push(`a kept copy at the start: the page stayed on the old release (${await shown()})`); }
  if (await js("sessionStorage.getItem('fpvos-page-reloaded-for')") !== REV('d')) fail.push('the start was not on a kept copy: this case checked nothing');
} catch (e) {
  fail.push(e.message);
} finally {
  await harness.close();
  server.close();
}
console.log(fail.length ? `FAIL\n  ${fail.join('\n  ')}` : 'PASS');
process.exit(fail.length ? 1 : 0);
