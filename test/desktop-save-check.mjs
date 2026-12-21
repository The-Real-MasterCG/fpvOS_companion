// Save in the desktop app (save.js): the app's window shows no download, so a
// click on Save looked like it did nothing. On a fake Windows app:
//   - with the `file` module: the log's Save hands the app the log and a
//     .log name (the system's Save dialog is the app's), no download starts,
//     and the log says where the file went; cancelled, nothing is said; a
//     file that could not be written is said so
//   - the Gallery's Save .gcsv and Save CSV the same, the place said under
//     the recording's details
//   - an app from before the module: the download as before (the log, by
//     its name), and the log says it is in the Downloads folder
//
//   CHROME=/path/to/chrome node test/desktop-save-check.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './browser-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-save-check-'));
const RECORDING = 'fpvOS_20261214_170000.mp4';

// A Windows app, its modules from sessionStorage (the check sets them): its
// Save dialog answers window.__answer (a path; null, cancelled; { error }).
const FAKE_APP = `(() => {
  const modules = JSON.parse(sessionStorage.getItem('modules') ?? 'null');
  if (!modules) return;
  Object.defineProperty(globalThis, 'FPVOS_DESKTOP', { value: Object.freeze({ version: '1.2.9', os: 'windows', modules, usb: [], net: [], secrets: [] }) });
  const calls = window.__calls = [];
  window.__answer = null;
  window.__TAURI__ = { core: { Channel: class { onmessage = null; }, invoke: async (cmd, args) => {
    if (cmd === 'serial_list') return [];
    calls.push({ cmd, args });
    if (cmd !== 'file_save') throw 'unexpected ' + cmd;
    if (window.__answer?.error) throw window.__answer.error;
    return window.__answer;
  } } };
})();`;

const failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); };
const downloads = [];
let written = 0;
const harness = await openBrowser({ root, out, extra: { [`test/fixtures/export/${RECORDING}`]: path.join(root, 'test/fixtures/export', RECORDING) },
  onEvent: (e) => {
    if (e.method === 'Browser.downloadWillBegin') downloads.push(e.params.suggestedFilename);
    if (e.method === 'Browser.downloadProgress' && e.params.state === 'completed') written += 1;
  } });
const { cdp, evaluate: js, until } = harness;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const saves = () => js(`window.__calls.filter((c) => c.cmd === 'file_save').map((c) => c.args)`);
const lastLog = () => js(`[...document.querySelectorAll('#log div')].at(-1)?.textContent ?? ''`);

