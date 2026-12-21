// Where a report's files come from (bundle.js makes the archive):
//
//   a receiver's card, over its USB network   listLogsHttp, cardLogsHttp
//     (kestrel-gnd httpd/server.cpp: GET /api/logs, GET /logs/<name> by
//     ranges; read with the Gallery's HttpFile, export/receiver-http.js)
//   a folder: the card in this computer       cardLogsFiles
//   a unit's updater, over USB serial         unitReportSerial (fpvOS's
//     fpvos-update receiver.c: REPORT_LIST 207, REPORT_READ 208)
//   a unit's SSH, in the desktop app          unitReportSsh
//   a picture of a receiver's screen          screenshotHttp (kestrel-gnd
//     httpd/server.cpp: GET /api/screenshot?t=<id>, dvr/screenshot.hpp)
//
// Each resolves {files: [{path, bytes, from, ...facts}], missing: [{what, why}]}
// and never throws for a file it could not read: a report with what there is
// beats none, and the manifest says what is missing and why. A canceled
// signal does throw ('Canceled').
//
// No browser-only APIs: the page and the Node tests share it.

import { CMD } from '../transports/ascent.js';
import { HttpFile, DEFAULT_HOST, LIST_TIMEOUT_MS } from '../export/receiver-http.js';
import { sessionsOf, planCardFiles, framesNameOf, isLogName, isFramesName, logNumber, MAX_BYTES } from './bundle.js';

const canceled = (signal) => { if (signal?.aborted) throw new Error('Canceled'); };
const reason = (e) => String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 300);

// ------------------------------------------------------------- card logs --

// The card's logs: the ones kestrel-gnd keeps on the card while SYSTEM > Debug
// is on, each {name, size, mtime, number (on its card, 0 unknown), frames
// (its .frames.csv's bytes, 0 none), current (being written)}; card: false
// when the receiver has no card in it; debug: whether Debug is on now.
// null: no receiver there, or it does not let this page read it. {old: true}:
// a receiver whose kestrel-gnd has no such list yet (it answered 404).
export async function listLogsHttp(host = DEFAULT_HOST, { timeoutMs = LIST_TIMEOUT_MS } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let j;
  try {
    const r = await fetch(`${host}/api/logs`, { signal: ctl.signal, cache: 'no-store', credentials: 'omit' });
    if (r.status === 404) return { old: true, host };
    if (!r.ok) return null;
    j = await r.json();
  } catch { return null; } finally { clearTimeout(timer); }
  if (!Array.isArray(j?.logs)) return null;
  const logs = [];
  for (const l of j.logs) {
    if (typeof l?.name !== 'string' || !isLogName(l.name) || !Number.isFinite(l.size) || l.size < 0) continue;
    logs.push({ name: l.name, size: l.size, mtime: Number(l.mtime) || 0, number: Number.isInteger(l.number) ? l.number : 0,
      frames: Number.isFinite(l.frames) && l.frames > 0 ? l.frames : 0, current: !!l.current });
  }
  return { host, card: j.card !== false, debug: typeof j.debug === 'boolean' ? j.debug : null, logs };
}

// What to tell the tester when the receiver has no log to give.
export function noLogsWhy({ card, debug, old }) {
  if (old) return 'This receiver\'s fpvOS is older than the one that gives its logs over USB: update it, or put its card in this computer and open its folder.';
  if (card === false) return 'The receiver has no card in it: its logs are kept on the card. Put a card in, turn SYSTEM > Debug on, fly until the problem shows, then save again.';
  if (debug === false) return 'No log on the card: the receiver keeps one only while SYSTEM > Debug is on. Turn it on, fly until the problem shows, then save again.';
  return 'No log on the card yet. Leave SYSTEM > Debug on, fly until the problem shows, then save again.';
}

// ------------------------------------------------------------ screenshot --

