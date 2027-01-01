// An fpvOS goggle's mods (fpvOS ModKit) as kestrel-gnd serves them, as far as the page can tell: the
// list, a zip taken in parts and checked whole, where it came from, deleted, chosen. Three ages of it:
//   - with nothing: the first goggles, all they have are AR games, and they keep nothing of where one came from;
//   - with takes: one that says which kinds of mod it takes and keeps the commit a mod was read at;
//   - with engines too: one that takes releases (the kit's contract, part 3): it says which engines it
//     runs, each mod's zip's SHA-256, takes 4 MB, keeps a release's tag and SHA-256 and refuses a zip that
//     is not the one named, and runs a program mod only when it is a release with a program for its chip.
// For the Node tests (unzipSync unpacks with node:zlib).
import { inflateRawSync } from 'node:zlib';

const td = new TextDecoder();
// The files of a zip: { name: Uint8Array }. Throws on one that is no zip.
export function unzipSync(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('this is not a zip');
  const files = {};
  for (let p = v.getUint32(end + 16, true), i = v.getUint16(end + 10, true); i > 0; i--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = td.decode(b.subarray(p + 46, p + 46 + nameLen));
    const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), body = b.subarray(from, from + size);
    files[name] = method === 8 ? new Uint8Array(inflateRawSync(body)) : body.slice();
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return files;
}

