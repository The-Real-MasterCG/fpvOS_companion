// The mods on a goggle (fpvOS ModKit), over the HUD layout's two commands (hud-config.js). kestrel-gnd
// keeps them and checks each one again. A goggle that does not name the page "mods" has none of it, and
// is not asked.
//
// A mod goes over as a zip, in parts of text; the goggles put it on only when all of it came, is a
// mod, is for them, and runs. There are three ages of goggles:
//   - the first send no "takes." line: every mod on them is an AR game, and they are never told where
//     one came from;
//   - those that say which kinds of mod they take ("takes.KIND: HEADING") also keep where a mod came
//     from when it was read from a repository at a commit: "mods: from github:OWNER/REPO@COMMIT REF",
//     sent before "mods: install";
//   - those that say which engines they run ("engines: luau program") take a release: "mods: from
//     github:OWNER/REPO@TAG sha256:HEX" names the zip itself, and they refuse the mod when the zip that
//     came is not that one. They also say each mod's zip's SHA-256 ("sum.ID") and take up to "most:"
//     bytes (32 MB onto an SD card, 4 MB without one; less before).
// Each is sent what it takes and no more.
//
// No browser APIs: the page and the Node tests share this file.
import { exchangeConfig, endShow, readHudConfig } from '../hud-config.js';
import { CMD } from '../transports/ascent.js';
import { crc32 } from '../checksum.js';
import { filesOfZip, kindOf, markOf } from './pack.js';

export const PAGE = 'mods';
export const MAX_REQUEST = 4000;   // what the updater takes (fpvOS receiver.c)
const PART = 2850;                 // bytes of the zip in one request: 3800 of base64 and its line ends
const ID = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/, MARK = /^[0-9a-f]{8}$/, KIND = /^[a-z0-9][a-z0-9-]{0,31}$/;

// Where a mod came from, as the goggles keep it, in one of two forms:
//   "github:OWNER/REPO@TAG sha256:<64 hex>"    a release: its tag and its zip   <-> { owner, repo, tag, sha256 }
//   "github:OWNER/REPO@<40 hex commit> REF"    read file by file at a commit (REF: the tag or branch, or
//                                              none)                            <-> { owner, repo, commit, ref }
// null: neither. One line of 260 characters at the most. Its words are the ones the goggles take
// (kestrel-gnd armod/library.cpp from_ok), and no more: an owner is A-Z a-z 0-9 and -, 39 at the most,
// and a tag or branch has no @ and no : in it. A line they would refuse is never written.
const WHERE = 'github:([A-Za-z0-9-]{1,39})\\/([A-Za-z0-9._-]{1,80})@', WORD = '[A-Za-z0-9._\\/-]{1,100}';
const FROM_RELEASE = new RegExp(`^${WHERE}(${WORD}) sha256:([0-9a-f]{64})$`), FROM_COMMIT = new RegExp(`^${WHERE}([0-9a-f]{40})(?: (${WORD}))?$`);
export const FROM_MOST = 260;
export function parseFrom(text) {
  const t = (text ?? '').trim();
  if (t.length > FROM_MOST) return null;
  let m = FROM_RELEASE.exec(t);
  if (m) return { owner: m[1], repo: m[2], tag: m[3], sha256: m[4] };
  m = FROM_COMMIT.exec(t);
  return m ? { owner: m[1], repo: m[2], commit: m[3], ref: m[4] ?? '' } : null;
}
// The line for either form; '' when it cannot be written. (At a commit, a tag or branch with a character
// the goggles do not take is left out: the commit says it all. A release has no such way out.)
export function fromText(from) {
  if (from?.sha256 != null) {
    const text = `github:${from.owner}/${from.repo}@${from.tag} sha256:${from.sha256}`;
    return parseFrom(text)?.sha256 ? text : '';
  }
  const base = `github:${from?.owner}/${from?.repo}@${from?.commit}`;
  return parseFrom(`${base} ${from?.ref ?? ''}`)?.commit ? `${base}${from.ref ? ` ${from.ref}` : ''}` : parseFrom(base)?.commit ? base : '';
}

export const modsSupported = async (session) => (await readHudConfig(session)).pages.includes(PAGE);

async function readPage(session) {
  let text = '';
  try {
    for (let part = 1, of = 1; part <= of; part++) {
      await exchangeConfig(session, CMD.SET_CONFIG, `show: ${PAGE} ${part}\n`);
      const got = await exchangeConfig(session, CMD.GET_CONFIG);
      const [format, head, ...rest] = got.split('\n');
      const m = /^page: (\S+) (\d+) (\d+)$/.exec(head ?? '');
      if (format !== 'format: 1' || !m || m[1] !== PAGE || Number(m[2]) !== part || Number(m[3]) > 99) throw new Error('The goggles did not send it whole: try again.');
      of = Number(m[3]);
      text += rest.join('\n');
    }
  } finally {
    await endShow(session).catch(() => {});   // (it goes back by itself in a few seconds if this is lost)
  }
  return text;
}