// A picture of the receiver's screen, the video with the HUD and the menus
// over it, as a JPEG. kestrel-gnd makes it when its id is first asked (202:
// ask again in a second), keeps it a while, and makes one at a time (503).
// -> {bytes, at (a Date: when it came)}, or {old: true} from a receiver that
// makes none (404). Throws what went wrong, or 'Canceled'.
export const SHOT_TIMEOUT_MS = 20000;
const shotId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const pause = (ms, signal) => new Promise((done, fail) => {
  const t = setTimeout(done, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); fail(new Error('Canceled')); }, { once: true });
});
export async function screenshotHttp(host = DEFAULT_HOST, { signal = null, timeoutMs = SHOT_TIMEOUT_MS, waitMs = 1000, busyMs = 2000,
  id = shotId(), onProgress = () => {} } = {}) {
  const until = Date.now() + timeoutMs;
  const url = `${host}/api/screenshot?t=${encodeURIComponent(id)}`;
  let answered = false;
  for (;;) {
    canceled(signal);
    const left = until - Date.now();
    if (left <= 0) throw new Error(answered ? 'the receiver did not make the picture in time' : 'the receiver did not answer over its USB network');
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, left);
    let r, bytes = null, text = '';
    try {
      r = await fetch(url, { signal: ctl.signal, cache: 'no-store', credentials: 'omit' });
      if (r.status === 200) bytes = new Uint8Array(await r.arrayBuffer());
      else text = (await r.text()).trim();
    } catch (e) {
      canceled(signal);
      if (Date.now() >= until) continue;
      throw new Error(answered ? `the picture could not be read: ${reason(e)}` : 'the receiver did not answer over its USB network');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
    answered = true;
    if (r.status === 200) {
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('the receiver\'s answer is not a picture');
      return { bytes, at: new Date() };
    }
    if (r.status === 404) return { old: true };
    if (r.status === 202) { onProgress({ state: 'making' }); await pause(waitMs, signal); continue; }
    if (r.status === 503) { onProgress({ state: 'busy' }); await pause(busyMs, signal); continue; }
    throw new Error(text || `the receiver answered ${r.status}`);
  }
}

// The chosen sessions' logs and frames, read from the receiver.
//   chosen: the sessions' log names; the list is read again first, so the log
//   being written is whole up to now (kestrel-gnd puts it on the card when asked).
export async function cardLogsHttp(host, chosen, { signal = null, onProgress = () => {}, log = () => {}, budget = MAX_BYTES,
  timeoutMs = LIST_TIMEOUT_MS, tune = null } = {}) {
  const files = [], missing = [];
  const listed = await listLogsHttp(host, { timeoutMs });
  canceled(signal);
  if (!listed || listed.old) {
    missing.push({ what: 'the receiver\'s card logs', why: listed?.old ? noLogsWhy({ old: true }) : 'the receiver did not answer over its USB network' });
    return { files, missing, card: null };
  }
  const sessions = sessionsOf(listed.logs);
  const wanted = sessions.filter((s) => chosen.includes(s.name));
  for (const name of chosen) if (!wanted.some((s) => s.name === name)) missing.push({ what: `card/${name}`, why: 'not on the card any more' });
  if (!sessions.length) missing.push({ what: 'the receiver\'s card logs', why: noLogsWhy(listed) });
  const plan = planCardFiles(wanted, budget);
  for (const l of plan.left) missing.push({ what: `card/${l.name}`, why: l.why });
  let done = 0;
  for (const f of plan.take) {
    canceled(signal);
    const s = sessions.find((x) => x.name === f.session);
    // (the Gallery's reader of a card's file, pointed at the logs' route)
    const file = new HttpFile(host, { name: f.name, size: f.size, mtime: s.mtime });
    file.url = `${host}/logs/${encodeURIComponent(f.name)}`;
    tune?.(file);
    file.log = (m) => log(m, 'debug');
    try {
      // by pieces, so the progress moves and a cancel is quick
      const out = new Uint8Array(f.size);
      for (let at = 0; at < f.size;) {
        const piece = await file.read(at, Math.min(1 << 20, f.size - at), { signal });
        if (!piece.length) throw new Error('nothing came');
        out.set(piece, at);
        at += piece.length;
        onProgress({ done: done + at, total: plan.bytes, name: f.name });
      }
      files.push({ path: `card/${f.name}`, bytes: out, from: 'the receiver\'s card, over its USB network', mtime: s.mtime,
        ...(isLogName(f.name) ? { number: s.number, current: s.current } : {}) });
    } catch (e) {
      if (signal?.aborted) throw new Error('Canceled');
      missing.push({ what: `card/${f.name}`, why: reason(e) });
      log(`${f.name} was not read for the report: ${reason(e)}`, 'warn');
    }
    done += f.size;
    onProgress({ done, total: plan.bytes, name: f.name });
  }
  return { files, missing, card: { source: 'the receiver\'s card, over its USB network', card: listed.card, debug: listed.debug, sessions,
    chosen: wanted.map((s) => s.name) } };
}

