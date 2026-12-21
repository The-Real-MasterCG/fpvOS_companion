// A report to share (report/): the archive this page writes, what it takes
// out of the files, the sessions it chooses, and its readers of a receiver's
// card (kestrel-gnd's /api/logs and /logs/), of a folder, and of a unit over
// USB serial (fpvOS's REPORT_LIST and REPORT_READ) and SSH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipWrite, safeEntryName } from '../report/zip.js';
import { zipEntries, zipExtract } from '../archive.js';
import {
  Scrubber, serialTag, sessionsOf, planCardFiles, recordingsOf, logNumber, sessionLabel, settingsText, headerForReport, bundleName,
  buildBundle, isLogName, isFramesName, framesNameOf, DEFAULT_SESSIONS, MAX_BYTES, BUNDLE_FORMAT,
} from '../report/bundle.js';
import { listLogsHttp, cardLogsHttp, cardLogsFiles, sessionsInFiles, unitReportSerial, unitReportSsh, noLogsWhy, SSH_REPORT, screenshotHttp } from '../report/sources.js';
import { CMD } from '../transports/ascent.js';
import { parseConfig } from '../hud-config.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const unzip = async (bytes) => {
  const blob = new Blob([bytes]);
  const out = {};
  for (const e of await zipEntries(blob)) out[e.name] = { bytes: await zipExtract(blob, e), method: e.method };
  return out;
};

