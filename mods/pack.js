// A mod of fpvOS ModKit as the goggles take it: a zip with mod.json at its top. Made here from what the
// pilot gave - a zip of a mod, a zip of a whole repository ("Download ZIP", with one folder round
// everything), or a repository's files - keeping only what a mod is made of. What is wrong with it
// that can be told here is said here; the goggles check it all again.
//
// mod.json's "kind" says what a mod is: "ar-game" (also the older word "mode", and no "kind" at all),
// which runs main.luau ("engine": "luau") or a program built for the goggles' chip, bin/<chip>/main
// ("engine": "program"), or "theme", which runs no code. Any other is a kind this Companion does not know.
//
// The zip is the one fpvOS ModKit's own packer makes (its contract, part 1; the kit's
// modkit/tools/pack.mjs): the same files go in (kept, below, is the kit's goesIn), nothing in it is
// packed small, mod.json is first and the other files follow in the byte order of their names, every
// date is 1980-01-01. The same folder then gives the same zip from either tool, byte for byte, and its
// SHA-256 says which mod it is: a script mod's files at a tag, packed here, give its release's zip. So a
// zip that is one of those already (a release's fpvos-mod.zip) is never packed again: it is answered as
// it came.
//
// Needs Blob, DecompressionStream and crypto.subtle: browsers and Node 18+ have them.
import { crc32 } from '../checksum.js';
import { zipEntries, zipExtract } from '../archive.js';

// The most a mod may be (the goggles' own limits: they check again). A file under bin/ is a built
// program and may be larger than any other; a script is smaller, and so are all of them together.
export const MOST_FILES = 200, MOST_FILE = 2 << 20, MOST_BIN = 4 << 20, MOST_MODEL = 32 << 20, MOST_ZIP = 32 << 20, MOST_UNPACKED = 64 << 20;
export const MOST_MANIFEST = 32 << 10, MOST_SCRIPT = 256 << 10, MOST_SCRIPTS = 1 << 20, MOST_COVER = 400 << 10;
const COVER_LEAST = [320, 180], COVER_MOST = [1280, 720];
const NAME = /^[A-Za-z0-9_.\/-]{1,120}$/;
const SOC = /^[a-z0-9][a-z0-9-]{0,31}$/;
const td = new TextDecoder(), te = new TextEncoder();

// The kinds this Companion knows: what many of them are called (the goggles' own heading comes first,
// when they send one), and one of them.
export const KINDS = { 'ar-game': { name: 'AR games', one: 'AR game' }, theme: { name: 'Themes', one: 'theme' } };
// A "kind" as written (in mod.json, or by the goggles) as the kind it means.
export const kindOf = (word) => (word == null || word === '' || word === 'mode' ? 'ar-game' : String(word));

