// The fpvOS ModKit catalog: the mods that are listed, each with the releases we approved (each by its
// zip's SHA-256), and that passed the kit's own checks. It is one file, catalog.json beside this one, published with the page: made with the kit's
// catalog.mjs from the list kept by hand in tools/mods-list.json (README.md says how). It is read
// when the pilot opens the Mods page with goggles connected, to say which mods have a newer release, and
// again when asked. It comes from the page's own server; nothing is counted or reported anywhere.
//
// What is in it is other people's words. Every field is checked, text is cut to a length, lists are cut
// to a size, and what is not known is left out; none of it is ever run or put in the page as markup.
//
// No browser APIs: the page and the Node tests share this file.
import { KINDS, kindOf } from './pack.js';
import { cannotRun, compareVersions, patient, plain, readRelease, whyNot } from './sources.js';
import { homeRepo } from './goggles.js';
import { readMaps } from '../courses/items.js';

// (from this module's own address: the same revision of the page)
export const CATALOG = new URL('catalog.json', import.meta.url).href;
const REPO = /^[A-Za-z0-9._-]{1,60}\/[A-Za-z0-9._-]{1,80}$/, ID = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/, KIND = /^[a-z0-9][a-z0-9-]{0,31}$/;
// A mod's picture, beside the catalog: the one name the kit's catalog.mjs gives it.
const pictureOf = (id) => `pictures/${id}.jpg`;
const PLAYS = ['gps', 'vision', 'indoor'];
const MOST_TEXT = 4 << 20, MOST_MODS = 500, MOST_RELEASES = 50;

// What a level is called on the page (as on the goggles); a level not known here is not shown at all.
export const LEVELS = { official: 'Official', listed: 'Third-party' };
// What each level means. Listed: we looked at each version that is offered here and approved it.
export const LEVEL_MEANS = { official: 'Made by fpvOS.', listed: 'Approved by fpvOS.' };

// catalog.json's text as { made, mods: [{ repo, level: 'official' | 'listed', id, kind, name, author, summary,
// help: what it is, in full, plays: of 'gps' | 'vision' | 'indoor', options: their names, maps: what the Map Editor can make for it (courses/items.js), courses: it flies race courses, picture: its address on the page's own server, or '',
// releases: newest first, each as sources.js readRelease has it and attested: whether the catalog's
// workflow proved where it was built (GitHub's build record of it), withdrawn: versions taken out by hand }] }, or an Error. A mod
// that is not right is left out, and so is a release that is not right, was not checked, or was withdrawn.
export function readCatalog(text) {
  let j;
  try { j = JSON.parse(text); } catch { j = null; }
  if (!j || typeof j !== 'object' || Array.isArray(j) || !Array.isArray(j.mods)) throw new Error('The catalog cannot be read: it is not as fpvOS ModKit makes it.');
  if (j.format !== 1) throw new Error('The catalog is of a kind this Companion does not know. It may need a newer Companion.');
  const mods = [], seen = new Set();
  for (const m of j.mods.slice(0, MOST_MODS * 4)) {
    if (mods.length >= MOST_MODS) break;
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue;
    if (typeof m.repo !== 'string' || !REPO.test(m.repo) || typeof m.id !== 'string' || !ID.test(m.id) || !Object.hasOwn(LEVELS, m.level)) continue;
    if (m.kind != null && (typeof m.kind !== 'string' || !KIND.test(m.kind))) continue;
    if (seen.has(m.id)) continue;   // (an id is one mod's: the first that has it)
    const withdrawn = Array.isArray(m.withdrawn) ? m.withdrawn.slice(0, 200).filter((v) => typeof v === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v)) : [];
    const releases = (Array.isArray(m.releases) ? m.releases.slice(0, 500) : []).filter((r) => r && r.checked === true && !withdrawn.includes(r.version))
      .flatMap((r) => { const release = readRelease(r); return release ? [{ ...release, attested: r.attested === true }] : []; })
      .sort((a, b) => compareVersions(b.version, a.version)).slice(0, MOST_RELEASES);
    seen.add(m.id);
    mods.push({ repo: m.repo, level: m.level, id: m.id, kind: kindOf(m.kind), name: plain(m.name, 24) || m.id, author: plain(m.author, 48), summary: plain(m.summary, 160),
      help: plain(m.help, 600), plays: PLAYS.filter((p) => Array.isArray(m.plays) && m.plays.includes(p)), options: Array.isArray(m.options) ? m.options.slice(0, 16).map((o) => plain(o, 32)).filter(Boolean) : [], picture: m.picture === pictureOf(m.id) ? new URL(m.picture, CATALOG).href : '', maps: readMaps(m.content), courses: m.courses === true, releases, withdrawn });
  }
  return { made: typeof j.made === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]{5,12}Z$/.test(j.made) ? j.made : '', mods };
}

