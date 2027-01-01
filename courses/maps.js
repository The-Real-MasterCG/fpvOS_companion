// The pilot's maps for mods, kept on a goggle (fpvOS on the Ascent VRX Pro), over the HUD layout's two commands
// (hud-config.js). kestrel-gnd keeps them and checks each one again (hud/ar_maps_page.hpp has what it says and
// takes). A goggle that does not name the page "maps" has none of it, and is not asked.
//
// What can be made is the goggles' to say too: which mods take a map, and what each lets the pilot place. The list
// says nothing of where a map is; a map's file does, and is read only when asked for. Nothing here goes to the
// page's log but names of what was done: no place, no map's text.
//
// No browser APIs: the page and the Node tests share this file.
import { exchangeConfig, readHudConfig } from '../hud-config.js';
import { CMD } from '../transports/ascent.js';
import { crc32 } from '../checksum.js';
import { MAX_REQUEST, readPage } from './goggles.js';
import { readMaps } from './items.js';

export const PAGE = 'maps';
const PART = 2850;   // bytes of the file in one request: 3800 of base64 and its line ends
const NAME = '[a-z0-9_-]{2,32}', ID = '[a-z0-9_-]{1,32}';

export const mapsSupported = async (session) => (await readHudConfig(session)).pages.includes(PAGE);

// { most: bytes a map can have, kinds: [{ key: 'mod/which', mod, which, title: the mod's name, name, list: [{ id, name,
// things, mark, why: why it cannot be played, or '' }], now: the id of the one played on, or '' }] }
export function parseList(text) {
  const kinds = new Map(), titles = new Map();
  let most = 0;
  for (const line of text.split('\n')) {
    let m = /^most: (\d+)$/.exec(line);
    if (m) { most = Number(m[1]); continue; }
    m = new RegExp(`^mod\\.(${NAME}): (.+)$`).exec(line);
    if (m) { titles.set(m[1], m[2].trim().slice(0, 40)); continue; }
    m = new RegExp(`^(takes|now)\\.(${NAME})\\.(${NAME}): ?(.*)$`).exec(line);
    if (m) {
      const key = `${m[2]}/${m[3]}`, k = kinds.get(key);
      if (m[1] === 'takes' && !k) kinds.set(key, { key, mod: m[2], which: m[3], title: titles.get(m[2]) ?? m[2].toUpperCase(), name: m[4].trim().slice(0, 24) || m[3].toUpperCase(), list: [], now: '' });
      else if (m[1] === 'now' && k?.list.some((x) => x.id === m[4])) k.now = m[4];
      continue;
    }
    m = new RegExp(`^(map|name|why)\\.(${NAME})\\.(${NAME})\\.(${ID}): ?(.*)$`).exec(line);
    const k = m && kinds.get(`${m[2]}/${m[3]}`), one = k?.list.find((x) => x.id === m[4]), said = m?.[5].trim();
    if (!k) continue;
    if (m[1] === 'map') { const t = /^(\d+) ([0-9a-f]{8})$/.exec(said); if (t && !one) k.list.push({ id: m[4], name: m[4], things: Number(t[1]), mark: t[2], why: '' }); }
    else if (one && said) one[m[1]] = said.slice(0, 80);
  }
  return { most, kinds: [...kinds.values()] };
}
export const readList = async (session) => parseList(await readPage(session, PAGE));

// What the mod lets the pilot place (items.js's readMaps); null: nothing this page can make. (A line of it longer than
// the goggles' answer can be is "settings not readable": that mod's fault, and no reason to leave out the others.)
export async function readDecl(session, { mod, which }) {
  let j = null;
  try { j = JSON.parse(await readPage(session, `${PAGE}/${mod}/${which}`)); } catch (e) { if (!(e instanceof SyntaxError) && e.message !== 'settings not readable') throw e; }
  return readMaps([j]).find((d) => d.id === which) ?? null;
}
// A map's file; items.js's parseMap checks it: it came from the goggles, but may have come to them from anyone.
export const readMap = (session, { mod, which }, id) => readPage(session, `${PAGE}/${mod}/${which}/${id}`);

const sentence = (s) => { const t = s.replace(/^error: /, '').trim(); return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}` : 'The goggles refused it.'; };
async function change(session, text) {
  if (text.length > MAX_REQUEST) throw new Error('This does not fit a request.');
  try { return await exchangeConfig(session, CMD.SET_CONFIG, `${PAGE}: ${text}`); } catch (e) { throw new Error(sentence(e.message)); }
}
const base64 = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/(.{76})/g, '$1\n');
const markOf = (bytes) => crc32(bytes).toString(16).padStart(8, '0');

// Puts a map's file on the goggles: over `over` (one of the list's), or as a new one. The goggles' mark of what they
// kept is that of what was sent, or it is an error. Resolves with { most, kinds, id }.
export async function sendMap(session, { mod, which }, text, over = null, onProgress = () => {}) {
  const bytes = new TextEncoder().encode(text), key = `${mod}/${which}`, mark = markOf(bytes), of = (l) => l.kinds.find((k) => k.key === key)?.list ?? [];
  const before = await readList(session), had = new Set(of(before).map((x) => x.id));
  if (before.most && bytes.length > before.most) throw new Error(`This map is too large: ${Math.ceil(bytes.length / 1024)} KB of ${before.most >> 10}.`);
  await change(session, `begin ${bytes.length} ${mark}\n`);
  const parts = Math.ceil(bytes.length / PART);
  for (let n = 1; n <= parts; n++) {
    await change(session, `part ${n}\n${base64(bytes.subarray((n - 1) * PART, n * PART))}\n`);
    onProgress(n / parts);
  }
  await change(session, `save ${mod} ${which} ${over ? `${over.id} ${over.mark}` : 'new'}\n`);
  const after = await readList(session), kept = of(after).find((x) => (over ? x.id === over.id : !had.has(x.id)));
  if (kept?.mark !== mark) throw new Error('What the goggles kept is not what was sent. Save it again.');
  return { ...after, id: kept.id };
}
export async function deleteMap(session, { mod, which }, { id, mark }) {
  await change(session, `delete ${mod} ${which} ${id} ${mark}\n`);
  return readList(session);
}
// The one the mod is played on; null: none, as the mod is without a map.
export async function chooseMap(session, { mod, which }, id) {
  await change(session, `choose ${mod} ${which} ${id ?? 'none'}\n`);
  return readList(session);
}