// The logs among a folder's files (the card in this computer, or a copy):
// [{name, size, mtime, number, frames, current: false, file, framesFile}], the newest first.
export async function sessionsInFiles(files) {
  const byName = new Map();
  for (const f of files ?? []) if (isLogName(f.name) || isFramesName(f.name)) byName.set(f.name, f);
  const logs = [];
  for (const [name, f] of byName) {
    if (!isLogName(name)) continue;
    let number = 0;
    try { number = logNumber(new Uint8Array(await f.slice(0, 64).arrayBuffer())); } catch { /* unreadable: no number */ }
    const frames = byName.get(framesNameOf(name));
    logs.push({ name, size: f.size, mtime: Math.floor((f.lastModified || 0) / 1000), number, frames: frames?.size ?? 0, current: false });
  }
  return sessionsOf(logs).map((s) => ({ ...s, file: byName.get(s.name), framesFile: byName.get(framesNameOf(s.name)) ?? null }));
}

export async function cardLogsFiles(sessions, chosen, { signal = null, onProgress = () => {}, budget = MAX_BYTES, folder = '' } = {}) {
  const files = [], missing = [];
  const wanted = sessions.filter((s) => chosen.includes(s.name));
  const plan = planCardFiles(wanted, budget);
  for (const l of plan.left) missing.push({ what: `card/${l.name}`, why: l.why });
  if (!sessions.length) missing.push({ what: 'the card\'s logs', why: 'no fpvOS_<date>_<time>.log in the folder: the receiver keeps one only while SYSTEM > Debug is on' });
  let done = 0;
  for (const f of plan.take) {
    canceled(signal);
    const s = wanted.find((x) => x.name === f.session);
    const blob = isLogName(f.name) ? s.file : s.framesFile;
    try {
      files.push({ path: `card/${f.name}`, bytes: new Uint8Array(await blob.arrayBuffer()), from: 'a folder on this computer', mtime: s.mtime,
        ...(isLogName(f.name) ? { number: s.number } : {}) });
    } catch (e) {
      missing.push({ what: `card/${f.name}`, why: reason(e) });
    }
    done += f.size;
    onProgress({ done, total: plan.bytes, name: f.name });
  }
  return { files, missing, card: { source: `a folder on this computer${folder ? ` (${folder})` : ''}`, card: true, debug: null,
    sessions: sessions.map(({ file, framesFile, ...s }) => s), chosen: wanted.map((s) => s.name) } };
}

// ----------------------------------------------------- the unit, by serial --

const REPORT_PIECE = 60 * 1024;         // REPORT_READ's most, a reply this page's frames take
const REPORT_FILE_MAX = 4 << 20;        // a file of the report: a log is 1 MiB, fpvos-diag's 2
const REPORT_NAME = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const encoder = new TextEncoder(), decoder = new TextDecoder();