// The catalog, read from the page's own server. fetch: the page's, or a test's.
export async function fetchCatalog({ fetch = globalThis.fetch } = {}) {
  const NOT_READ = 'The catalog could not be read from here. Try again later.';
  let r;
  try { r = await fetch(CATALOG, patient()); } catch { throw new Error(NOT_READ); }   // (given up after a while: sources.js)
  if (!r.ok) throw new Error(r.status === 404 ? 'The catalog is not there now. Try again later.' : `The catalog could not be read: this page’s server answered ${r.status}.`);
  if (Number(r.headers.get('content-length')) > MOST_TEXT) throw new Error('The catalog cannot be read: it is too large.');
  const text = await r.text().catch(() => { throw new Error(NOT_READ); });
  if (text.length > MOST_TEXT) throw new Error('The catalog cannot be read: it is too large.');
  return readCatalog(text);
}

const sameRepo = (mod, from) => !!from && mod.repo.toLowerCase() === `${from.owner}/${from.repo}`.toLowerCase();
// The catalog's entry of a mod on the goggles, when it came from the listed repository; else undefined.
export const entryFor = (catalog, x) => catalog?.mods.find((m) => m.id === x.id && sameRepo(m, x.from));

// What the catalog offers these goggles (goggles.js parseList's answer; null: any goggles), a mod at a
// time in the catalog's order: [{ mod, release: the newest one they can run (they take its kind, run its
// engine, it is for their chip or names them, its API is not newer than theirs) or null, why: why not,
// when none, was: the mod of that id on the goggles when it came from the listed repository, or null,
// state: 'new' | 'newer' (the release is above the one on them) | 'on' (they have this version, or a
// higher one) }]. One whose id is a game's that came with these goggles has a release for them only when it is
// that very game's (official, from its own repository), newer than the one that came, and they take
// updates (was: that game, as it is played now): they would refuse any other. A mod of that id from a zip or from another repository is not the catalog's (as for
// newerFor): it does not make the catalog's own one "on the goggles", which would hide its Install.
export function offersFor(catalog, goggles) {
  return (catalog?.mods ?? []).map((mod) => {
    const own = goggles?.own?.find((x) => x.id === mod.id) ?? null, came = own?.included ?? own?.version;
    const ours = own && goggles.updates && mod.level === 'official' && mod.repo.toLowerCase() === homeRepo(mod.id).toLowerCase();
    const above = ours ? mod.releases.filter((r) => compareVersions(r.version, came) > 0) : [];
    if (above.length) {
      const release = above.find((r) => !cannotRun(r, mod.kind, goggles)) ?? null;
      const why = release ? '' : whyNot(above[0], mod.kind, goggles).text;
      return { mod, release, why, was: own, state: !release ? 'new' : compareVersions(release.version, own.version) > 0 ? 'newer' : 'on' };
    }
    const release = own ? null : mod.releases.find((r) => !cannotRun(r, mod.kind, goggles)) ?? null;
    // (why none: of the newest; but when a newer fpvOS would run an older one, that is what to say)
    const whys = release ? [] : mod.releases.map((r) => whyNot(r, mod.kind, goggles));
    const why = release ? '' : own ? 'It came with these goggles already.' : whys.length ? (whys.find((w) => w.why === 'api' || w.why === 'engine') ?? whys[0]).text : 'It has no release in the catalog now.';
    const has = goggles?.list?.find((x) => x.id === mod.id) ?? null, was = has && sameRepo(mod, has.from) ? has : null;
    return { mod, release, why, was, state: !was || !release ? 'new' : compareVersions(release.version, was.version) > 0 ? 'newer' : 'on' };
  });
}