test('zip: what it writes, the page\'s own reader and unzip read back', async () => {
  const text = 'a line of a log, many times over\n'.repeat(4000);
  const noise = new Uint8Array(3000);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 197 + (i >> 3) * 31) & 0xff;
  const bytes = await zipWrite([
    { name: 'manifest.json', bytes: '{"a":1}\n' },
    { name: 'card/fpvOS_20261209_203737.log', bytes: enc.encode(text), mtime: new Date(Date.UTC(2026, 11, 9, 20, 37, 38)) },
    { name: 'unit/été.txt', bytes: 'é' },
    { name: 'noise.bin', bytes: noise },
    { name: 'empty.txt', bytes: new Uint8Array(0) },
  ]);
  const read = await unzip(bytes);
  assert.deepEqual(Object.keys(read), ['manifest.json', 'card/fpvOS_20261209_203737.log', 'unit/été.txt', 'noise.bin', 'empty.txt']);
  assert.equal(dec.decode(read['card/fpvOS_20261209_203737.log'].bytes), text);
  assert.equal(read['card/fpvOS_20261209_203737.log'].method, 8, 'a log is deflated');
  assert.ok(bytes.length < text.length / 10);
  assert.equal(read['manifest.json'].method, 0, 'a few bytes are stored');
  assert.deepEqual(read['noise.bin'].bytes, noise);
  assert.equal(read['empty.txt'].bytes.length, 0);
  assert.equal(dec.decode(read['unit/été.txt'].bytes), 'é');
  // stored when asked
  assert.equal((await unzip(await zipWrite([{ name: 'a.log', bytes: text }], { compress: false })))['a.log'].method, 0);
  // the system's unzip agrees, where there is one
  const dir = mkdtempSync(join(tmpdir(), 'fpvos-report-'));
  try {
    writeFileSync(join(dir, 'r.zip'), bytes);
    let listing = null;
    try { listing = execFileSync('unzip', ['-t', join(dir, 'r.zip')], { encoding: 'utf8' }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (listing !== null) {
      assert.match(listing, /No errors detected/);
      assert.match(listing, /card\/fpvOS_20261209_203737\.log\s+OK/);
      const shown = execFileSync('unzip', ['-p', join(dir, 'r.zip'), 'card/fpvOS_20261209_203737.log'], { encoding: 'utf8', maxBuffer: 1 << 24 });
      assert.equal(shown, text);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('zip: a name that leaves its folder, or given twice, is refused', async () => {
  for (const bad of ['', '/etc/passwd', '../x', 'a/../b', 'a//b', 'a/./b', 'a\\b', 'c:x', 'a\nb', 'x'.repeat(201), 'a/', 7]) {
    assert.equal(safeEntryName(bad), false, JSON.stringify(bad));
    await assert.rejects(zipWrite([{ name: bad, bytes: 'x' }]), /Not a name/);
  }
  for (const good of ['manifest.json', 'card/fpvOS_20261209_203737.frames.csv', 'unit/kestrel-gnd.previous.log']) assert.ok(safeEntryName(good));
  await assert.rejects(zipWrite([{ name: 'a.log', bytes: 'x' }, { name: 'A.LOG', bytes: 'y' }]), /Two files named/);
});

test('privacy: serial numbers and hardware addresses leave as a short hash', async () => {
  const tag = await serialTag('A1B2C3D4E5F6');
  assert.match(tag, /^sn-[0-9a-f]{10}$/);
  assert.equal(await serialTag('a1b2c3d4e5f6'), tag, 'the same number, the same hash');
  assert.notEqual(await serialTag('A1B2C3D4E5F7'), tag);
  assert.equal(await serialTag(''), '');
  assert.equal(await serialTag('00000000'), '');
  const s = new Scrubber();
  await s.add('A1B2C3D4E5F6');
  const text = [
    'connected: fpvOS 2026.12.alpha10 (hw vrx_pro, sn A1B2C3D4E5F6)',
    'unit: name "fpvOS updater", sn "A1B2C3D4E5F6", status 0',
    'g1 1d6b:0104 serial=a1b2c3d4e5f6 udc=musb',
    'other serial=ZX81ZX81ZX and serialnumber: QWERTY12345 and "serial": "JSON123456"',
    '    link/ether 02:1A:2b:3c:4d:5e brd ff:ff:ff:ff:ff:ff',
    'usb0 HWaddr 02-1a-2b-3c-4d-5e and 00:00:00:00:00:00',
    'RADIO SERIAL INFO] at SERIAL > Receiving, time 12:34:56, sn ok, serial port ttyGS0, home=120m@40',
  ].join('\n');
  const out = await s.text(text);
  assert.ok(!/a1b2c3d4e5f6/i.test(out), out);
  assert.ok(!/ZX81ZX81ZX|QWERTY12345|JSON123456/.test(out), out);
  assert.ok(!/02[:-]1a[:-]2b/i.test(out), out);
  assert.equal(out.split(tag).length - 1, 3, 'the unit\'s serial, wherever it was');
  const lines = out.split('\n');
  assert.equal(lines[0], `connected: fpvOS 2026.12.alpha10 (hw vrx_pro, sn ${tag})`);
  assert.equal(lines[2], `g1 1d6b:0104 serial=${tag} udc=musb`);
  assert.match(lines[3], /^other serial=sn-[0-9a-f]{10} and serialnumber: sn-[0-9a-f]{10} and "serial": "sn-[0-9a-f]{10}"$/);
  const mac = /link\/ether (mac-[0-9a-f]{10}) brd ff:ff:ff:ff:ff:ff/.exec(lines[4])?.[1];
  assert.ok(mac, lines[4]);
  assert.equal(lines[5], `usb0 HWaddr ${mac} and 00:00:00:00:00:00`, 'the same address, written either way');
  assert.equal(lines[6], text.split('\n')[6], 'words of a log are left alone');
  assert.deepEqual(s.counts, { serial: 6, mac: 2 });
  // again: what is already a hash stays
  assert.equal(await s.text(out), out);
  // a file with nothing to take out comes back as it is, byte for byte: not UTF-8 included
  const raw = new Uint8Array(70000);
  for (let i = 0; i < raw.length; i++) raw[i] = i & 0xff;
  assert.equal(await s.bytes(raw), raw);
  const mixed = new Uint8Array([0xff, 0xfe, ...enc.encode(' sn "A1B2C3D4E5F6" '), 0x80, 0x00, 0xc3]);
  const cleaned = await s.bytes(mixed);
  assert.deepEqual([...cleaned.subarray(0, 2), ...cleaned.subarray(-3)], [0xff, 0xfe, 0x80, 0x00, 0xc3]);
  assert.equal(dec.decode(cleaned.subarray(2, -3)), ` sn "${tag}" `);
  // fpvOS's board name, where stock has a serial number: every unit's of the kind, kept to read
  assert.equal(await serialTag('fpvos-ar9311'), 'fpvos-ar9311');
  const f = new Scrubber();
  await f.add('fpvos-ascent-vrx-pro');
  const fpvos = 'connected: fpvOS (hw vrx_pro, sn fpvos-ascent-vrx-pro)\ng1 1d6b:0104 serial=fpvos-ascent-vrx-pro udc=musb\n';
  assert.equal(await f.text(fpvos), fpvos);
  assert.deepEqual(f.counts, { serial: 0, mac: 0 });
  // a serial too short to tell from a word is not looked for
  const t = new Scrubber();
  await t.add('1234');
  assert.equal(await t.text('fps 1234 frames'), 'fps 1234 frames');
});

test('sessions: the newest first by their number on the card, the budget kept', () => {
  assert.ok(isLogName('fpvOS_20261209_203737.log') && isLogName('fpvOS_20261209_203737_2.log'));
  for (const bad of ['sd.log', 'fpvOS_20261209_203737.mp4', 'fpvOS_20261209_203737.frames.csv', 'kestrel-gnd.log', '../fpvOS_20261209_203737.log', 'fpvOS_2026.log']) assert.equal(isLogName(bad), false, bad);
  assert.ok(isFramesName('fpvOS_20261209_203737.frames.csv'));
  assert.equal(framesNameOf('fpvOS_20261209_203737_2.log'), 'fpvOS_20261209_203737_2.frames.csv');
  assert.equal(logNumber(enc.encode('sd-log: log #27 on this card\nsd-log: this log')), 27);
  assert.equal(logNumber('display: screen'), 0);
  assert.equal(sessionLabel('fpvOS_20261209_203737.log'), '2026-12-09 20:37:37');
  const sessions = sessionsOf([
    { name: 'fpvOS_20261201_100000.log', size: 10, mtime: 5, number: 0 },                   // an older kestrel-gnd: no number
    { name: 'fpvOS_20261209_175137.log', size: 200, mtime: 1765302697, number: 7, frames: 3000 },
    { name: 'fpvOS_20170804_090000.log', size: 300, mtime: 1501837200, number: 9, frames: 0, current: true },   // the clock was wrong: still the newest
    { name: 'fpvOS_20261209_101010.log', size: 100, number: 8, frames: 50 },
    { name: 'sd.log', size: 1 }, { name: 'fpvOS_20261209_175137.mp4', size: 1 }, { name: 'fpvOS_20261210_000000.log', size: -1 }, null,
  ]);
  assert.deepEqual(sessions.map((s) => s.name), ['fpvOS_20170804_090000.log', 'fpvOS_20261209_101010.log', 'fpvOS_20261209_175137.log', 'fpvOS_20261201_100000.log']);
  assert.deepEqual(sessions[0], { name: 'fpvOS_20170804_090000.log', size: 300, mtime: 1501837200, number: 9, frames: 0, current: true });
  assert.equal(DEFAULT_SESSIONS, 3);
  assert.equal(MAX_BYTES, 50 << 20);
  const all = planCardFiles(sessions);
  assert.deepEqual(all.take.map((t) => t.name), ['fpvOS_20170804_090000.log', 'fpvOS_20261209_101010.log', 'fpvOS_20261209_175137.log', 'fpvOS_20261201_100000.log',
    'fpvOS_20261209_101010.frames.csv', 'fpvOS_20261209_175137.frames.csv']);
  assert.equal(all.bytes, 3660);
  assert.deepEqual(all.left, []);
  // every log before any frames; the frames that fit, the newest session's first
  const tight = planCardFiles(sessions, 700);
  assert.deepEqual(tight.take.map((t) => t.name), ['fpvOS_20170804_090000.log', 'fpvOS_20261209_101010.log', 'fpvOS_20261209_175137.log', 'fpvOS_20261201_100000.log', 'fpvOS_20261209_101010.frames.csv']);
  assert.deepEqual(tight.left.map((l) => l.name), ['fpvOS_20261209_175137.frames.csv']);
  assert.match(tight.left[0].why, /under 0 MB|under/);
  assert.equal(tight.bytes, 660);
  assert.deepEqual(planCardFiles(sessions, 350).take.map((t) => t.name), ['fpvOS_20170804_090000.log', 'fpvOS_20261201_100000.log']);
});

test('a session\'s recordings: started in it, ended before its log did', () => {
  const sessions = sessionsOf([
    { name: 'fpvOS_20261209_100000.log', size: 1, number: 1, mtime: 1000 },
    { name: 'fpvOS_20261209_140000.log', size: 1, number: 2, mtime: 5000 },
    { name: 'fpvOS_20261210_090000.log', size: 1, number: 3, mtime: 0 },
  ]);
  const recs = [
    { name: 'fpvOS_20261209_095900.mp4', mtime: 900 },     // before the first session
    { name: 'fpvOS_20261209_100500.mp4', mtime: 950 },
    { name: 'fpvOS_20261209_120000.mp4', mtime: 4000 },    // in the first's hours, written long after its log ended: another run, Debug off
    { name: 'fpvOS_20261209_141500.mp4', mtime: 5100 },    // within two minutes of the log's last line
    { name: 'fpvOS_20261209_150000-hud.mp4', mtime: 4500 },
    { name: 'fpvOS_20261210_093000.mp4', mtime: 99999 },
    { name: 'holiday.mp4', mtime: 1 },
  ];
  const of = (i) => recordingsOf(sessions.find((s) => s.number === i), sessions, recs).map((r) => r.name);
  assert.deepEqual(of(1), ['fpvOS_20261209_100500.mp4']);
  assert.deepEqual(of(2), ['fpvOS_20261209_141500.mp4', 'fpvOS_20261209_150000-hud.mp4']);
  assert.deepEqual(of(3), ['fpvOS_20261210_093000.mp4']);
});

test('settings and a recording\'s header: only what this page knows of them', () => {
  const config = parseConfig('format: 1\ncanopy_left_big: voltage\nwifi_password: hunter2\nhud_height: 4\nfields.figure: voltage,speed\nbind_phrase: secret words\n');
  const text = settingsText(config);
  assert.equal(text, 'format: 1\ncanopy_left_big: voltage\nhud_height: 4\n');
  assert.ok(!/hunter2|secret|wifi|bind/.test(text), text);
  assert.equal(settingsText(null), '');
  assert.equal(settingsText({ format: 1, values: { ok_key: 'fine', 'bad key': 'x', other: 'two words', nested: { a: 1 } } }), 'format: 1\nok_key: fine\n');
  assert.deepEqual(headerForReport({ format: 'fpvos.recording', build: 'd599d932', receiver: { board: 'vrx_pro' }, pilot: 'someone', home: [48.1, 2.3], tracks: {} }),
    { format: 'fpvos.recording', build: 'd599d932', receiver: { board: 'vrx_pro' } });
  assert.equal(headerForReport(null), null);
  assert.equal(headerForReport({ pilot: 'x' }), null);
});

test('the bundle: a manifest that says what is in it, what is not, and nobody\'s serial', async () => {
  const now = new Date(Date.UTC(2026, 11, 20, 9, 8, 7));
  assert.equal(bundleName('Caddx Ascent VRX Pro', now), 'fpvOS-logs-caddx-ascent-vrx-pro-20261220-090807Z.zip');
  assert.equal(bundleName('', now), 'fpvOS-logs-unit-20261220-090807Z.zip');
  const sessions = sessionsOf([{ name: 'fpvOS_20261209_203737.log', size: 60, mtime: 1765312700, number: 27, frames: 12, current: true },
    { name: 'fpvOS_20261208_101010.log', size: 5, mtime: 1765188610, number: 26 }]);
  sessions[0].recordings = [{ name: 'fpvOS_20261209_204000.mp4', size: 1000, mtime: 1765312600, duration: 61,
    header: { format: 'fpvos.recording', build: 'd599d932', receiver: { board: 'vrx_pro', serial: 'SN0000123456' } } }];
  const log = enc.encode('sd-log: log #27 on this card\nusb: serial=SN0000123456\nlink ok\n');
  const frames = enc.encode('t_us,frame\n1,2\n');
  const bundle = await buildBundle({
    now, unitName: 'Caddx Ascent VRX Pro',
    unit: { name: 'fpvOS updater', firmware: 'f'.repeat(64), sdk: '2026.12.alpha10', hardware: 'vrx_pro', serial: 'SN0000123456', detail: 'normal mode', model: 'Caddx Ascent VRX Pro', cpuTemp: 51 },
    page: { url: 'https://gehee.github.io/fpvOS_companion/', revision: 'a'.repeat(40), userAgent: 'test' },
    files: [
      { path: 'companion.log', bytes: '09:00:00.000 info  connected: fpvOS (hw vrx_pro, sn SN0000123456)\n', from: 'this page\'s log' },
      { path: 'card/fpvOS_20261209_203737.log', bytes: log, from: 'the receiver\'s card, over its USB network', mtime: 1765312700, number: 27, current: true },
      { path: 'card/fpvOS_20261209_203737.frames.csv', bytes: frames, from: 'the receiver\'s card, over its USB network', mtime: 1765312700 },
    ],
    missing: [{ what: 'unit/dmesg.txt', why: 'The unit did not answer REPORT_READ.' }],
    card: { source: 'the receiver\'s card, over its USB network', card: true, debug: true, sessions, chosen: ['fpvOS_20261209_203737.log'] },
  });
  assert.equal(bundle.name, 'fpvOS-logs-caddx-ascent-vrx-pro-20261220-090807Z.zip');
  const read = await unzip(bundle.bytes);
  assert.deepEqual(Object.keys(read), ['manifest.json', 'companion.log', 'card/fpvOS_20261209_203737.log', 'card/fpvOS_20261209_203737.frames.csv']);
  const tag = await serialTag('SN0000123456');
  for (const [name, f] of Object.entries(read)) assert.ok(!/SN0000123456/i.test(dec.decode(f.bytes)), `${name} holds the serial number`);
  assert.equal(dec.decode(read['card/fpvOS_20261209_203737.log'].bytes), `sd-log: log #27 on this card\nusb: serial=${tag}\nlink ok\n`);
  assert.deepEqual(read['card/fpvOS_20261209_203737.frames.csv'].bytes, frames);
  const m = JSON.parse(dec.decode(read['manifest.json'].bytes));
  assert.deepEqual(m, bundle.manifest);
  assert.equal(m.format, BUNDLE_FORMAT);
  assert.equal(m.saved, '2026-12-20T09:08:07Z');
  assert.deepEqual(m.page, { url: 'https://gehee.github.io/fpvOS_companion/', revision: 'a'.repeat(40), userAgent: 'test' });
  assert.deepEqual(m.unit, { name: 'Caddx Ascent VRX Pro', updater: 'fpvOS updater', firmware: 'f'.repeat(64), sdk: '2026.12.alpha10', hardware: 'vrx_pro',
    model: 'Caddx Ascent VRX Pro', detail: 'normal mode', serial: tag });
  assert.deepEqual(m.files.map((f) => f.path), ['companion.log', 'card/fpvOS_20261209_203737.log', 'card/fpvOS_20261209_203737.frames.csv']);
  const logged = m.files[1];
  assert.equal(logged.size, read['card/fpvOS_20261209_203737.log'].bytes.length);
  assert.match(logged.crc32, /^[0-9a-f]{8}$/);
  assert.equal(logged.mtime, new Date(1765312700000).toISOString().replace('.000Z', 'Z'));
  assert.equal(logged.number, 27);
  assert.equal(logged.current, true);
  assert.match(logged.changed, /replaced/);
  assert.equal(m.files[2].changed, undefined);
  assert.deepEqual(m.missing, [{ what: 'unit/dmesg.txt', why: 'The unit did not answer REPORT_READ.' }]);
  assert.equal(m.card.debug, true);
  assert.deepEqual(m.card.sessions.map((s) => [s.name, s.number, s.taken, s.current]), [['fpvOS_20261209_203737.log', 27, true, true], ['fpvOS_20261208_101010.log', 26, false, false]]);
  assert.deepEqual(m.card.sessions[0].recordings[0].header.receiver, { board: 'vrx_pro', serial: tag });
  assert.deepEqual(m.privacy.replaced, { serial: 3, mac: 0 });
  assert.match(m.privacy.recordings, /not included/);
  // asked not to: as they are
  const plain = await buildBundle({ now, unit: { serial: 'SN0000123456' }, files: [{ path: 'companion.log', bytes: 'sn SN0000123456\n', from: 'x' }], scrub: false });
  assert.equal(plain.manifest.unit.serial, 'SN0000123456');
  assert.equal(dec.decode((await unzip(plain.bytes))['companion.log'].bytes), 'sn SN0000123456\n');
  // a unit the page saw before this one: its serial goes too, as the log writes it
  const earlier = await buildBundle({ now, unit: { serial: 'fpvos-ar9311' }, serials: ['STOCKUNIT0042', 'fpvos-ar9311'],
    files: [{ path: 'companion.log', bytes: 'connected: Ascent_G_Gnd (hw x, sn STOCKUNIT0042)\nconnected: fpvOS (hw y, sn fpvos-ar9311)\n', from: 'x' }] });
  assert.equal(dec.decode((await unzip(earlier.bytes))['companion.log'].bytes),
    `connected: Ascent_G_Gnd (hw x, sn ${await serialTag('STOCKUNIT0042')})\nconnected: fpvOS (hw y, sn fpvos-ar9311)\n`);
  assert.equal(earlier.manifest.unit.serial, 'fpvos-ar9311');
  // nothing but the page: still a report
  const bare = await buildBundle({ now, files: [{ path: 'companion.log', bytes: 'x\n', from: 'this page\'s log' }], missing: [{ what: 'the unit\'s own report', why: 'no unit' }] });
  assert.equal(bare.manifest.unit, null);
  assert.equal(bare.manifest.card, null);
  assert.equal(bare.name, 'fpvOS-logs-unit-20261220-090807Z.zip');
});

// ------------------------------------------------------- a receiver's card --
// kestrel-gnd's two routes (httpd/server.cpp): the list, and a log by ranges.
async function receiver({ card = true, debug = true, files = {}, numbers = {}, current = null, old = false, breakName = null } = {}) {
  const asked = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    asked.push(`${req.method} ${url.pathname}${req.headers.range ? ` ${req.headers.range}` : ''}`);
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (old || (url.pathname !== '/api/logs' && !url.pathname.startsWith('/logs/'))) { res.writeHead(404).end(); return; }
    if (url.pathname === '/api/logs') {
      const logs = Object.keys(files).filter((n) => n.endsWith('.log')).map((name) => ({ name, size: files[name].length, mtime: 1765312700, number: numbers[name] ?? 0,
        frames: files[name.replace(/\.log$/, '.frames.csv')]?.length ?? 0, current: name === current }));
      logs.push({ name: '../../etc/passwd', size: 4 }, { name: 'sd.log', size: 4 }, { name: 'fpvOS_x.log' });
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ card, debug, logs }));
      return;
    }
    const name = decodeURIComponent(url.pathname.slice(6)), body = files[name];
    if (!body || name === breakName) { res.writeHead(404).end(); return; }
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
    if (!m) { res.writeHead(200, { 'Content-Length': body.length }).end(body); return; }
    const part = body.subarray(Number(m[1]), Number(m[2]) + 1);
    res.writeHead(206, { 'Content-Length': part.length, 'Content-Range': `bytes ${m[1]}-${m[2]}/${body.length}` }).end(part);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { host: `http://127.0.0.1:${server.address().port}`, asked, close: () => new Promise((r) => server.close(r)) };
}
const quick = (file) => { file.giveUpMs = 300; file.waitMs = 20; file.stallMs = 500; };

test('a receiver\'s card over its USB network: the list, the chosen sessions, what could not be read', async () => {
  const big = new Uint8Array((1 << 20) + 4321);
  for (let i = 0; i < big.length; i++) big[i] = 32 + (i % 90);
  const files = {
    'fpvOS_20261209_203737.log': enc.encode('sd-log: log #27 on this card\nlink ok\n'),
    'fpvOS_20261209_203737.frames.csv': big,
    'fpvOS_20261208_101010.log': enc.encode('sd-log: log #26 on this card\n'),
    'fpvOS_20261208_101010.frames.csv': enc.encode('t_us,frame\n'),
    'fpvOS_20261207_090000.log': enc.encode('sd-log: log #25 on this card\n'),
  };
  const numbers = { 'fpvOS_20261209_203737.log': 27, 'fpvOS_20261208_101010.log': 26, 'fpvOS_20261207_090000.log': 25 };
  const r = await receiver({ files, numbers, current: 'fpvOS_20261209_203737.log', breakName: 'fpvOS_20261208_101010.frames.csv' });
  try {
    const listed = await listLogsHttp(r.host);
    assert.equal(listed.card, true);
    assert.equal(listed.debug, true);
    assert.deepEqual(listed.logs.map((l) => l.name).sort(), Object.keys(numbers).sort(), 'only the card\'s logs, whatever else the list names');
    assert.deepEqual(listed.logs.find((l) => l.name === 'fpvOS_20261209_203737.log'),
      { name: 'fpvOS_20261209_203737.log', size: 37, mtime: 1765312700, number: 27, frames: big.length, current: true });
    const progress = [];
    const got = await cardLogsHttp(r.host, ['fpvOS_20261209_203737.log', 'fpvOS_20261208_101010.log', 'fpvOS_20261201_000000.log'],
      { onProgress: (p) => progress.push(p), tune: quick });
    assert.deepEqual(got.files.map((f) => f.path), ['card/fpvOS_20261209_203737.log', 'card/fpvOS_20261208_101010.log', 'card/fpvOS_20261209_203737.frames.csv']);
    assert.deepEqual(got.files[2].bytes, big, 'read by pieces, whole');
    assert.deepEqual(got.files[0].bytes, files['fpvOS_20261209_203737.log']);
    assert.equal(got.files[0].number, 27);
    assert.equal(got.files[0].current, true);
    assert.equal(got.files[0].mtime, 1765312700);
    assert.deepEqual(got.missing.map((m) => m.what), ['card/fpvOS_20261201_000000.log', 'card/fpvOS_20261208_101010.frames.csv']);
    assert.match(got.missing[0].why, /not on the card any more/);
    assert.match(got.missing[1].why, /404/);
    assert.deepEqual(got.card.chosen, ['fpvOS_20261209_203737.log', 'fpvOS_20261208_101010.log']);
    assert.equal(got.card.sessions.length, 3);
    assert.equal(progress.at(-1).done, progress.at(-1).total);
    assert.ok(progress.some((p) => p.done > 0 && p.done < p.total));
    assert.ok(r.asked.every((a) => /^GET \/(api\/logs|logs\/fpvOS_[0-9_]+\.(log|frames\.csv))( bytes=\d+-\d+)?$/.test(a)), r.asked.join('\n'));
    assert.ok(r.asked.includes('GET /logs/fpvOS_20261209_203737.frames.csv bytes=0-1048575'));
    // a budget: the logs, and the frames left out, said
    const small = await cardLogsHttp(r.host, ['fpvOS_20261209_203737.log'], { budget: 1000, tune: quick });
    assert.deepEqual(small.files.map((f) => f.path), ['card/fpvOS_20261209_203737.log']);
    assert.deepEqual(small.missing.map((m) => m.what), ['card/fpvOS_20261209_203737.frames.csv']);
    // canceled: no half report
    const ctl = new AbortController();
    await assert.rejects(cardLogsHttp(r.host, ['fpvOS_20261209_203737.log'], { signal: ctl.signal, tune: quick, onProgress: () => ctl.abort() }), /Canceled/);
  } finally { await r.close(); }
});

test('a receiver with no log to give: no card, Debug off, an older fpvOS, nobody there', async () => {
  for (const [options, why] of [[{ card: false }, /no card in it/], [{ debug: false }, /only while SYSTEM > Debug is on/], [{}, /No log on the card yet/]]) {
    const r = await receiver(options);
    try {
      const got = await cardLogsHttp(r.host, []);
      assert.deepEqual(got.files, []);
      assert.equal(got.missing.length, 1);
      assert.match(got.missing[0].why, why);
      assert.match(got.missing[0].why, /save again/);
      assert.equal(got.card.card, options.card !== false);
    } finally { await r.close(); }
  }
  const old = await receiver({ old: true });
  try {
    assert.deepEqual(await listLogsHttp(old.host), { old: true, host: old.host });
    const got = await cardLogsHttp(old.host, ['fpvOS_20261209_203737.log']);
    assert.equal(got.card, null);
    assert.match(got.missing[0].why, /older than the one that gives its logs/);
    assert.match(noLogsWhy({ old: true }), /update it, or put its card in this computer/);
  } finally { await old.close(); }
  assert.equal(await listLogsHttp('http://127.0.0.1:9', { timeoutMs: 500 }), null);
  const gone = await cardLogsHttp('http://127.0.0.1:9', ['fpvOS_20261209_203737.log'], { timeoutMs: 500 });
  assert.match(gone.missing[0].why, /did not answer/);
});

test('a folder: the card in this computer', async () => {
  const file = (name, text, lastModified = 1765312700000) => new File([text], name, { lastModified });
  const files = [
    file('fpvOS_20261209_203737.log', 'sd-log: log #27 on this card\nlink ok\n'),
    file('fpvOS_20261209_203737.frames.csv', 't_us,frame\n1,2\n'),
    file('fpvOS_20261208_101010.log', 'no number here\n'),
    file('fpvOS_20261209_204000.mp4', 'video'), file('notes.log', 'x'), file('fpvOS_20261209_204000.mp4.telemetry.jsonl', '{}'),
  ];
  const sessions = await sessionsInFiles(files);
  assert.deepEqual(sessions.map((s) => [s.name, s.number, s.size, s.frames]), [['fpvOS_20261209_203737.log', 27, 37, 15], ['fpvOS_20261208_101010.log', 0, 15, 0]]);
  assert.equal(sessions[0].mtime, 1765312700);
  const got = await cardLogsFiles(sessions, ['fpvOS_20261209_203737.log'], { folder: 'DCIM' });
  assert.deepEqual(got.files.map((f) => [f.path, dec.decode(f.bytes)]), [['card/fpvOS_20261209_203737.log', 'sd-log: log #27 on this card\nlink ok\n'],
    ['card/fpvOS_20261209_203737.frames.csv', 't_us,frame\n1,2\n']]);
  assert.deepEqual(got.missing, []);
  assert.equal(got.card.source, 'a folder on this computer (DCIM)');
  assert.deepEqual(got.card.chosen, ['fpvOS_20261209_203737.log']);
  assert.ok(got.card.sessions.every((s) => !('file' in s)), 'no File in what the manifest is made from');
  JSON.stringify(got.card);
  assert.deepEqual(await sessionsInFiles([file('fpvOS_20261209_204000.mp4', 'v')]), []);
  assert.match((await cardLogsFiles([], [])).missing[0].why, /only while SYSTEM > Debug is on/);
});

// ------------------------------------------------------ the unit, by serial --
// fpvOS's receiver.c, as far as these two commands go.
function updater(files, { old = false, failRead = null, dropAfter = Infinity } = {}) {
  const asked = [];
  let reads = 0;
  const answer = (status, body) => {
    const b = typeof body === 'string' ? enc.encode(body) : body, p = new Uint8Array(4 + b.length);
    new DataView(p.buffer).setInt32(0, status, true);
    p.set(b, 4);
    return { payload: p };
  };
  const ack = (status, text) => { const b = new Uint8Array(64); b.set(enc.encode(text)); return answer(status, b); };
  return {
    asked,
    async request(cmd, payload = new Uint8Array(0), options) {
      asked.push({ cmd, payload, options });
      if (old) return ack(-1, 'invalid command or state');
      if (cmd === CMD.REPORT_LIST) {
        assert.equal(payload.length, 0);
        return answer(0, Object.entries(files).map(([name, b]) => `${name}\t${b.length}\n`).join('') + 'bad name\t3\n../x\t3\nnot-a-number\tx\n');
      }
      assert.equal(cmd, CMD.REPORT_READ);
      if (++reads > dropAfter) { const e = new Error('The unit did not answer REPORT_READ.'); e.name = 'TimeoutError'; throw e; }
      const v = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const offset = v.getUint32(0, true) + v.getUint32(4, true) * 2 ** 32, length = v.getUint32(8, true);
      assert.equal(payload.at(-1), 0, 'the name ends with a NUL');
      const name = dec.decode(payload.subarray(12, -1));
      if (length < 1 || length > 60 * 1024) return ack(-1, 'invalid read');
      if (!(name in files) || name === failRead) return ack(-1, 'no such report file');
      return answer(0, files[name].subarray(offset, offset + length));
    },
  };
}

test('a unit\'s report over USB serial: listed, read by pieces, what failed said', async () => {
  assert.equal(CMD.REPORT_LIST, 207);
  assert.equal(CMD.REPORT_READ, 208);
  const log = new Uint8Array(150000);
  for (let i = 0; i < log.length; i++) log[i] = 48 + (i % 43);
  const files = { 'kestrel-gnd.log': log, 'kestrel-gnd.previous.log': enc.encode('the run before\n'), 'empty.log': new Uint8Array(0),
    'diag.txt': enc.encode('===== fpvos-diag =====\n'), 'dmesg.txt': new Uint8Array(60 * 1024).fill(46) };
  const session = updater(files, { failRead: 'kestrel-gnd.previous.log' });
  const progress = [];
  const got = await unitReportSerial(session, { onProgress: (p) => progress.push(p) });
  assert.equal(got.old, false);
  assert.deepEqual(got.files.map((f) => [f.path, f.bytes.length]), [['unit/kestrel-gnd.log', 150000], ['unit/empty.log', 0], ['unit/diag.txt', 23], ['unit/dmesg.txt', 61440]]);
  assert.deepEqual(got.files[0].bytes, log);
  assert.deepEqual(got.missing, [{ what: 'unit/kestrel-gnd.previous.log', why: 'no such report file' }]);
  assert.equal(session.asked[0].cmd, CMD.REPORT_LIST);
  assert.equal(session.asked[0].options.retryMs, 0, 'the list is asked once: the unit makes its report then');
  assert.ok(session.asked[0].options.timeoutMs >= 45000, 'fpvos-diag and dmesg get 20 s each on the unit');
  // 150000 bytes: three pieces; a file of exactly one piece is asked once more, for its end
  const reads = session.asked.filter((a) => a.cmd === CMD.REPORT_READ).map((a) => dec.decode(a.payload.subarray(12, -1)));
  assert.deepEqual(reads, ['kestrel-gnd.log', 'kestrel-gnd.log', 'kestrel-gnd.log', 'kestrel-gnd.previous.log', 'empty.log', 'diag.txt', 'dmesg.txt', 'dmesg.txt']);
  assert.ok(progress.length >= 6);
  assert.ok(progress.every((p) => p.done <= p.total));

  // an fpvOS before these commands: said, and nothing else asked of it
  const before = updater(files, { old: true });
  const none = await unitReportSerial(before);
  assert.equal(none.old, true);
  assert.deepEqual(none.files, []);
  assert.match(none.missing[0].why, /older than the one that gives its report/);
  assert.equal(before.asked.length, 1);

  // the unit unplugged in the middle: what was read is kept, the rest not waited for
  const cut = updater(files, { dropAfter: 3 });
  const part = await unitReportSerial(cut);
  assert.deepEqual(part.files.map((f) => f.path), ['unit/kestrel-gnd.log']);
  assert.deepEqual(part.missing.map((m) => m.what), ['unit/kestrel-gnd.previous.log', 'unit/empty.log', 'unit/diag.txt', 'unit/dmesg.txt']);
  assert.match(part.missing[1].why, /stopped answering/);
  assert.equal(cut.asked.filter((a) => a.cmd === CMD.REPORT_READ).length, 4);

  // canceled
  const ctl = new AbortController();
  await assert.rejects(unitReportSerial(updater(files), { signal: ctl.signal, onProgress: () => ctl.abort() }), /Canceled/);
});

test('a unit\'s report over SSH: fixed commands, to a unit that says it is fpvOS', async () => {
  const commands = [];
  const ssh = (answers) => ({ async exec({ system, user, password, command }) {
    assert.deepEqual(system.host, [192, 168, 2, 1]);
    assert.equal(system.port, 22);
    assert.equal(user, 'root');
    assert.equal(password, 'root');
    commands.push(command);
    return answers(command);
  } });
  const air = ssh((c) => (/fpvos-version/.test(c) ? { exitStatus: 0, text: '2026.12.alpha10\n' }
    : /^fpvos-diag/.test(c) ? { exitStatus: 0, text: '===== fpvos-diag =====\n' }
    : /^dmesg/.test(c) ? { exitStatus: 0, text: '[0.0] Booting\n' }
    : /kestrel-air\/current/.test(c) ? { exitStatus: 0, text: 'air: linked\n' }
    : /kestrel-air\/previous/.test(c) ? (() => { throw new Error('the unit closed the connection'); })()
    : { exitStatus: 3, text: '' }));
  const got = await unitReportSsh(air, [192, 168, 2, 1]);
  assert.deepEqual(got.files.map((f) => [f.path, f.bytes]), [['unit/diag.txt', '===== fpvos-diag =====\n'], ['unit/dmesg.txt', '[0.0] Booting\n'], ['unit/kestrel-air.log', 'air: linked\n']]);
  assert.match(got.files[0].from, /SSH \(192\.168\.2\.1\)/);
  assert.deepEqual(got.missing, [{ what: 'unit/kestrel-air.previous.log', why: 'the unit closed the connection' }]);
  assert.equal(commands.length, 1 + SSH_REPORT.length);
  // every command is the page's own, whole
  assert.deepEqual(commands.slice(1), SSH_REPORT.map((i) => i.command));
  for (const c of commands) assert.ok(!/[`]|\$\(|rm |>[^&]|mount|dd |reboot|flash/.test(c.replace(/2>&1|2>\/dev\/null/g, '')), c);
  // not fpvOS there (stock's SSH, another device): nothing else is asked
  commands.length = 0;
  const stock = await unitReportSsh(ssh(() => ({ exitStatus: 4, text: '' })), [192, 168, 2, 1]);
  assert.deepEqual(stock.files, []);
  assert.match(stock.missing[0].why, /did not say it is fpvOS/);
  assert.equal(commands.length, 1);
  // nobody there
  commands.length = 0;
  const none = await unitReportSsh(ssh(() => { throw new Error('{"notReached":true}'); }), [192, 168, 2, 1]);
  assert.match(none.missing[0].why, /not read over SSH at 192\.168\.2\.1/);
  assert.equal(commands.length, 1);
});

// A receiver's /api/screenshot, its answers in turn (the last one again).
async function screens(answers) {
  const seen = [];
  let i = 0;
  const server = createServer((req, res) => {
    seen.push(req.url);
    const a = answers[Math.min(i++, answers.length - 1)];
    res.writeHead(a.status, { 'Content-Type': a.type ?? 'text/plain' });
    res.end(a.body ?? '');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { host: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() };
}
// The first bytes of a JPEG, then something that reads as a serial number.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from('serial=STOCK12345678 02:1a:2b:3c:4d:5e'), 0xff, 0xd9]);

test('a screenshot of the receiver\'s screen: asked, made, read; busy, refused, older, absent', async () => {
  const quick = { waitMs: 10, busyMs: 10, timeoutMs: 3000 };
  // made after two asks, by the same id
  let rx = await screens([{ status: 202 }, { status: 202 }, { status: 200, type: 'image/jpeg', body: JPEG }]);
  const said = [];
  try {
    const got = await screenshotHttp(rx.host, { ...quick, onProgress: (p) => said.push(p.state) });
    assert.deepEqual([...got.bytes], [...JPEG]);
    assert.ok(got.at instanceof Date);
    assert.equal(rx.seen.length, 3);
    assert.ok(rx.seen.every((u) => u === rx.seen[0] && /^\/api\/screenshot\?t=[A-Za-z0-9_-]{1,32}$/.test(u)), rx.seen.join(' '));
    assert.deepEqual(said, ['making', 'making']);
  } finally { rx.close(); }
  // another one being made: waits for it
  rx = await screens([{ status: 503 }, { status: 202 }, { status: 200, type: 'image/jpeg', body: JPEG }]);
  try {
    assert.equal((await screenshotHttp(rx.host, quick)).bytes.length, JPEG.length);
  } finally { rx.close(); }
  // a receiver that makes none
  rx = await screens([{ status: 404, body: 'no screenshot on this receiver\n' }]);
  try { assert.deepEqual(await screenshotHttp(rx.host, quick), { old: true }); } finally { rx.close(); }
  // its reason
  rx = await screens([{ status: 202 }, { status: 500, body: 'no screen encoder\n' }]);
  try { await assert.rejects(screenshotHttp(rx.host, quick), /^Error: no screen encoder$/); } finally { rx.close(); }
  // not a picture
  rx = await screens([{ status: 200, type: 'text/html', body: '<html>' }]);
  try { await assert.rejects(screenshotHttp(rx.host, quick), /not a picture/); } finally { rx.close(); }
  // never made: in time, said so
  rx = await screens([{ status: 202 }]);
  try { await assert.rejects(screenshotHttp(rx.host, { ...quick, timeoutMs: 150 }), /did not make the picture in time/); } finally { rx.close(); }
  // canceled while it is made
  rx = await screens([{ status: 202 }]);
  try {
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 40);
    await assert.rejects(screenshotHttp(rx.host, { ...quick, waitMs: 1000, signal: ctl.signal }), /Canceled/);
  } finally { rx.close(); }
  // nobody there
  await assert.rejects(screenshotHttp('http://127.0.0.1:9', { ...quick, timeoutMs: 1000 }), /did not answer over its USB network/);
});

test('a screenshot in the report: as it was taken, stored, and said in the manifest', async () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const bundle = await buildBundle({ now, unit: { serial: 'STOCK12345678' },
    files: [{ path: 'companion.log', bytes: 'sn STOCK12345678\n', from: 'x' },
      { path: 'screen/screen-20261220-095959Z.jpg', bytes: new Uint8Array(JPEG), image: true, mtime: 1797760799, from: 'the receiver\'s screen' }] });
  const files = await unzip(bundle.bytes);
  assert.deepEqual([...files['screen/screen-20261220-095959Z.jpg'].bytes], [...JPEG], 'the picture\'s bytes, untouched');
  assert.doesNotMatch(dec.decode(files['companion.log'].bytes), /STOCK12345678/, 'the log is scrubbed all the same');
  const shot = bundle.manifest.files.find((f) => f.path.startsWith('screen/'));
  assert.equal(shot.changed, undefined);
  assert.equal(shot.image, undefined, 'the flag is not a fact for the manifest');
  assert.match(bundle.manifest.privacy.screenshots, /as taken/);
  // stored, not deflated: its local header says method 0
  const at = Buffer.from(bundle.bytes).indexOf(Buffer.from('screen/screen-20261220-095959Z.jpg'));
  assert.ok(at > 30);
  assert.equal(Buffer.from(bundle.bytes).readUInt16LE(at - 30 + 8), 0);
  // no screenshot: no word of them
  const none = await buildBundle({ now, files: [{ path: 'companion.log', bytes: 'x', from: 'x' }] });
  assert.equal(none.manifest.privacy.screenshots, undefined);
});
