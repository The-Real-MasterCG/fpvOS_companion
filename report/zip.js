// A .zip written in the page, for a report's files (bundle.js): deflated
// where the platform can (CompressionStream 'deflate-raw': Chrome 103, Safari
// 16.4, Firefox 113, Node 20.12) and the file gets smaller, stored otherwise.
// No zip64: a report is some tens of megabytes at most.
//
// No browser-only APIs: the page and the Node tests share it (archive.js
// reads what this writes).

import { crc32 } from '../checksum.js';

const encoder = new TextEncoder();
const LIMIT = 0xffffffff;

async function deflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }   // a platform without 'deflate-raw': stored
}

// A date as zip keeps it (2 s steps, from 1980), in UTC: a report is read in
// another time zone than it was made in.
function dosTime(when) {
  const d = when instanceof Date && Number.isFinite(when.getTime()) ? when : new Date(0);
  const year = Math.min(2107, Math.max(1980, d.getUTCFullYear()));
  const early = d.getUTCFullYear() < 1980;
  return {
    time: early ? 0 : (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((early ? 1 : d.getUTCMonth() + 1) << 5) | (early ? 1 : d.getUTCDate()),
  };
}

// A name inside the archive: forward slashes, no way out of the folder it
// is unpacked in, nothing a file system chokes on.
export function safeEntryName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 200
    && !/^\/|\\|[\0-\x1f:*?"<>|]/.test(name)
    && name.split('/').every((part) => part && part !== '.' && part !== '..');
}

// entries: [{name, bytes: Uint8Array | string, mtime?: Date}] -> the archive's
// bytes. Throws on a name that is not safe, or given twice.
export async function zipWrite(entries, { compress = true, now = new Date() } = {}) {
  if (entries.length > 0xfffe) throw new Error('Too many files for one archive.');
  const parts = [], central = [], seen = new Set();
  let offset = 0;
  for (const e of entries) {
    if (!safeEntryName(e.name)) throw new Error(`Not a name for a file in an archive: ${JSON.stringify(e.name)}`);
    if (seen.has(e.name.toLowerCase())) throw new Error(`Two files named ${e.name} in one archive.`);
    seen.add(e.name.toLowerCase());
    const name = encoder.encode(e.name);
    const bytes = typeof e.bytes === 'string' ? encoder.encode(e.bytes) : e.bytes;
    let data = bytes, method = 0;
    // (an entry already compressed, a JPEG: stored, stored: true)
    if (compress && !e.stored && bytes.length >= 64) {
      const deflated = await deflateRaw(bytes);
      if (deflated && deflated.length < bytes.length) { data = deflated; method = 8; }
    }
    if (bytes.length > LIMIT || offset + data.length + name.length + 30 > LIMIT) throw new Error('Too large for one archive.');
    const { time, date } = dosTime(e.mtime ?? now);
    const crc = crc32(bytes);
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);            // needs zip 2.0 (deflate)
    lv.setUint16(6, 0x0800, true);        // the name is UTF-8
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, bytes.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length), cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, bytes.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    entry.set(name, 46);
    parts.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  if (offset + size > LIMIT) throw new Error('Too large for one archive.');
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, size, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + end.length);
  let at = 0;
  for (const p of [...parts, ...central, end]) { out.set(p, at); at += p.length; }
  return out;
}