// One class with nothing of this file's around it: the browser check hands its source to the page's
// fake receiver. (So it unpacks a zip by itself: inflate.)
export class ModsGoggle {
  // mods: { id: { name, version, by, zip?, card?, bad?, kind?, from?: 'github:owner/repo@<40 hex> ref' or 'github:owner/repo@tag sha256:<64 hex>', mark?, sum? } }
  // takes, later: { kind: heading }, the kinds of mod it takes, and knows of but does not take yet
  // engines: ['luau', 'program'], what an AR game's engine may be on it; null: a goggle from before releases
  constructor(mods = {}, { most = 3800, engines = null, mostZip = engines ? 4 << 20 : 512 << 10, api = engines ? '1.0' : '0.1', armed = false, now = '', keeps = '', device = 'caddx-ascent-vrx-pro', soc = 'rk3568', takes = null, later = null, own = { 'popup-gates': 'POP-UP GATES' }, updates = false } = {}) {
    Object.assign(this, { mods: { ...mods }, most, mostZip, api, engines, armed, now, keeps, device, soc, takes, later, own, updates });   // keeps: '' as goggles from before mods were kept on the card
    this.shown = null; this.parts = []; this.asked = []; this.last = ''; this.zip = null; this.next = 0; this.taken = [];
  }
  crcOf(bytes) { let c = ~0; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; }
  crc(bytes) { return this.crcOf(bytes).toString(16).padStart(8, '0'); }
  // A mod's mark: over its zip's files, in the byte order of their names (one listed with no zip: over its name and version).
  mark(m) {
    if (m.mark) return m.mark;
    if (!m.zip) return this.crc(new TextEncoder().encode(`${m.name} ${m.version}`));
    const files = this.unpacked(m.zip), te = new TextEncoder(), rotl = (c) => ((c << 1) | (c >>> 31)) >>> 0;
    const names = Object.keys(files).map((n) => [te.encode(n), files[n]]).sort(([a], [b]) => { for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; });
    let c = 0;
    for (const [name, data] of names) { c = (this.crcOf(name) ^ rotl(c)) >>> 0; c = (this.crcOf(data) ^ rotl(c)) >>> 0; }
    return c.toString(16).padStart(8, '0');
  }
  // the SHA-256 of bytes, as 64 hex digits
  sha256(bytes) {
    const K = [], H = [], frac = (x) => ((x - Math.floor(x)) * 0x100000000) | 0, rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let n = 2; K.length < 64; n++) {
      if ([...Array(n).keys()].slice(2).some((d) => n % d === 0)) continue;
      if (H.length < 8) H.push(frac(Math.sqrt(n)));
      K.push(frac(Math.cbrt(n)));
    }
    const len = bytes.length, total = ((len + 72) >> 6) << 6, m = new Uint8Array(total), v = new DataView(m.buffer), w = new Int32Array(64);
    m.set(bytes); m[len] = 0x80; v.setUint32(total - 8, Math.floor(len / 0x20000000)); v.setUint32(total - 4, (len << 3) >>> 0);
    for (let o = 0; o < total; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = v.getInt32(o + i * 4);
      for (let i = 16; i < 64; i++) { const x = w[i - 15], y = w[i - 2]; w[i] = (w[i - 16] + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + w[i - 7] + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10))) | 0; }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      [a, b, c, d, e, f, g, h].forEach((x, i) => { H[i] = (H[i] + x) | 0; });
    }
    return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
  // raw deflate, unpacked
  inflate(src) {
    let pos = 0, bit = 0, hold = 0;
    const out = [];
    const bits = (n) => { let v = 0; for (let i = 0; i < n; i++) { if (!bit) { hold = src[pos++]; bit = 8; } v |= (hold & 1) << i; hold >>= 1; bit--; } return v; };
    const table = (lens) => {
      const count = new Array(16).fill(0), offs = new Array(16).fill(0), symbol = [];
      for (const l of lens) count[l]++;
      count[0] = 0;
      for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
      lens.forEach((l, sym) => { if (l) symbol[offs[l]++] = sym; });
      return { count, symbol };
    };
    const decode = (t) => {
      for (let len = 1, code = 0, first = 0, index = 0; len < 16; len++) {
        code |= bits(1);
        const c = t.count[len];
        if (code - c < first) return t.symbol[index + (code - first)];
        index += c; first = (first + c) << 1; code <<= 1;
      }
      throw new Error('this zip cannot be unpacked');
    };
    const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    for (let last = 0; !last;) {
      last = bits(1);
      const type = bits(2);
      if (type === 0) {
        bit = 0;
        const len = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        for (let i = 0; i < len; i++) out.push(src[pos++]);
        continue;
      }
      let lit, dist;
      if (type === 1) {
        lit = table([...Array(144).fill(8), ...Array(112).fill(9), ...Array(24).fill(7), ...Array(8).fill(8)]);
        dist = table(Array(30).fill(5));
      } else if (type === 2) {
        const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15], cl = Array(19).fill(0);
        for (let i = 0; i < nc; i++) cl[order[i]] = bits(3);
        const ct = table(cl), lens = [];
        while (lens.length < nl + nd) {
          const sym = decode(ct);
          if (sym < 16) lens.push(sym);
          else if (sym === 16) { const p = lens.at(-1); for (let n = 3 + bits(2); n > 0; n--) lens.push(p); }
          else for (let n = sym === 17 ? 3 + bits(3) : 11 + bits(7); n > 0; n--) lens.push(0);
        }
        lit = table(lens.slice(0, nl)); dist = table(lens.slice(nl));
      } else throw new Error('this zip cannot be unpacked');
      for (;;) {
        const sym = decode(lit);
        if (sym < 256) { out.push(sym); continue; }
        if (sym === 256) break;
        const len = LB[sym - 257] + bits(LX[sym - 257]), d = decode(dist), back = DB[d] + bits(DX[d]);
        for (let i = 0; i < len; i++) out.push(out[out.length - back]);
      }
    }
    return Uint8Array.from(out);
  }
  // every file of a zip: { name: Uint8Array }
  unpacked(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), files = {};
    let end = b.length - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('this is not a zip');
    for (let p = v.getUint32(end + 16, true), i = v.getUint16(end + 10, true); i > 0; i--) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), body = b.subarray(from, from + size);
      files[new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen))] = method === 8 ? this.inflate(body) : body.slice();
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return files;
  }
  // a zip's files that are in it as they are: { name: text }, and every name
  stored(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), files = {}, names = [];
    let end = b.length - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('this is not a zip');
    for (let p = v.getUint32(end + 16, true), i = v.getUint16(end + 10, true); i > 0; i--) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      names.push(name);
      if (method === 0) files[name] = new TextDecoder().decode(b.subarray(from, from + size));
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return { files, names };
  }
  page() {
    const kinds = (word, of) => Object.entries(of ?? {}).map(([kind, heading]) => `${word}.${kind}: ${heading}\n`).join('');
    // (a mod's zip's SHA-256, by goggles that take releases: worked out once)
    // (of a release only: for any other zip the goggles do not work it out)
    const sum = (m) => (this.engines ? m.sum ?? / sha256:([0-9a-f]{64})$/.exec(m.from ?? '')?.[1] ?? '' : '');
    return `api: ${this.api}\ndevice: ${this.device}\nsoc: ${this.soc}\nmost: ${this.mostZip}\n${this.engines ? `engines: ${this.engines.join(' ')}\n` : ''}${this.updates ? 'updates: own\n' : ''}${this.keeps ? `keeps: ${this.keeps}\n` : ''}${kinds('takes', this.takes)}${kinds('later', this.later)}${Object.entries(this.own).map(([id, name]) => `own.${id}: 1.0.0\nname.${id}: ${name}\n`).join('')}`
      + Object.entries(this.mods).map(([id, m]) => `mod.${id}: ${m.version} ${this.mark(m)} ${m.bad ? 'bad' : 'ok'}\n${m.bad ? `why.${id}: ${m.bad}\n` : ''}by.${id}: ${m.by ?? ''}\n${m.card ? `at.${id}: card\n` : ''}`
        + `${this.takes && m.kind && m.kind !== 'ar-game' ? `of.${id}: ${m.kind}\n` : ''}${sum(m) ? `sum.${id}: ${sum(m)}\n` : ''}${this.takes && m.from ? `from.${id}: ${m.from}\n` : ''}name.${id}: ${m.name}\n`).join('')
      + (this.now in this.mods ? `now: ${this.now}\n` : '') + (this.last ? `last: ${this.last}\n` : '');
  }
  refuse(why) { this.last = why; return why.slice(0, 63); }
  // SET_CONFIG's: null: not for the mods; '': done; else why not.
  set(request) {
    const show = /^show: (mods|hud)(?: (\d+))?\s*$/.exec(request);
    if (show) {
      this.asked.push(request.trim());
      if (show[1] === 'hud') { this.shown = null; return ''; }
      const part = Number(show[2] ?? 1);
      if (part === 1) {
        this.parts = [''];
        for (const line of this.page().split('\n').slice(0, -1)) {
          if (this.parts.at(-1) && this.parts.at(-1).length + line.length + 1 > this.most) this.parts.push('');
          this.parts[this.parts.length - 1] += `${line}\n`;
        }
      }
      if (this.parts[part - 1] == null) return 'no such part of it';
      this.shown = `format: 1\npage: mods ${part} ${this.parts.length}\n${this.parts[part - 1]}`;
      return '';
    }
    if (!request.startsWith('mods:')) return null;
    if (request.length > 4000) return 'too long a request';
    const [first, ...rest] = request.split('\n');
    this.asked.push(first);
    this.shown = null; this.last = '';
    const [, word, a, b] = /^mods: (\w+)(?: (\S+))?(?: (\S+))?$/.exec(first) ?? [];
    if (!word) return this.refuse('the goggles do not know that request');
    if (this.armed) return this.refuse('not while the aircraft is armed');
    if (word === 'begin') {
      if (!(Number(a) > 0) || Number(a) > this.mostZip) return this.refuse(this.mostZip >= 32 << 20 ? 'that zip is too large: a mod has 32 MB at the most' : 'without an SD card in, a mod has 4 MB at the most: put a card in');
      this.zip = { size: Number(a), crc: b, bytes: [] }; this.next = 1;
      return '';
    }
    if (word === 'part') {
      if (!this.next || Number(a) !== this.next) { this.next = 0; return this.refuse('the parts did not come in order: send it again'); }
      for (const c of atob(rest.join(''))) this.zip.bytes.push(c.charCodeAt(0));
      this.next++;
      return '';
    }
    if (word === 'from') {
      const text = first.slice('mods: from '.length);
      if (!this.takes) return this.refuse('the goggles do not know that request');
      if (!this.next || !this.zip) return this.refuse('no mod is being sent: send it first');
      // a commit and its tag or branch; goggles that take releases: a tag and the zip's SHA-256 too, and a longer line
      // (the words kestrel-gnd takes, armod/library.cpp from_ok: no @ and no : in a tag or branch, an owner of A-Z a-z 0-9 and -)
      const commit = /^github:[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}@[0-9a-f]{40}( [A-Za-z0-9._\/-]{1,100})?$/.test(text), release = !!this.engines && /^github:[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}@[A-Za-z0-9._\/-]{1,100} sha256:[0-9a-f]{64}$/.test(text);
      if (text.length > (this.engines ? 260 : 160) || !(commit || release)) return this.refuse('that is not where a mod can come from');
      this.zip.from = text;
      return '';
    }
    if (word === 'install') {
      const z = this.zip && Uint8Array.from(this.zip.bytes);
      this.next = 0;
      if (!z || z.length !== this.zip.size || this.crc(z) !== this.zip.crc) return this.refuse('the zip did not come whole: send it again');
      const named = / sha256:([0-9a-f]{64})$/.exec(this.zip.from ?? '')?.[1];
      if (named && named !== this.sha256(z)) return this.refuse('the zip is not the one that release names');
      let m, kind;
      try {
        const { files, names } = this.stored(z);
        if (!names.includes('mod.json')) return this.refuse('no mod.json in it: a mod is a folder with mod.json at its top');
        m = JSON.parse(files['mod.json']);
        kind = !m.kind || m.kind === 'mode' ? 'ar-game' : m.kind;
        if (this.takes && !(kind in this.takes)) return this.refuse(`these goggles do not take a mod of that kind ("${kind}")`);
        if (kind !== 'ar-game') {
          if (names.some((n) => n.endsWith('.luau')) || 'engine' in m) return this.refuse('a theme runs no code');
        } else if (m.engine === 'program' && this.engines) {
          if (!this.engines.includes('program')) return this.refuse('these goggles do not run a program mod');
          if (!names.includes(`bin/${this.soc}/main`)) return this.refuse(`this mod has no program for this receiver (bin/${this.soc}/main)`);
          if (!named) return this.refuse('a program mod is put on only as a release: where it came from was not said');
        } else if (m.engine !== 'luau') return this.refuse('mod.json: "engine": write "luau"');
        else if (!names.includes('main.luau')) return this.refuse('no main.luau in it: "engine": "luau" runs main.luau');
        if (/while true do end/.test(files['main.luau'] ?? '')) return this.refuse('this mod does not run: main.luau:1: it took too long');
      } catch (e) { return this.refuse(e.message); }
      if (!m.devices.includes(this.device) && !m.devices.includes(`soc:${this.soc}`)) return this.refuse(`this mod is not for this receiver: its "devices" does not list ${this.device} or soc:${this.soc}`);
      // (an update of one of their own games: a release of its own repository, above the 1.0.0 that came)
      const home = `github:gehee/fpvOS_mod_ar_${m.id.replace(/^ar-/, '').replaceAll('-', '_')}@`.toLowerCase();
      const update = m.id in this.own && this.updates && !!named && this.zip.from.toLowerCase().startsWith(home);
      if (update && m.version <= '1.0.0') return this.refuse('these goggles came with 1.0.0 of it already');
      if (m.id in this.own && !update) return this.refuse(`"${m.id}" is the id of a game that came with the goggles: a mod needs one of its own`);
      if (this.mods[m.id]?.card && !this.keeps) return this.refuse(`a mod "${m.id}" is on the SD card already: take it off there first`);
      if (this.mods[m.id]?.card && this.keeps !== 'card') return this.refuse(`a mod "${m.id}" is on the SD card, which cannot be written now`);
      this.mods[m.id] = { name: m.name, version: m.version, by: m.author ?? '', zip: z, card: this.keeps === 'card', kind, from: this.zip.from ?? '' };
      this.taken.push(m.id);
      return '';
    }
    if (word === 'delete') {
      const m = this.mods[a];
      if (!m) return this.refuse('that mod is not one put on the goggles');
      if (this.mark(m) !== b) return this.refuse('it has changed on the goggles: read the list again');
      if (m.card && this.keeps !== 'card') return this.refuse(this.keeps ? 'it is on the SD card, which cannot be written now' : 'it is on the SD card: take it off there');
      delete this.mods[a];
      if (this.now === a) this.now = '';
      return '';
    }
    if (word === 'choose' && a) {
      if (a !== 'none' && (!this.mods[a] || this.mods[a].bad)) return this.refuse('that mod cannot be played on this receiver');
      this.now = a === 'none' ? '' : a;
      return '';
    }
    return this.refuse('the goggles do not know that request');
  }
}