// The repository a game that comes with the goggles is released from (armod/library.cpp home_repo: the goggles take an update of it
// from nowhere else), and whether that is where a release is from.
export const homeRepo = (id) => `gehee/fpvOS_mod_ar_${id.replace(/^ar-/, '').replaceAll('-', '_')}`;
export const fromHome = (id, from) => !!from?.sha256 && `${from.owner}/${from.repo}`.toLowerCase() === homeRepo(id).toLowerCase();

// { api, device, soc, most, keeps, list: [{ id, name, version, by, mark, ok, why, card, kind, from, sum }], own: [{ id, name, version }],
//   takes: [{ kind, name }]: the kinds of mod these goggles take, each with their heading for it, in their order ([] from goggles
//   of before kinds: all they have are AR games), later: the same for kinds they know of and do not take yet,
//   engines: what an AR game's "engine" may be on them (goggles that send none run only 'luau'), releases: whether they take a
//   release's origin (they sent "engines:"), most: the largest zip they take over USB,
//   a mod's kind: 'ar-game' unless they say another, from: where it came from (parseFrom) or null, sum: its zip's SHA-256 as
//   they store it (not there when they say none: a folder, or goggles from before),
//   keeps: where a mod put on now goes: 'card' (the goggles' SD card, which an update of fpvOS does not touch), 'goggles'
//   (their own memory, with no card to write on), '' from goggles that keep the two apart (a card's mods are not theirs to change),
//   updates: whether a newer version of a game that came with them goes on in its place. Such a one is no mod of the list's: its game in
//   own has { version: the one that is played, included: the one that came, update: { version, mark, ok, why, card, from, sum } },
//   now: the id of the pilot's mod that is on, or '', last: why the last change was refused, or '' }
export function parseList(text) {
  const out = { api: '', device: '', soc: '', most: 0, keeps: '', takes: [], later: [], engines: ['luau'], releases: false, updates: false, list: [], own: [], now: '', last: '' };
  const said = new Map();
  for (const line of text.split('\n')) {
    const at = line.indexOf(': ');
    if (at > 0 && !said.has(line.slice(0, at))) said.set(line.slice(0, at), line.slice(at + 2).trim());
  }
  const word = (key, re) => (re.test(said.get(key) ?? '') ? said.get(key) : '');
  out.api = word('api', /^\d+\.\d+$/); out.device = word('device', /^[a-z0-9-]{1,40}$/); out.soc = word('soc', /^[a-z0-9]{1,16}$/);
  out.most = Number(word('most', /^\d{1,8}$/)) || 0;
  out.keeps = word('keeps', /^(card|goggles)$/);
  if (said.has('engines')) {
    out.releases = true;
    out.engines = [...new Set(said.get('engines').split(/\s+/).filter((w) => /^[a-z0-9-]{1,16}$/.test(w)))].slice(0, 8);
  }
  out.updates = said.get('updates') === 'own';
  out.last = (said.get('last') ?? '').slice(0, 300);
  for (const [key, value] of said) {
    const k = /^(takes|later)\.(\S+)$/.exec(key);
    if (k) { if (KIND.test(k[2]) && value) out[k[1]].push({ kind: kindOf(k[2]), name: value.slice(0, 40) }); continue; }
    const m = /^(mod|own)\.(\S+)$/.exec(key);
    if (!m || !ID.test(m[2])) continue;
    const id = m[2], name = (said.get(`name.${id}`) || id).slice(0, 40);
    if (m[1] === 'own') { out.own.push({ id, name, version: value.split(' ')[0] }); continue; }
    const [version, mark, state] = value.split(' ');
    if (!MARK.test(mark ?? '')) continue;
    out.list.push({ id, name, version, by: (said.get(`by.${id}`) ?? '').slice(0, 48), mark, ok: state === 'ok', why: state === 'ok' ? '' : (said.get(`why.${id}`) || 'It cannot be played.').slice(0, 80),
      card: said.get(`at.${id}`) === 'card', kind: kindOf(said.get(`of.${id}`)).slice(0, 32), from: parseFrom(said.get(`from.${id}`)),
      ...(/^[0-9a-f]{64}$/.test(said.get(`sum.${id}`) ?? '') ? { sum: said.get(`sum.${id}`) } : {}) });
  }
  if (out.updates) for (const game of out.own) {
    const x = out.list.find((m) => m.id === game.id && (m.ok || fromHome(m.id, m.from)));
    if (!x) continue;
    const { version, mark, ok, why, card, from, sum } = x;
    Object.assign(game, { version: ok ? version : game.version, included: game.version, update: { version, mark, ok, why, card, from, ...(sum ? { sum } : {}) } });
    out.list.splice(out.list.indexOf(x), 1);
  }
  if (out.list.some((x) => x.id === said.get('now'))) out.now = said.get('now');
  return out;
}