// A mod's picture on the goggles' AR page: cover.jpg beside mod.json, and cover-<option>-<n>.jpg shown while that
// option has its value n. (Any other file called cover… there is one that is not right; a script is a script.)
export const isCover = (path) => /^cover[^/]*\.[^/]*$/.test(path) && !/\.luau$/.test(path);
// A JPEG's [width, height], from its own head; null: not one, or of a kind the goggles do not read.
export function jpegSize(d) {
  if (d.length < 4 || d[0] !== 0xff || d[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < d.length;) {
    if (d[i] !== 0xff) return null;
    const mark = d[i + 1];
    if (mark === 0xff) { i++; continue; }   // (filling)
    if (mark >= 0xc0 && mark <= 0xc2) {     // its frame: sequential or progressive
      const h = d[i + 5] << 8 | d[i + 6], w = d[i + 7] << 8 | d[i + 8];
      return w > 0 && h > 0 ? [w, h] : null;
    }
    if (mark === 0xda || mark === 0xd9 || (mark >= 0xc3 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark))) return null;
    const len = d[i + 2] << 8 | d[i + 3];
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}
// Why the goggles would not show this cover; '': they do. One that cannot be shown is left out, and the mod goes on all the same.
export function coverProblem(name, data) {
  if (!name.endsWith('.jpg')) return 'a cover is a JPEG named cover.jpg';
  if (data.length > MOST_COVER) return `it is over ${MOST_COVER >> 10} KB`;
  const size = jpegSize(data);
  if (!size) return 'it is not a JPEG the goggles can read';
  if (size.some((n, i) => n < COVER_LEAST[i] || n > COVER_MOST[i])) return `it is ${size.join(' x ')}: from ${COVER_LEAST.join(' x ')} to ${COVER_MOST.join(' x ')}`;
  return '';
}
// The name of the picture shown with these values of a mod's options ({ option: value }; its defaults where none is given).
// covers: the names there are. '': none.
export function coverFor(covers, settings = [], values = {}) {
  const now = (id) => Number(values[id] ?? settings.find((s) => s.id === id)?.def ?? 0);
  const one = settings.find((s) => covers.includes(`cover-${s.id}-${now(s.id)}.jpg`) && (!s.when || s.when.is.includes(now(s.when.id))));
  return one ? `cover-${one.id}-${now(one.id)}.jpg` : covers.includes('cover.jpg') ? 'cover.jpg' : '';
}

// Whether a file's path is one a mod can have at all: plain letters, no hidden file, no way out of its folder.
const named = (path) => NAME.test(path) && !path.split('/').some((p) => p === '' || p === '.' || p === '..' || p.startsWith('.'));
// Whether a mod keeps this file (its path inside the mod). The rule is the kit's packer's, to the
// letter (goesIn in modkit/tools/pack.mjs: a test packs one folder with both), since the same folder
// must give the same zip from both:
//   never  a name any part of which starts with a dot; anything under the top folders shots,
//          screenshots, docs, test, tests, node_modules, src and build; videos and archives, and pictures other than those named here
//   at the top  mod.json, README.md, any *.luau, any name that starts with LICENSE, and its covers
//          (cover.jpg, cover-<option>-<n>.jpg: the one kind of picture a mod keeps), and sounds.json
//   below  everything under assets/ (its .png and .jpg too: a mod draws them) and under bin/ (a program mod's built files), and the .wav files under sounds/
// and nothing else. (So a theme's own files are under assets/.)
const isPicture = (path) => /^assets\/.*\.(png|jpe?g)$/i.test(path), isModel = (path) => isPicture(path) || /^assets\/.*\.glb$/i.test(path);
export function kept(path) {
  const parts = path.split('/');
  if (parts.some((p) => p === '' || p.startsWith('.'))) return false;
  if (isCover(path)) return path.endsWith('.jpg');
  if (/^(shots|screenshots|docs|test|tests|node_modules|src|build)\//i.test(path) || (/\.(png|jpe?g|gif|webp|mp4|mov|zip|gz|xz|7z)$/i.test(path) && !isPicture(path))) return false;
  if (parts.length === 1) return path === 'mod.json' || path === 'sounds.json' || path === 'README.md' || path.endsWith('.luau') || path.startsWith('LICENSE');
  return parts[0] === 'assets' || parts[0] === 'bin' || (parts[0] === 'sounds' && path.endsWith('.wav'));
}
// The most a file of a mod may be: 2 MB, a built program under bin/ 4 MB, a model or a picture under assets/ 32 MB, a script 256 KB, mod.json 32 KB.
const mostOf = (path) => (path === 'mod.json' ? MOST_MANIFEST : path.startsWith('bin/') ? MOST_BIN : path.endsWith('.luau') ? MOST_SCRIPT : isModel(path) ? MOST_MODEL : MOST_FILE);
const sizeOf = (n) => (n >= 1 << 20 ? `${n >> 20} MB` : `${n >> 10} KB`);
// Whether a file of this size is one a mod may have.
export const fits = (path, size) => size <= mostOf(path);
// What is wrong with a file a mod keeps (its path inside the mod, its size), in a sentence; '' when
// nothing is. Such a mod is refused whole, as the kit's packer refuses it: with the file left out it
// would be another mod.
export function wrongWith(path, size) {
  if (!named(path)) return `A file in it has a name a mod cannot have (${path.slice(0, 60)}): ${NAME.test(path) ? 'no part of a name starts with a dot' : 'a name has only A-Z a-z 0-9 _ - . and /, 120 at the most'}.`;
  if (!fits(path, size)) return `${path} is too large for a mod: ${path === 'mod.json' ? 'mod.json' : path.startsWith('bin/') ? 'a file under bin/' : path.endsWith('.luau') ? 'a script' : isModel(path) ? 'a model or a picture' : 'a file'} is ${sizeOf(mostOf(path))} at the most.`;
  return '';
}

// Its options, as far as its picture goes by them: [{ id, def, when: { id, is: [values] } or null }]
function settingsOf(list) {
  return (Array.isArray(list) ? list : []).filter((s) => typeof s?.id === 'string').map((s) => {
    const by = s.when && typeof s.when === 'object' ? Object.entries(s.when)[0] : null;
    return { id: s.id, def: Number(s.default ?? 0) || 0, when: by ? { id: by[0], is: [by[1]].flat().map(Number) } : null };
  });
}

// What is wrong with a text of mod.json as the goggles take one (kestrel-gnd armod/package.cpp, Reader::text), in a
// sentence; '' when nothing is. They take text in quotes of so many bytes at the most, as it is written in the file
// (UTF-8: a letter outside A-Z is two bytes or more), with no line break and no control character in it.
function textWrong(key, value, most) {
  if (typeof value !== 'string') return `mod.json: "${key}" must be text in quotes.`;
  if (te.encode(value).length > most) return value.length > most ? `mod.json: "${key}" is over ${most} characters.`
    : `mod.json: "${key}" is too long for the goggles: ${most} characters at the most, and a letter outside A-Z counts as two or more.`;
  if (/[\u0000-\u001f\u007f]/.test(value)) return `mod.json: "${key}" has a line break or a control character in it.`;
  return '';
}

// mod.json's text as { kind, id, name, version, author, licence, devices, api, help (what it is), settings (settingsOf), engine: what
// "engine" says or null when there is none }, or an Error saying what is wrong. (Whether the kind is one known here, and
// what it needs, is packFiles': it has the files.) What the goggles are sure to refuse of its "format", "name", "version",
// "author" and "licence" is refused here, with the reason: they would say it only once all of the mod was sent.
// content: what the Map Editor can make for it, as it is written (courses/items.js reads it); courses: it flies race courses.
const MOST_CONTENT = 16384;
export function readManifest(text) {
  let m;
  try { m = JSON.parse(text); } catch (e) { throw new Error(`mod.json is not right: ${e.message}`); }
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('mod.json is not a mod’s.');
  if (!('format' in m)) throw new Error('mod.json: "format" is missing: write "format": 1.');
  if (m.format !== 1) throw new Error(Number.isInteger(m.format) ? `mod.json: "format" ${m.format} is one this Companion does not know. It may need a newer Companion.` : 'mod.json: "format" must be the number 1.');
  if (typeof m.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/.test(m.id)) throw new Error('mod.json: "id" must be 2 to 32 of a-z 0-9 and -.');
  if (typeof m.name !== 'string' || !m.name.trim()) throw new Error('mod.json: "name" is missing.');
  if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version)) throw new Error('mod.json: "version" must be three numbers, like 1.0.0.');
  // (a mod's licence is under "licence", or "license" when there is no "licence": the goggles read the one)
  const licence = 'licence' in m ? 'licence' : 'license';
  const wrong = textWrong('name', m.name, 24) || textWrong('version', m.version, 16) || ('author' in m && textWrong('author', m.author, 48)) || (licence in m && textWrong(licence, m[licence], 48));
  if (wrong) throw new Error(wrong);
  if (!Array.isArray(m.devices) || !m.devices.length || m.devices.some((d) => typeof d !== 'string')) throw new Error('mod.json: "devices" must list where it runs.');
  return { kind: kindOf(m.kind), id: m.id, name: m.name.trim().slice(0, 24), version: m.version, author: typeof m.author === 'string' ? m.author.slice(0, 48) : '',
    licence: typeof m.licence === 'string' ? m.licence.slice(0, 48) : '', devices: m.devices, api: typeof m.api === 'string' ? m.api : '',
    help: typeof m.card?.help === 'string' ? m.card.help.slice(0, 400) : '', settings: settingsOf(m.settings),
    engine: 'engine' in m ? (typeof m.engine === 'string' ? m.engine : '') : null,
    ...(Array.isArray(m.content) && JSON.stringify(m.content).length <= MOST_CONTENT ? { content: m.content } : {}), ...(Array.isArray(m.uses) && m.uses.includes('courses') ? { courses: true } : {}) };
}

