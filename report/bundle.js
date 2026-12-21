// A report to share: a unit's logs and what the page knows of it, in one
// .zip the tester saves on their computer and attaches to a bug report.
//
//   manifest.json            what is in it, what is not and why (below)
//   companion.log            this page's own log
//   card/fpvOS_<t>.log       the receiver's log of a session, kept on its
//   card/fpvOS_<t>.frames.csv  card while SYSTEM > Debug is on, and its
//                            radio frames (kestrel-gnd base/sd_log.cpp)
//   unit/<name>              the unit's logs in RAM, fpvos-diag's report and
//                            the kernel's log (sources.js)
//   unit/settings.txt        the goggle's settings this page may read
//
// Built in the page, never on the unit (its RAM is its video's). Nothing is
// sent anywhere: the tester chooses who gets the file.
//
// Privacy: a unit's serial number and network hardware addresses are
// replaced by a short hash, the same for the same value, so two reports of
// one unit can be told to be of one unit and nobody reads the number.
// Recordings and their telemetry stay out. The manifest says what was done.
//
// No browser-only APIs: the page and the Node tests share it.

import { crc32 } from '../checksum.js';
import { zipWrite } from './zip.js';

export const BUNDLE_FORMAT = 1;
export const DEFAULT_SESSIONS = 3;       // the newest sessions a report takes unless asked
export const MAX_BYTES = 50 << 20;       // of files, before compression

// ---------------------------------------------------------------- sessions --
// A session: one card log, fpvOS_YYYYMMDD_HHMMSS[_k].log, numbered on its
// card by its first line ("sd-log: log #N on this card"), and its frames.