export const readList = async (session) => parseList(await readPage(session));

// A change; when the goggles refuse it, their reason in full (an answer has room for 63 characters:
// the list has all of it).
async function change(session, text) {
  try { await exchangeConfig(session, CMD.SET_CONFIG, text); } catch (e) {
    let whole = '';
    try { whole = (await readList(session)).last; } catch { /* the short one, then */ }
    throw new Error(sentence(whole.length > e.message.length ? whole : e.message));
  }
}
const sentence = (s) => { const t = s.replace(/^error: /, '').trim(); return t ? `${/^[\w-]+\.\w/.test(t) ? t[0] : t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}` : 'The goggles refused it.'; };   // ("mod.json: ..." keeps its small m)

const base64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/(.{76})/g, '$1\n');
};

// What these goggles (parseList's answer) are told of where a mod came from: '' for none.
// from: a release ({ owner, repo, tag, sha256 }) or a commit ({ owner, repo, commit, ref }); commit: for a
// release, the commit its tag names, when that is known. Goggles that take releases are told either as
// it is. Those from before releases take a commit only: a release is told to them as its commit and
// tag when the commit is known, and not at all when it is not. The first goggles are told nothing.
export function fromFor(list, from, commit = '') {
  if (!from) return '';
  if (list.releases) return fromText(from);
  if (!list.takes.length) return '';
  return fromText(from.sha256 != null ? { owner: from.owner, repo: from.repo, commit, ref: from.tag } : from);
}

// A size in words, as MB from 1 MB up.
export const sizeWords = (bytes) => (bytes >= 1 << 20 ? `${(bytes / (1 << 20)).toFixed(1).replace(/\.0$/, '')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
// Why a zip of this size does not go on these goggles over USB; '' when it does. what: the mod, in the sentence.
// They say what they take themselves (most): with an SD card in it is far more than without one.
export function tooLarge(what, bytes, l) {
  if (!l.most || bytes <= l.most) return '';
  const most = sizeWords(l.most), has = sizeWords(bytes) === most ? `just over ${most}` : sizeWords(bytes);
  return l.keeps === 'goggles' ? `${what} is ${has}, so it needs an SD card in the goggles: without one they take ${most} at the most. Put a card in, then press Read again.`
    : `${what} is ${has}, and these goggles take ${most} at the most over USB. Put its zip in the folder fpvos/mods on the goggles’ SD card, or update their fpvOS.`;
}

// Puts a mod's zip (pack.js) on the goggles, in the place of the one with its id if there is one.
// from: where it was read from (sources.js), told to goggles that keep it (fromFor); with none (a zip
// file) they forget what they kept for a mod of that id. Resolves with the list as it is then.
export async function sendMod(session, zip, { from = null, commit = '', onProgress = () => {}, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const before = await readList(session);
  const large = tooLarge('This mod', zip.length, before);
  if (large) throw new Error(large);
  await change(session, `${PAGE}: begin ${zip.length} ${crc32(zip).toString(16).padStart(8, '0')}\n`);
  const parts = Math.ceil(zip.length / PART);
  for (let n = 1; n <= parts; n++) {
    const text = `${PAGE}: part ${n}\n${base64(zip.subarray((n - 1) * PART, n * PART))}\n`;
    if (text.length > MAX_REQUEST) throw new Error('A part of it does not fit a request.');
    await change(session, text);
    onProgress(n / parts);
  }
  const came = fromFor(before, from, commit);
  if (came) await change(session, `${PAGE}: from ${came}\n`);
  try { await change(session, `${PAGE}: install\n`); } catch (e) {
    // (the goggles have three seconds for an answer, and checking a large mod takes longer: whether it went on is in their list)
    if (!/did not answer/.test(e.message)) throw e;
    return installed(session, markOf(await filesOfZip(zip)), e, wait);
  }
  return readList(session);
}
// The list, once a mod that was being checked is on: asked for a minute. Not on by then, or refused: the reason.
// (By its files' mark: they work out a zip's SHA-256 only for a release.)
async function installed(session, mark, late, wait) {
  for (let n = 0; n < 30; n++) {
    await wait(2000);
    let l;
    try { l = await readList(session); } catch { continue; }   // (busy with it still)
    if (l.last) throw new Error(sentence(l.last));
    if ([...l.list, ...l.own.map((g) => g.update ?? {})].some((m) => m.mark === mark)) return l;
  }
  throw late;
}

export async function deleteMod(session, { id, mark }) {
  await change(session, `${PAGE}: delete ${id} ${mark}\n`);
  return readList(session);
}
// The one that is on in the goggles; null: none of the pilot's.
export async function chooseMod(session, id) {
  await change(session, `${PAGE}: choose ${id ?? 'none'}\n`);
  return readList(session);
}