// Whether a mod's "devices" lists this receiver ("caddx-ascent-vrx-pro") or its chip ("rk3568").
export const runsOn = (devices, device, soc) => devices.includes(device) || devices.includes(`soc:${soc}`);

const byBytes = (a, b) => {
  for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// The zip of these files ({ path: Uint8Array }) as the kit's contract has it, whatever order they were
// given in: mod.json first, the others in the byte order of their names, each one stored as it is
// (nothing packed small), dated 1980-01-01, with no extra field and no comment. A local header is 30
// bytes (signature, 20, 0x0800, 0, 0, 0x21, CRC-32, size, size, the name's length, 0), then the name and
// the bytes; a central record is 46 (signature, 20, the same ten, then zeros and where its local header
// is) and the name; the end record is 22.
export async function zipOf(files) {
  const all = Object.keys(files).map((path) => ({ path, name: te.encode(path), data: files[path] }));
  all.sort((a, b) => (b.path === 'mod.json') - (a.path === 'mod.json') || byBytes(a.name, b.name));
  const local = all.reduce((n, f) => n + 30 + f.name.length + f.data.length, 0), central = all.reduce((n, f) => n + 46 + f.name.length, 0);
  const out = new Uint8Array(local + central + 22), v = new DataView(out.buffer);
  const fill = (at, f) => {
    v.setUint16(at, 20, true); v.setUint16(at + 2, 0x0800, true); v.setUint16(at + 4, 0, true);
    v.setUint16(at + 6, 0, true); v.setUint16(at + 8, 0x21, true);
    v.setUint32(at + 10, crc32(f.data), true); v.setUint32(at + 14, f.data.length, true); v.setUint32(at + 18, f.data.length, true); v.setUint16(at + 22, f.name.length, true);
  };
  let at = 0, cd = local;
  for (const f of all) {
    v.setUint32(cd, 0x02014b50, true); v.setUint16(cd + 4, 20, true); fill(cd + 6, f); v.setUint32(cd + 42, at, true);
    out.set(f.name, cd + 46); cd += 46 + f.name.length;
    v.setUint32(at, 0x04034b50, true); fill(at + 4, f);
    out.set(f.name, at + 30); out.set(f.data, at + 30 + f.name.length); at += 30 + f.name.length + f.data.length;
  }
  v.setUint32(cd, 0x06054b50, true); v.setUint16(cd + 8, all.length, true); v.setUint16(cd + 10, all.length, true); v.setUint32(cd + 12, central, true); v.setUint32(cd + 16, local, true);
  return out;
}

// The SHA-256 of these bytes, as 64 hex digits: what says which zip a release's is.
export async function sha256Of(bytes) {
  let subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    // (Node 18 keeps it in a module; a page that is not on https has none)
    try { subtle = (await import('node:crypto')).webcrypto.subtle; } catch { throw new Error('This page cannot work out a file’s SHA-256 here: open it over https.'); }
  }
  return Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// A mod's mark as the goggles work it out (the 8 digits of their "mod.ID: VERSION MARK ok"), over its
// files ({ name: Uint8Array }) in the byte order of their names, whatever order they were given in:
// the same mark is the same files.
export function markOf(files) {
  const rotl = (c) => ((c << 1) | (c >>> 31)) >>> 0;
  const named = Object.keys(files).map((name) => ({ name: te.encode(name), data: files[name] }));
  named.sort((a, b) => byBytes(a.name, b.name));
  let c = 0;
  for (const f of named) {
    c = (crc32(f.name) ^ rotl(c)) >>> 0;
    c = (crc32(f.data) ^ rotl(c)) >>> 0;
  }
  return c.toString(16).padStart(8, '0');
}

// What a mod's kind needs of its files (their names), or an Error saying what is missing. Answers the
// chips it is for: a program mod's are the ones it has a built file for (bin/<chip>/main), any other
// mod's the ones its "devices" names ("soc:rk3568"). A build for a computer (bin/pc/) is in no mod.
function chipsOf(manifest, names) {
  if (names.some((p) => p.startsWith('bin/pc/'))) throw new Error('It has a program built for a computer in it (bin/pc/): that is never part of a mod.');
  const built = names.map((p) => p.split('/')).filter((p) => p.length === 3 && p[0] === 'bin' && p[2] === 'main').map((p) => p[1]);
  for (const soc of built) if (!SOC.test(soc)) throw new Error(`bin/${soc.slice(0, 40)}/main: a chip’s folder is named like "rk3568" (a-z 0-9 -).`);
  if (manifest.kind === 'ar-game') {
    if (manifest.engine === 'program') {
      if (!built.length) throw new Error('A mod with a program of its own needs one built for the goggles’ chip (bin/<chip>/main): this one has none.');
      return built.sort();
    }
    if (manifest.engine !== 'luau') throw new Error('mod.json: "engine" must be "luau" or "program".');
    if (!names.includes('main.luau')) throw new Error('There is no main.luau beside mod.json: that is where a mod’s rules are.');
  } else if (manifest.kind === 'theme') {
    const script = names.find((p) => /\.luau$/i.test(p)), program = names.find((p) => p.startsWith('bin/'));
    if (script) throw new Error(`A theme runs no code: this one has a script in it (${script}).`);
    if (program) throw new Error(`A theme runs no code: this one has a program in it (${program}).`);
    if (manifest.engine !== null) throw new Error('A theme runs no code: its mod.json must have no "engine".');
  } else throw new Error(`This is a mod of a kind this Companion does not know ("${manifest.kind.slice(0, 32)}"). It may need a newer Companion.`);
  return manifest.devices.map((d) => /^soc:([a-z0-9][a-z0-9-]{0,47})$/.exec(d)?.[1]).filter(Boolean);
}

// What packFiles and packZip answer, of a mod's files ({ path: Uint8Array }) and its zip.
// notes: what was said of the covers that were left out (none of those is among the files).
async function answer(manifest, files, zip, left, untouched, notes = []) {
  const names = Object.keys(files), socs = chipsOf(manifest, names);
  const covers = Object.fromEntries(names.filter(isCover).map((p) => [p, files[p]]));
  if (names.length > MOST_FILES) throw new Error(`It has over ${MOST_FILES} files.`);
  let total = 0, scripts = 0;
  for (const p of names) {
    const wrong = wrongWith(p, files[p].length);
    if (wrong) throw new Error(wrong);
    total += files[p].length;
    if (p.endsWith('.luau')) scripts += files[p].length;
  }
  if (scripts > MOST_SCRIPTS) throw new Error(`Its scripts are over ${sizeOf(MOST_SCRIPTS)} together: too much for a mod.`);
  if (total > MOST_UNPACKED) throw new Error(`Its files are over ${sizeOf(MOST_UNPACKED)} together: too much for a mod.`);
  // mod.json first, then main.luau if it has one: what the goggles read first
  const first = ['mod.json', 'main.luau'].filter((p) => files[p]), order = [...first, ...names.filter((p) => !first.includes(p)).sort()];
  zip ??= await zipOf(files);
  if (zip.length > MOST_ZIP) throw new Error(`It is ${Math.ceil(zip.length / (1 << 20))} MB: over ${MOST_ZIP >> 20} MB is too large to be a mod.`);
  return { manifest, zip, files: order, left, mark: markOf(files), sha256: await sha256Of(zip), size: zip.length, socs, untouched, covers, notes };
}

// From files by their paths ({ path: Uint8Array }), mod.json at the top or under folders (the
// shallowest is taken): { manifest, zip: the kit's zip of what is kept, files: the paths kept, left: the
// ones left out, mark: markOf of what is in the zip, sha256 and size: the zip's, socs: the chips
// it is for (chipsOf), untouched: false (true from packZip, for a zip answered as it came), covers: its
// pictures that can be shown { name: Uint8Array }, notes: what is said of the ones that cannot }. A file
// that is kept and cannot be in a mod (its name, its size) refuses the mod. A cover that cannot be shown
// only goes: it is left out and said, as the kit's packer does.
export async function packFiles(all) {
  const paths = Object.keys(all), tops = paths.filter((p) => p === 'mod.json' || p.endsWith('/mod.json')).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  const inside = paths.filter((p) => /\.zip$/i.test(p)).length;
  if (!tops.length && inside) throw new Error(`There is no mod.json in it, but ${inside === 1 ? 'another zip' : `${inside} other zips`}: unpack it, and choose one of those.`);
  if (!tops.length) throw new Error('There is no mod.json in it: a mod is a folder with mod.json at its top.');
  const root = tops[0].slice(0, -'mod.json'.length);
  const manifest = readManifest(td.decode(all[tops[0]]));
  const files = Object.create(null), left = [], notes = [];   // (a file may have any name: "constructor" is one like another)
  for (const p of paths.filter((x) => x.startsWith(root)).sort()) {
    const inside = p.slice(root.length);
    const bad = isCover(inside) ? coverProblem(inside, all[p]) : '';
    if (bad) { left.push(inside); notes.push(`“${inside}” is not shown: ${bad}.`); continue; }
    if (!kept(inside)) { left.push(inside); continue; }
    files[inside] = all[p];
  }
  return answer(manifest, files, null, left, false, notes);
}

// Every file of a zip (a Blob): { name: Uint8Array }, in the zip's order. whole: false when one was
// too large to be a mod's and is not unpacked (it is there as a file one byte over the most: left out
// by its name, or what the mod is refused for).
// (One file for all of those: a zip of many large ones is not that many times 32 MB here. A model or a picture may be
// larger than anything else, wherever it is in the zip: which folder is the mod's is not known yet.)
const over = {}, mostIn = (name) => (/\.(glb|png|jpe?g)$/i.test(name) ? MOST_MODEL : MOST_BIN);
async function unpack(blob) {
  let entries;
  try { entries = await zipEntries(blob); } catch (e) { throw new Error(`This is not a zip that can be read: ${e.message}`); }
  // (every file it lists counts, read or not: one left out for its size is still named on the card)
  if (entries.filter((e) => !e.name.endsWith('/')).length > 2000) throw new Error('This zip has too many files to be a mod.');
  const files = Object.create(null);
  let total = 0, whole = true;
  for (const e of entries) {
    if (e.name.endsWith('/')) { whole = false; continue; }
    const most = mostIn(e.name);
    if (e.size > most) { files[e.name] = over[most] ??= new Uint8Array(most + 1); whole = false; continue; }
    if ((total += e.size) > MOST_UNPACKED) throw new Error('This zip holds too much to be a mod.');
    if (e.name in files || e.method !== 0) whole = false;
    files[e.name] = await zipExtract(blob, e);
  }
  return { files, whole: whole && entries[0]?.name === 'mod.json' };
}
// The files of a zip that is a mod's: { name: Uint8Array }.
export const filesOfZip = async (bytes) => (await unpack(new Blob([bytes]))).files;

// From a zip (a Blob). One that is the kit's own already (a release's file: packing its files again
// gives the very same bytes) is answered as it came, untouched: true and zip its own bytes, and a file
// in it that a mod cannot have refuses all of it, since leaving one out would make another zip. Any
// other (a repository's "Download ZIP" with a folder round everything, a zip made by hand) is packed
// again from what a mod keeps of it.
export async function packZip(blob) {
  const { files, whole } = await unpack(blob);
  if (whole && blob.size <= MOST_ZIP) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // (the kit's packer leaves out a cover that cannot be shown: a zip with one in it is not the kit's own)
    if (same(bytes, await zipOf(files)) && !Object.keys(files).some((f) => isCover(f) && coverProblem(f, files[f]))) {
      const manifest = readManifest(td.decode(files['mod.json']));
      return answer(manifest, files, bytes, [], true);
    }
  }
  return packFiles(files);
}