// One request of the updater's that answers i32 status, then bytes.
async function ask(session, cmd, payload, timeoutMs) {
  const f = await session.request(cmd, payload, { timeoutMs, retryMs: 0 });
  const p = f.payload;
  const status = p.length >= 4 ? new DataView(p.buffer, p.byteOffset, p.byteLength).getInt32(0, true) : -1;
  if (status !== 0) throw new Error(decoder.decode(p.subarray(4)).replace(/\0.*$/s, '') || `status ${status}`);
  return p.subarray(4);
}
function readRequest(name, offset, length) {
  const n = encoder.encode(name), b = new Uint8Array(12 + n.length + 1), v = new DataView(b.buffer);
  v.setUint32(0, offset >>> 0, true);
  v.setUint32(4, Math.floor(offset / 2 ** 32), true);
  v.setUint32(8, length, true);
  b.set(n, 12);
  return b;
}

// The unit's own report: its logs in RAM, fpvos-diag's report, the kernel's
// log. The unit makes the last two when asked for the list, which can take
// some seconds (fpvos-diag reads the flash's state): listTimeoutMs.
export async function unitReportSerial(session, { signal = null, onProgress = () => {}, log = () => {}, listTimeoutMs = 60000, readTimeoutMs = 10000 } = {}) {
  const files = [], missing = [];
  let listed;
  try {
    listed = decoder.decode(await ask(session, CMD.REPORT_LIST, undefined, listTimeoutMs));
  } catch (e) {
    canceled(signal);
    const old = /invalid command or state|does not know/i.test(reason(e));
    missing.push({ what: 'the unit\'s own report (its logs in memory, fpvos-diag, the kernel\'s log)',
      why: old ? 'this unit\'s fpvOS is older than the one that gives its report over USB: update it to have them in a report' : reason(e) });
    log(`the unit's report was not read: ${reason(e)}`, old ? 'debug' : 'warn');
    return { files, missing, old };
  }
  const entries = [];
  for (const line of listed.split('\n')) {
    const [name, bytes] = line.split('\t');
    if (REPORT_NAME.test(name ?? '') && /^\d{1,10}$/.test(bytes ?? '')) entries.push({ name, size: Number(bytes) });
  }
  const total = entries.reduce((n, e) => n + Math.min(e.size, REPORT_FILE_MAX), 0);
  let done = 0;
  for (const e of entries) {
    canceled(signal);
    const parts = [];
    let at = 0;
    try {
      // what there is now: a log goes on growing after it was listed
      while (at < REPORT_FILE_MAX) {
        canceled(signal);
        const piece = await ask(session, CMD.REPORT_READ, readRequest(e.name, at, REPORT_PIECE), readTimeoutMs);
        if (piece.length) parts.push(piece.slice());
        at += piece.length;
        onProgress({ done: Math.min(total, done + at), total, name: e.name });
        if (piece.length < REPORT_PIECE) break;
      }
      const bytes = new Uint8Array(at);
      let o = 0;
      for (const p of parts) { bytes.set(p, o); o += p.length; }
      files.push({ path: `unit/${e.name}`, bytes, from: 'the unit, over USB serial' });
    } catch (err) {
      if (signal?.aborted) throw new Error('Canceled');
      missing.push({ what: `unit/${e.name}`, why: reason(err) });
      log(`${e.name} was not read for the report: ${reason(err)}`, 'warn');
      // the link itself gone: the rest would each wait their timeout
      if (/LinkLost|Writing to the unit failed|did not answer/.test(`${err?.name} ${reason(err)}`)) {
        for (const rest of entries.slice(entries.indexOf(e) + 1)) missing.push({ what: `unit/${rest.name}`, why: 'not asked: the unit stopped answering' });
        break;
      }
    }
    done += Math.min(e.size, REPORT_FILE_MAX);
  }
  return { files, missing, old: false };
}