let runs = 0;
async function page(hash, modules) {
  runs += 1;
  await cdp('Page.navigate', { url: `${harness.origin}/?run=${runs}#nothing` });
  await until(`document.readyState === 'complete'`, 10000, 'blank load');
  await js(`sessionStorage.setItem('modules', ${JSON.stringify(JSON.stringify(modules))}); localStorage.clear()`);
  await cdp('Page.navigate', { url: `${harness.origin}/?run=${runs}b&dvrHost=127.0.0.1:9${hash}` });
  await until(`document.readyState === 'complete' && !!globalThis.fpvosDesktop && typeof document.querySelector('#save-log').onclick === 'function'`, 10000, `page ${hash}`);
}

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_APP });
  // what the page downloads goes to the check's folder, and is told here
  await cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: out, eventsEnabled: true }, false);

  // 1. the app's Save dialog: the log, by its name
  await page('#flasher', { serial: 1, usb: 1, driver: 1, net: 1, ssh: 2, file: 1 });
  await js(`document.querySelector('#clear-log').click()`);   // a log that starts with the page's line
  const SAVED = 'C:\\\\Users\\\\gee\\\\Documents\\\\unit.log';
  await js(`window.__answer = '${SAVED}'; document.querySelector('#save-log').click()`);
  await until(`window.__calls.some((c) => c.cmd === 'file_save')`, 5000, 'the app asked to save the log');
  let [asked] = await saves();
  check(/^fpvos-flasher-\d{4}-\d\d-\d\dT[\d-]+Z\.log$/.test(asked.name), `the log's name: ${asked.name}`);
  check(/ debug page http:\/\/127\.0\.0\.1:\d+\//.test(asked.text), `the log's text: ${asked.text.slice(0, 120)}`);
  await until(`/Saved C:\\\\Users\\\\gee\\\\Documents\\\\unit\\.log$/.test([...document.querySelectorAll('#log div')].at(-1)?.textContent ?? '')`, 5000, 'the log says where the file went');
  // cancelled: nothing more said
  const before = await js(`document.querySelectorAll('#log div').length`);
  await js(`window.__answer = null; document.querySelector('#save-log').click()`);
  await until(`window.__calls.filter((c) => c.cmd === 'file_save').length === 2`, 5000, 'asked again');
  await sleep(300);
  check(await js(`document.querySelectorAll('#log div').length`) === before, `a cancelled Save was reported: ${await lastLog()}`);
  // not written: said, as a warning
  await js(`window.__answer = { error: 'D:\\\\unit.log: Access is denied. (os error 5)' }; document.querySelector('#save-log').click()`);
  await until(`/The log was not saved: D:\\\\unit\\.log: Access is denied/.test(document.querySelector('#log .log-warn:last-child')?.textContent ?? '')`, 5000, 'a log that could not be written is said so');
  await sleep(300);
  check(downloads.length === 0, `the app with the file module also downloaded: ${downloads}`);

  // 2. the Gallery's data, the same way
  // (its view opens with a unit connected; a recording opened from a file needs none, so it is driven where it is)
  await page('#home', { serial: 1, usb: 1, driver: 1, net: 1, ssh: 2, file: 1 });
  await js(`import('/export/export-view.js').then(async (m) => m.openFiles([new File([await (await fetch('/test/fixtures/export/${RECORDING}')).blob()], '${RECORDING}')], 'Unified'))`);
  await until(`!!document.querySelector('#export-list .dvr-card')`, 8000, 'recording listed');
  await js(`document.querySelector('#export-list .dvr-card').click()`);
  await until(`!document.querySelector('#dvr-details').hidden && /samples at/.test(document.querySelector('#dvr-gyro').textContent) && !document.querySelector('#dvr-gcsv').disabled`, 8000, 'recording open, its gyro read');
  check(await js(`document.querySelector('#dvr-saved').textContent`) === '', 'the saved note says something before anything is saved');
  await js(`window.__answer = 'C:\\\\Users\\\\gee\\\\Videos\\\\flight.gcsv'; document.querySelector('#dvr-gcsv').click()`);
  await until(`document.querySelector('#dvr-saved').textContent === 'Saved C:\\\\Users\\\\gee\\\\Videos\\\\flight.gcsv'`, 8000, 'the .gcsv: where it went, under the details');
  [asked] = await saves();
  check(asked.name === 'fpvOS_20261214_170000.gcsv' && asked.text.startsWith('GYROFLOW IMU LOG'), `the .gcsv handed to the app: ${asked.name}, ${asked.text.slice(0, 40)}`);
  await js(`window.__answer = null; document.querySelector('#dvr-csv').click()`);
  await until(`window.__calls.filter((c) => c.cmd === 'file_save').length === 2`, 8000, 'the CSV asked for');
  await sleep(300);
  [, asked] = await saves();
  check(asked.name === 'fpvOS_20261214_170000-data.csv' && asked.text.startsWith('t_s,'), `the CSV handed to the app: ${asked.name}, ${asked.text.slice(0, 40)}`);
  check(await js(`document.querySelector('#dvr-saved').textContent`) === '', 'a cancelled Save left the last one\'s place shown');
  await js(`window.__answer = { error: 'E:\\\\: The media is write protected.' }; document.querySelector('#dvr-csv').click()`);
  await until(`document.querySelector('#dvr-saved').textContent === 'Not saved: E:\\\\: The media is write protected.' && document.querySelector('#dvr-saved').dataset.state === 'failed'`, 8000, 'a CSV that could not be written is said so');
  check(downloads.length === 0, `the Gallery also downloaded: ${downloads}`);

  // 3. an app from before the file module: the download, and where it is
  await page('#flasher', { serial: 1, usb: 1, driver: 1, net: 1, ssh: 2 });
  await js(`document.querySelector('#clear-log').click(); document.querySelector('#save-log').click()`);
  await until(`/Saved fpvos-flasher-[\\dTZ-]+\\.log in your Downloads folder$/.test([...document.querySelectorAll('#log div')].at(-1)?.textContent ?? '')`, 5000, 'an older app is told the log is in Downloads');
  for (let i = 0; i < 50 && !downloads.length; i += 1) await sleep(100);
  check(downloads.length === 1 && /^fpvos-flasher-.*\.log$/.test(downloads[0]), `the older app's download: ${JSON.stringify(downloads)}`);
  check((await saves()).length === 0, 'an app without the file module was asked for it');
  // it is the log, not the page
  const file = path.join(out, downloads[0] ?? 'none');
  for (let i = 0; i < 50 && !written; i += 1) await sleep(100);
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  check(/ debug page http:\/\/127\.0\.0\.1:\d+\//.test(text) && !/<html/i.test(text), `the downloaded file is not the log: ${text.slice(0, 120)}`);
} catch (e) {
  failures.push(e.message);
} finally {
  await harness.close();
}
for (const p of harness.problems ?? []) if (!/127\.0\.0\.1:9|Failed to load resource|ERR_CONNECTION_REFUSED/.test(p)) failures.push(`page: ${p}`);
if (failures.length) { console.log(`FAIL\n${failures.join('\n')}\nfiles: ${out}`); process.exit(1); }
console.log('PASS');