// The mods on the goggles (their list) that the catalog has a newer release of, one they can run: no
// request is made. Only a mod that came from the listed repository counts (a mod of the same id from
// a zip or from another repository is not the catalog's). [{ id, name, was: the version on the goggles,
// mod, release, withdrawn: whether the version on them was taken out of the catalog }]
export function newerFor(catalog, list) {
  return offersFor(catalog, list).filter((o) => o.was && o.state === 'newer')
    .map((o) => ({ id: o.mod.id, name: o.was.name, was: o.was.version, mod: o.mod, release: o.release, withdrawn: o.mod.withdrawn.includes(o.was.version) }));
}

// The mods on the goggles whose version was taken out of the catalog by hand, newer one or not: their
// ids. As for newerFor, only one that came from the listed repository.
export const takenBack = (catalog, list) => (catalog?.mods ?? []).flatMap((mod) => {
  const game = list?.own?.find((m) => m.id === mod.id && m.update), x = game ? { id: game.id, ...game.update } : list?.list?.find((m) => m.id === mod.id);
  return x && sameRepo(mod, x.from) && mod.withdrawn.includes(x.version) ? [x.id] : [];
});

// The catalog's mod of this repository ({ owner, repo }), whatever is offered of it; null: it is not listed.
export const listedRepo = (catalog, from) => (from?.repo && catalog?.mods.find((mod) => sameRepo(mod, from))) || null;

// The version the catalog gives these goggles of a listed mod, for one whose address was given. ref: the tag asked for, given when it
// is an approved one they can run; else the newest of those. { release, was: the mod on the goggles it is a newer one of, or null }, or an Error saying why none.
export function approvedOf(catalog, mod, goggles, ref = '') {
  const o = offersFor({ mods: [mod] }, goggles)[0], asked = ref && o.release && mod.releases.find((r) => (r.tag === ref || r.version === ref) && !cannotRun(r, mod.kind, goggles));
  if (!o.release) throw new Error(mod.releases.length ? `${mod.name} is in the catalog, but there is none for these goggles. ${o.why}` : `${mod.name} was taken out of the catalog.`);
  return { release: asked || o.release, was: o.state === 'newer' && !asked ? o.was : null };
}

// The catalog's entry for one zip: the mod and release that name this repository and this SHA-256
// (a zip from no repository, from null: sum, its SHA-256, alone);
// null: it is not listed (or the catalog was not read). { level, attested, mod, release }
export function listedAs(catalog, from, sum = '') {
  if (!from && sum) from = { sha256: sum };
  if (!from?.sha256) return null;
  for (const mod of catalog?.mods ?? []) {
    const release = (!from.repo || sameRepo(mod, from)) && mod.releases.find((r) => r.sha256 === from.sha256);
    if (release) return { level: mod.level, attested: release.attested, mod, release };
  }
  return null;
}

// A kind's heading in the catalog: the goggles' own when they have one, else this Companion's.
export const kindHeading = (kind, goggles) => goggles?.takes?.find((t) => t.kind === kind)?.name ?? goggles?.later?.find((t) => t.kind === kind)?.name ?? KINDS[kind]?.name ?? 'Other';