// -------------------------------------------------------- the unit, by SSH --
// fpvOS's SSH on the unit's USB network (root, on every fpvOS unit), through
// the desktop app (fpvosDesktop.ssh, to the hosts its policy lists). Every
// command is one of these, whole: no word of it comes from the unit or from
// a page's input. The same files, by the same names, as the serial report's.

const firstOf = (...paths) => `for f in ${paths.join(' ')}; do if [ -f "$f" ]; then tail -c 1048576 "$f"; exit 0; fi; done; exit 3`;
export const SSH_REPORT = Object.freeze([
  { name: 'diag.txt', command: 'fpvos-diag 2>&1 | head -c 2097152', must: true },
  { name: 'dmesg.txt', command: 'dmesg 2>&1 | tail -c 2097152', must: true },
  { name: 'kestrel-gnd.log', command: firstOf('/run/kestrel-gnd/current.log', '/var/log/kestrel-gnd.log') },
  { name: 'kestrel-gnd.previous.log', command: firstOf('/run/kestrel-gnd/previous.log', '/var/log/kestrel-gnd.log.prev') },
  { name: 'kestrel-gnd.first.log', command: firstOf('/var/log/kestrel-gnd.log.first') },
  { name: 'kestrel-air.log', command: firstOf('/run/kestrel-air/current.log', '/tmp/air.log') },
  { name: 'kestrel-air.previous.log', command: firstOf('/run/kestrel-air/previous.log', '/tmp/air.log.1') },
  { name: 'radio-boot.log', command: firstOf('/var/log/ar8030-boot.log') },
  { name: 'radio-chip.log', command: firstOf('/var/log/ar8030-chip.log') },
  { name: 'updater-helper.log', command: firstOf('/run/fpvos-update-helper.log') },
]);
// The unit there says it is fpvOS before anything else is asked of it.
const SSH_IS_FPVOS = 'cat /etc/fpvos-version 2>/dev/null || cat /etc/fpvos-recovery-root 2>/dev/null || exit 4';

// ssh: fpvosDesktop.ssh; host: [a, b, c, d].
export async function unitReportSsh(ssh, host, { signal = null, onProgress = () => {}, log = () => {} } = {}) {
  const files = [], missing = [];
  const where = host.join('.');
  const run = (command) => ssh.exec({ system: { host, port: 22, connectTimeoutMs: 4000 }, user: 'root', password: 'root', command });
  try {
    const said = await run(SSH_IS_FPVOS);
    if (said.exitStatus !== 0 || !said.text.trim()) throw new Error(`the unit at ${where} did not say it is fpvOS`);
    log(`report over SSH: fpvOS ${said.text.trim().split('\n')[0].slice(0, 60)} at ${where}`, 'debug');
  } catch (e) {
    canceled(signal);
    missing.push({ what: 'the unit\'s own report (its logs in memory, fpvos-diag, the kernel\'s log)', why: `not read over SSH at ${where}: ${reason(e)}` });
    log(`the unit's report was not read over SSH at ${where}: ${reason(e)}`, 'debug');
    return { files, missing };
  }
  let done = 0;
  for (const item of SSH_REPORT) {
    canceled(signal);
    try {
      const r = await run(item.command);
      if (r.exitStatus === 0 || (item.must && r.text)) files.push({ path: `unit/${item.name}`, bytes: r.text, from: `the unit, over SSH (${where})` });
      else if (item.must) missing.push({ what: `unit/${item.name}`, why: `the command ended with status ${r.exitStatus}` });
      // (a log this unit does not keep, status 3, is not missing: it has none)
    } catch (e) {
      if (signal?.aborted) throw new Error('Canceled');
      missing.push({ what: `unit/${item.name}`, why: reason(e) });
    }
    onProgress({ done: ++done, total: SSH_REPORT.length, name: item.name });
  }
  return { files, missing };
}