const LOG_NAME = /^fpvOS_(\d{8})_(\d{6})(?:_\d+)?\.log$/;
const FRAMES_NAME = /^fpvOS_(\d{8})_(\d{6})(?:_\d+)?\.frames\.csv$/;
const REC_NAME = /^fpvOS_(\d{8})_(\d{6})/;
export const isLogName = (name) => LOG_NAME.test(name);
export const isFramesName = (name) => FRAMES_NAME.test(name);
export const framesNameOf = (log) => log.replace(/\.log$/, '.frames.csv');
// "20261209203737" of a log's or a recording's name (the receiver's clock
// when it was started), or null.
export const stampOf = (name) => { const m = REC_NAME.exec(name); return m ? m[1] + m[2] : null; };
export function logNumber(firstBytes) {
  const text = typeof firstBytes === 'string' ? firstBytes : new TextDecoder().decode(firstBytes.subarray(0, 64));
  const m = /^sd-log: log #(\d{1,9})\b/.exec(text);
  return m ? Number(m[1]) : 0;
}
// When a session started, as its name says, for a person to read.
export function sessionLabel(name) {
  const s = stampOf(name);
  return s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}` : name;
}

// The sessions of a list of logs, the newest first: by the log's number on
// its card (the receiver's clock can be wrong, the number is not), then by
// name. logs: [{name, size, mtime?, number?, frames?, current?}].
export function sessionsOf(logs) {
  const out = [];
  for (const l of logs ?? []) {
    if (typeof l?.name !== 'string' || !isLogName(l.name) || !Number.isFinite(l.size) || l.size < 0) continue;
    out.push({ name: l.name, size: l.size, mtime: Number(l.mtime) || 0, number: Number.isInteger(l.number) && l.number > 0 ? l.number : 0,
      frames: Number.isFinite(l.frames) && l.frames > 0 ? l.frames : 0, current: !!l.current });
  }
  out.sort((a, b) => (b.number - a.number) || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  return out;
}

// The files a report takes of the chosen sessions, within `budget` bytes:
// every log first (a log is small), then the frames, the newest session's
// first, as long as they fit. -> {take: [{name, size, session}], left: [{name, size, why}]}
export function planCardFiles(sessions, budget = MAX_BYTES) {
  const take = [], left = [];
  let used = 0;
  for (const s of sessions) {
    if (used + s.size > budget) { left.push({ name: s.name, size: s.size, why: `left out to keep the report under ${budget >> 20} MB` }); continue; }
    take.push({ name: s.name, size: s.size, session: s.name });
    used += s.size;
  }
  const taken = new Set(take.map((t) => t.name));
  for (const s of sessions) {
    if (!s.frames || !taken.has(s.name)) continue;
    const name = framesNameOf(s.name);
    if (used + s.frames > budget) { left.push({ name, size: s.frames, why: `left out to keep the report under ${budget >> 20} MB` }); continue; }
    take.push({ name, size: s.frames, session: s.name });
    used += s.frames;
  }
  return { take, left, bytes: used };
}

// The recordings made during a session: started (their names) from the
// session's start up to the next session's, and ended (their mtime) no later
// than the log was last written. Both clocks are the receiver's.
// recordings: [{name, size, mtime, duration}].
export function recordingsOf(session, sessions, recordings) {
  const from = stampOf(session.name);
  if (!from) return [];
  const later = sessions.map((s) => stampOf(s.name)).filter((s) => s && s > from).sort()[0] ?? null;
  return (recordings ?? []).filter((r) => {
    const at = stampOf(r.name);
    if (!at || at < from || (later && at >= later)) return false;
    return !(session.mtime > 0 && r.mtime > 0 && r.mtime > session.mtime + 120);
  });
}

// ----------------------------------------------------------------- privacy --

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
async function shortHash(value) {
  const bytes = new TextEncoder().encode(`fpvOS report\0${value}`);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) return hex(new Uint8Array(await subtle.digest('SHA-256', bytes))).slice(0, 10);
  return crc32(bytes).toString(16).padStart(8, '0');   // a page not served over https
}

// What fpvOS gives where stock gives a serial number: its board's name, the
// same on every unit of the kind ("fpvos-ar9311", fpvOS's updater profiles'
// usb_identity). Not a number to hide, and worth reading in a report.
const BOARD_LABEL = /^fpvos(?:[-_][a-z0-9]+)*$/i;
// A unit's serial number as a report shows it ("sn-1a2b3c4d5e"), "" for
// none; a board's name stays as it is.
export async function serialTag(serial) {
  const s = String(serial ?? '').trim();
  if (BOARD_LABEL.test(s)) return s;
  return s && !/^0*$/.test(s) ? `sn-${await shortHash(s.toLowerCase())}` : '';
}

// Bytes <-> a string of one character a byte: a log is not always UTF-8,
// and what is not changed here must come out as it went in.
function binaryString(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return s;
}
function binaryBytes(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const SERIAL_SAID = /\b(serial(?:[ _]?number|[ _]?no)?|sn)("?\s*[=:]\s*"?|\s+")([A-Za-z0-9][A-Za-z0-9_.-]{5,63})/gi;
const MAC = /(?<![0-9A-Fa-f:.-])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![0-9A-Fa-f:-])/g;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// What a report must not carry, taken out of its files' text:
//   the serial numbers given to add() (the connected unit's), wherever they are;
//   whatever follows "serial=", "serialnumber:", 'sn "', '"serial": "'
//     (fpvos-diag's USB gadget line, this page's own log, JSON);
//     but for fpvOS's board names there ("fpvos-ar9311": no unit's own);
//   network hardware (MAC) addresses, but for the all-zero and broadcast ones.
// counts: how many of each were replaced.
export class Scrubber {
  constructor() {
    this.serials = [];    // lower case
    this.tags = new Map();
    this.counts = { serial: 0, mac: 0 };
  }
  async add(serial) {
    const s = String(serial ?? '').trim().toLowerCase();
    // (ASCII, and long enough not to be a word of the log)
    if (s.length < 6 || !/^[\x21-\x7e]+$/.test(s) || /^0*$/.test(s) || BOARD_LABEL.test(s) || this.serials.includes(s)) return;
    this.serials.push(s);
    this.tags.set(`sn:${s}`, await serialTag(s));
  }
  async #tag(kind, value) {
    const key = `${kind}:${value.toLowerCase()}`;
    if (!this.tags.has(key)) this.tags.set(key, kind === 'sn' ? await serialTag(value) : `mac-${await shortHash(value.toLowerCase().replace(/-/g, ':'))}`);
    return this.tags.get(key);
  }
  // text: a string of one character a byte (binaryString), or plain ASCII
  async text(text) {
    let out = text;
    if (this.serials.length) {
      const known = new RegExp(this.serials.map(escapeRe).sort((a, b) => b.length - a.length).join('|'), 'gi');
      out = out.replace(known, (m) => { this.counts.serial++; return this.tags.get(`sn:${m.toLowerCase()}`); });
    }
    const said = new Set(), macs = new Set();
    for (const m of out.matchAll(SERIAL_SAID)) if (!/^sn-[0-9a-f]{8,10}$/.test(m[3]) && !BOARD_LABEL.test(m[3])) said.add(m[3]);
    for (const m of out.matchAll(MAC)) if (!/^(00[:-]){5}00$|^(ff[:-]){5}ff$/i.test(m[0])) macs.add(m[0]);
    for (const v of said) await this.#tag('sn', v);
    for (const v of macs) await this.#tag('mac', v);
    if (said.size) {
      out = out.replace(SERIAL_SAID, (m, word, sep, value) => {
        if (!said.has(value)) return m;
        this.counts.serial++;
        return `${word}${sep}${this.tags.get(`sn:${value.toLowerCase()}`)}`;
      });
    }
    if (macs.size) {
      out = out.replace(MAC, (m) => {
        if (!macs.has(m)) return m;
        this.counts.mac++;
        return this.tags.get(`mac:${m.toLowerCase()}`);
      });
    }
    return out;
  }
  // A file's bytes: the same array when nothing in it had to go.
  async bytes(bytes) {
    const before = binaryString(bytes);
    const after = await this.text(before);
    return after === before ? bytes : binaryBytes(after);
  }
}

// A goggle's settings for a report: what hud-config.js's parseConfig kept of
// GET_CONFIG's reply (the keys this page knows, nothing else the goggle may
// come to say there), a line each. Never the goggle's settings file.
export function settingsText(config) {
  if (!config?.values) return '';
  const lines = [`format: ${Number(config.format) || 0}`];
  for (const [key, value] of Object.entries(config.values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (/^[a-z0-9_.]{1,64}$/.test(key) && /^[A-Za-z0-9_.+-]{0,64}$/.test(String(value))) lines.push(`${key}: ${value}`);
  }
  return `${lines.join('\n')}\n`;
}

// A recording's header (export/meta.js readHeader: its JSON track's first
// sample) for the manifest: the parts this page shows of it, nothing else a
// newer kestrel-gnd may come to write there.
const HEADER_KEYS = ['format', 'source', 'build', 'clock_valid', 'started', 'receiver', 'air', 'hud', 'imu'];
export function headerForReport(header) {
  if (!header || typeof header !== 'object') return null;
  const out = {};
  for (const k of HEADER_KEYS) if (header[k] !== undefined) out[k] = header[k];
  return Object.keys(out).length ? out : null;
}

// ------------------------------------------------------------------ bundle --

const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
const utc = (d) => d.toISOString().replace(/\.\d+Z$/, 'Z');
// fpvOS-logs-<unit>-<UTC time>.zip
export function bundleName(unitName, when = new Date()) {
  return `fpvOS-logs-${slug(unitName) || 'unit'}-${utc(when).replace(/[-:]/g, '').replace('T', '-')}.zip`;
}

// The report's archive.
//   files:   [{path, bytes: Uint8Array | string, from, mtime?: seconds, ...facts}]
//            (facts: plain values a reader may want: number, current, session)
//   missing: [{what, why}], what a report would have had, and why it has not
//   unit:    {name, firmware, sdk, hardware, serial, detail, model} as the page knows it, or null
//   page:    {url, revision, userAgent, app}
//   serials: the serial numbers of the units the page has seen since it was
//            opened (its log names them), to take out with the unit's own
//   card:    {source, card, debug, sessions: [...], chosen: [names]} or null; a session
//            may carry recordings: [{name, size, mtime, duration, header?}] (recordingsOf)
// -> {name, bytes, manifest}
export async function buildBundle({ files = [], missing = [], unit = null, page = {}, card = null, unitName = '', serials = [], now = new Date(), scrub = true } = {}) {
  const scrubber = new Scrubber();
  if (scrub) for (const serial of [unit?.serial, ...serials]) await scrubber.add(serial);
  const entries = [], listed = [];
  for (const f of files) {
    const raw = typeof f.bytes === 'string' ? new TextEncoder().encode(f.bytes) : f.bytes;
    // An image (a screenshot) is as it was taken: its pixels are not text
    // to scrub, and a JPEG is compressed already (image: true).
    const bytes = scrub && !f.image ? await scrubber.bytes(raw) : raw;
    const { path, bytes: _, mtime, image, ...facts } = f;
    entries.push({ name: path, bytes, mtime: mtime > 0 ? new Date(mtime * 1000) : now, stored: !!image });
    listed.push({ path, size: bytes.length, crc32: crc32(bytes).toString(16).padStart(8, '0'), ...(mtime > 0 ? { mtime: utc(new Date(mtime * 1000)) } : {}),
      ...facts, ...(bytes !== raw ? { changed: 'serial numbers or hardware addresses replaced' } : {}) });
  }
  // (the recordings' headers are the receiver's words: scrubbed like a file)
  if (scrub && card) card = JSON.parse(await scrubber.text(JSON.stringify(card)));
  const manifest = {
    format: BUNDLE_FORMAT,
    what: 'fpvOS log report, saved by the fpvOS Companion',
    saved: utc(now),
    page: { url: page.url ?? '', revision: page.revision ?? '', userAgent: page.userAgent ?? '', ...(page.app ? { app: page.app } : {}) },
    unit: unit ? {
      name: unitName || unit.name || '', updater: unit.name ?? '', firmware: unit.firmware ?? '', sdk: unit.sdk ?? '', hardware: unit.hardware ?? '',
      ...(unit.model ? { model: unit.model } : {}), detail: unit.detail ?? '',
      serial: scrub ? await serialTag(unit.serial) : String(unit.serial ?? ''),
    } : null,
    card: card ? {
      source: card.source ?? '', card: card.card !== false, debug: card.debug ?? null,
      sessions: (card.sessions ?? []).map((s) => ({ name: s.name, number: s.number, size: s.size, frames: s.frames, current: s.current,
        ...(s.mtime > 0 ? { mtime: utc(new Date(s.mtime * 1000)) } : {}), taken: (card.chosen ?? []).includes(s.name),
        ...(s.recordings?.length ? { recordings: s.recordings } : {}) })),
    } : null,
    files: listed,
    missing: missing.map((m) => ({ what: String(m.what), why: String(m.why) })),
    privacy: {
      serials: scrub ? 'replaced by a short hash (sn-…), the same for the same number' : 'as they are',
      addresses: scrub ? 'network hardware addresses replaced by a short hash (mac-…)' : 'as they are',
      replaced: { ...scrubber.counts },
      settings: 'only the settings the Companion reads from a goggle, never its settings file',
      recordings: 'not included: neither the video nor its telemetry',
      ...(files.some((f) => f.image) ? { screenshots: 'included as taken: a picture shows whatever the screen showed, and nothing in it is replaced' } : {}),
    },
  };
  const text = JSON.stringify(manifest, null, 2) + '\n';
  entries.unshift({ name: 'manifest.json', bytes: text, mtime: now });
  return { name: bundleName(unitName || unit?.hardware || unit?.name, now), bytes: await zipWrite(entries, { now }), manifest };
}
