// Where a mod comes from when the pilot gives an address: a repository on GitHub, or the address of a
// zip. Nothing but the address the pilot typed goes out, only to the host in it, and only when the
// pilot asks: nothing is looked up by itself, and nothing is counted or reported anywhere.
//
// A mod is a release (fpvOS ModKit's contract, part 2): its repository's release workflow puts the zip,
// fpvos-mod.zip, on a branch "dist" beside index.json, the list of its releases with each zip's size
// and SHA-256. That is read first, from raw.githubusercontent.com: the release is chosen there (the tag
// asked for, else the newest the goggles can run), its zip is read from the same branch and must be
// the size and SHA-256 the list names, and its own mod.json the id and version. The zip goes to the
// goggles as it is, never packed again. This asks GitHub's counted API nothing.
//
// A mod with a program of its own (native code) is put on from the catalog only (catalog.js,
// preview.js): where it was built is checked by the catalog's own workflow, which can prove GitHub's
// build record of it. This page asks GitHub for no such record: read without proving its signature,
// it would show nothing an author could not make up.
//
// A repository with no "dist" branch, a branch, a commit or a folder asked for: read file by file at one
// commit, as before releases, and packed here. The tag or branch is turned into a commit's id once, and
// the list of files and every file are then asked for by that id, so two commits are never mixed. That
// is for a mod that runs as it is written (a script, a theme): a program mod has nothing built there
// and is refused.
//
// What a page can ask GitHub for was tried (headless Chrome, 2026-12-29):
//   api.github.com/repos/O/R/tags, /commits/REF, /git/trees/SHA, /compare/A...B
//                                    yes; each counts as one of the 60 questions an hour GitHub answers a
//                                    network that is not signed in
//   raw.githubusercontent.com/O/R/SHA-or-BRANCH/path                              yes; not counted
//   github.com/O/R/archive/….zip, codeload.github.com, api …/zipball/REF, a release's file   no: a page may not read them
// So a release costs no question, and comparing it with its source 2 (checkSource, when the pilot asks).
// File by file a mod costs 2 questions (3 from a
// repository with no version tag and no tag or branch given, 1 from a full commit id), its files none.
import { MOST_COVER, MOST_FILES, MOST_MANIFEST, MOST_UNPACKED, MOST_ZIP, filesOfZip, isCover, kept, kindOf, packFiles, packZip, readManifest, runsOn, sha256Of, wrongWith } from './pack.js';

const NAME = '[A-Za-z0-9._-]+', SHA = /^[0-9a-f]{40}$/, SHA256 = /^[0-9a-f]{64}$/;
const MOST_FROM_ADDRESS = 64 << 20;   // the largest zip read from an address (a repository's "Download ZIP" holds more than the mod)
const VERSION_TAG = /^v?(\d+)\.(\d+)\.(\d+)$/;
const td = new TextDecoder();

// An address as { kind: 'github', owner, repo, ref, path } | { kind: 'zip', url }; null: neither.
// ref: the tag, branch or commit asked for, '' when none was; path: the mod's folder in the repository.
//   owner/repo                      owner/repo@REF
//   https://github.com/owner/repo   …/tree/REF[/folder]   …/blob/REF/folder/mod.json   …/releases
//   …/releases/tag/TAG              …/commit/SHA          …/archive/refs/heads/BRANCH.zip (GitHub's own zip: read as the repository)
//   https://anywhere/else.zip
export function parseAddress(text) {
  const t = text.trim();
  const github = (owner, repo, ref = '', path = '') => ({ kind: 'github', owner, repo: repo.replace(/\.git$/i, ''), ref, path: path.replace(/^\/+|\/+$/g, '') });
  let m = new RegExp(`^(${NAME})/(${NAME})(?:@(\\S+))?$`).exec(t);
  if (m && !/\.zip$/i.test(t)) return github(m[1], m[2], m[3]);
  m = new RegExp(`^(?:https?://)?(?:www\\.)?github\\.com/(${NAME})/(${NAME})(/[^?#\\s]*)?(?:[?#]\\S*)?$`, 'i').exec(t);
  if (m) {
    const rest = (m[3] ?? '').replace(/\/+$/, '');
    if (!rest) return github(m[1], m[2]);
    let r;
    if (/^\/releases(\/latest)?$/.test(rest)) return github(m[1], m[2]);
    if ((r = /^\/tree\/([^/]+)(\/.+)?$/.exec(rest))) return github(m[1], m[2], decodeURIComponent(r[1]), r[2] ?? '');
    if ((r = /^\/blob\/([^/]+)((?:\/[^/]+)*)\/[^/]+$/.exec(rest))) return github(m[1], m[2], decodeURIComponent(r[1]), r[2]);   // (a file's address: its folder)
    if ((r = /^\/releases\/tag\/([^/]+)$/.exec(rest))) return github(m[1], m[2], decodeURIComponent(r[1]));
    if ((r = /^\/commits?\/([0-9a-f]{7,40})$/i.exec(rest))) return github(m[1], m[2], r[1].toLowerCase());
    if ((r = /^\/(?:archive|zipball)\/(?:refs\/(?:heads|tags)\/)?(.+?)(?:\.zip)?$/.exec(rest))) return github(m[1], m[2], decodeURIComponent(r[1]));
    return null;
  }
  if (/^https:\/\/[^\s]+$/i.test(t)) return { kind: 'zip', url: t };
  return null;
}

// "v1.2.0" or "1.2.0" as [1, 2, 0]; null: no version.
export const versionOf = (text) => { const m = VERSION_TAG.exec(text ?? ''); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
// < 0: a is the lower version; 0: the same, or one of them is none.
export function compareVersions(a, b) {
  const x = versionOf(a), y = versionOf(b);
  if (!x || !y) return 0;
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
// Of a repository's tags ([{ name, commit: { sha } }]), the one with the highest version; null: none has one.
export function highestTag(tags) {
  let best = null;
  for (const t of Array.isArray(tags) ? tags : []) {
    if (typeof t?.name !== 'string' || !versionOf(t.name) || !SHA.test(t.commit?.sha ?? '')) continue;
    if (!best || compareVersions(t.name, best.name) > 0) best = t;
  }
  return best;
}

// ---- releases: dist/index.json, as the kit's release workflow writes it. It is somebody else's file:
// every field is checked, text is cut to a length, and what is not known is left out.

// Text for the page from somebody else's file: a string, no control characters, cut to a length.
export const plain = (v, most) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, most) : '');
const words = (v, re, most) => (Array.isArray(v) ? [...new Set(v.slice(0, 200).filter((w) => typeof w === 'string' && re.test(w)))].slice(0, most) : []);
const ID = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/, KIND = /^[a-z0-9][a-z0-9-]{0,31}$/;

// One release as dist/index.json has it: { version, tag, commit: the one the tag names ('' when not said),
// zip: its path on the branch, sha256, size, api, engine ('' for a mod with none), devices, socs: the
// chips it is for, date }. null: not one that can be used. (A tag is one the goggles can be told,
// goggles.js: with an @ or a : in it they would refuse the mod once all of it was sent.)
export function readRelease(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const is = (v, re) => typeof v === 'string' && re.test(v);
  if (!is(r.version, /^\d{1,6}\.\d{1,6}\.\d{1,6}$/) || !is(r.tag, /^[A-Za-z0-9._\/-]{1,100}$/) || !is(r.sha256, SHA256)) return null;
  if (!is(r.zip, /^[A-Za-z0-9._\/@-]{1,200}$/) || r.zip.split('/').some((part) => part === '' || part === '.' || part === '..')) return null;
  if (!Number.isInteger(r.size) || r.size < 22 || r.size > MOST_ZIP) return null;
  return { version: r.version, tag: r.tag, commit: is(r.commit, SHA) ? r.commit : '', zip: r.zip, sha256: r.sha256, size: r.size, api: is(r.api, /^\d{1,4}\.\d{1,4}$/) ? r.api : '',
    engine: is(r.engine, /^[a-z0-9-]{1,16}$/) ? r.engine : '', devices: words(r.devices, /^[a-z0-9:-]{1,60}$/, 40), socs: words(r.socs, /^[a-z0-9][a-z0-9-]{0,31}$/, 16), date: is(r.date, /^\d{4}-\d{2}-\d{2}$/) ? r.date : '' };
}
// The releases in a list, newest first by their version numbers (however they were written down).
export const readReleases = (list, most = 100) => (Array.isArray(list) ? list.slice(0, 500).map(readRelease).filter(Boolean) : []).sort((a, b) => compareVersions(b.version, a.version)).slice(0, most);
// dist/index.json's text as { id, kind, name, releases }, or an Error saying what is wrong with it.
export function readIndex(text, where = 'the repository') {
  let j;
  try { j = JSON.parse(text); } catch { j = null; }
  if (!j || typeof j !== 'object' || Array.isArray(j) || typeof j.id !== 'string' || !ID.test(j.id)) throw new Error(`The list of releases of ${where} cannot be read: it is not one fpvOS ModKit made.`);
  if (j.format !== 1) throw new Error(`The list of releases of ${where} is of a kind this Companion does not know. It may need a newer Companion.`);
  return { id: j.id, kind: j.kind == null || (typeof j.kind === 'string' && KIND.test(j.kind)) ? kindOf(j.kind) : 'ar-game', name: plain(j.name, 24) || j.id, releases: readReleases(j.releases) };
}

// Whether a mod's API number is newer than the goggles' ("1.2" against "1.0"); false when either is not said.
export function apiNewer(mod, goggles) {
  const x = /^(\d+)\.(\d+)$/.exec(mod ?? ''), y = /^(\d+)\.(\d+)$/.exec(goggles ?? '');
  return !!x && !!y && (Number(x[1]) - Number(y[1]) || Number(x[2]) - Number(y[2])) > 0;
}
// Whether a mod is made the older way, which goggles with ModKit 2 do not play any more: its API is 1.x (or before).
// (Goggles that still say they run a program are a test build that takes the older ways too.)
export const olderWay = (api, engine, goggles) => /^([2-9]|\d\d+)\./.test(goggles?.api ?? '') && !goggles.engines?.includes('program') && (engine === 'program' || /^[01]\./.test(api ?? ''));
export const OLDER_WAY = 'It was made for an older fpvOS: these goggles need a newer version of it.';
// Why these goggles (goggles.js parseList's answer) cannot run this release of a mod of this kind, in
// a few words; '' when they can, or when no goggles are given. They run it when: they take its kind, an
// AR game's engine is one of theirs, it is for their chip (a program: built for it) or names them, and
// its API is not newer than theirs. (An engine the list of releases does not say is not held against it:
// the zip's own mod.json is looked at before anything goes on.)
export const cannotRun = (release, kind, goggles) => whyNot(release, kind, goggles).text;
// The same with which of them it is: { why: '' | 'kind' | 'old' | 'engine' | 'chip' | 'api', text }.
export function whyNot(release, kind, goggles) {
  const g = goggles, no = (why, text) => ({ why, text });
  if (!g) return no('', '');
  const takes = g.takes ?? [], later = (g.later ?? []).find((t) => t.kind === kind);
  if (!(takes.length ? takes.some((t) => t.kind === kind) : kind === 'ar-game')) return no('kind', later ? `${later.name}: not on these goggles yet.` : takes.length ? 'These goggles do not take this kind of mod.' : 'These goggles take AR games only: update their fpvOS first.');
  if (kind === 'ar-game' && olderWay(release.api, release.engine, g)) return no('old', OLDER_WAY);
  if (kind === 'ar-game' && release.engine && !(g.engines ?? ['luau']).includes(release.engine)) return no('engine', release.engine === 'program' ? 'These goggles do not run a mod with a program of its own: update their fpvOS first.' : 'These goggles do not run this kind of AR game: update their fpvOS first.');
  if (g.device) {
    const chip = release.socs.includes(g.soc), named = chip || runsOn(release.devices, g.device, g.soc);
    if (release.engine === 'program' && !chip) return no('chip', 'It has no program built for these goggles.');
    if (!named) return no('chip', 'It is not for these goggles.');
  }
  if (apiNewer(release.api, g.api)) return no('api', 'It needs a newer fpvOS on the goggles.');
  return no('', '');
}
// Of releases (newest first), the newest these goggles can run; null: none.
export const newestFor = (releases, kind, goggles) => releases.find((r) => !cannotRun(r, kind, goggles)) ?? null;

const NOT_READ = 'It could not be read from here. Download the mod as a zip and choose that file instead.';
// How long a request may take, its answer and all it sends: a server that stops answering is given up
// then, and the page is not left waiting for good.
export const patience = { ms: 120000 };   // (made short by a test)
export const patient = () => (typeof globalThis.AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(patience.ms) } : {});
// The same for what may be large (a mod's zip has up to 32 MB): given up when nothing came for that long, however long all of
// it takes. { signal, beat: something came, done: it is all here }
function patientWhile() {
  const c = new AbortController();
  let t;
  const beat = () => { clearTimeout(t); t = setTimeout(() => c.abort(), patience.ms); t.unref?.(); };
  beat();
  return { signal: c.signal, beat, done: () => clearTimeout(t) };
}
// What a request sends, when it stops half way (or was given up): said like a request that was not answered.
const sent = (body, why = NOT_READ) => body.catch(() => { throw new Error(why); });
// An answer's bytes as a Blob, most bytes at the most; null: it has more, and the rest is not read. came: told how many
// there are, as they come.
async function bytesUpTo(r, most, came = () => {}) {
  if (!r.body?.getReader) { const blob = await r.blob(); return blob.size > most ? null : blob; }
  const reader = r.body.getReader(), parts = [];
  for (let total = 0; ;) {
    const { value, done } = await reader.read();
    if (done) return new Blob(parts);
    if ((total += value.length) > most) { reader.cancel().catch(() => {}); return null; }
    parts.push(value);
    came(total);
  }
}
const ZIP_INSTEAD = 'or download the mod as a zip from GitHub and choose that file';

// GitHub, asked for one repository: get(path-under-the-repository, what) -> Response, raw(commit, path)
// -> bytes, and how many of the counted questions were asked.
function githubOf({ owner, repo }, { fetch, now }) {
  const where = `${owner}/${repo}`, at = { api: 0 };
  const NO_REPO = `There is no repository ${where} on GitHub, or it is private: a private one cannot be read from here.`;
  const ask = async (url, headers, wait = patient()) => {
    try { return await fetch(url, { headers, ...wait }); } catch { throw new Error(NOT_READ); }
  };
  // what: 'tags' | 'ref' (a tag, branch or commit's id) | 'tree' | 'compare'
  async function api(path, what, ref = '') {
    at.api++;
    const r = await ask(`https://api.github.com/repos/${owner}/${repo}/${path}`, { accept: what === 'ref' ? 'application/vnd.github.sha' : 'application/vnd.github+json' });
    if (r.ok) return r;
    const left = r.headers.get('x-ratelimit-remaining'), reset = Number(r.headers.get('x-ratelimit-reset')), wait = Number(r.headers.get('retry-after'));
    if (r.status === 429 || (r.status === 403 && (left === '0' || wait > 0))) {
      const s = wait > 0 ? wait : reset > 0 ? reset - now() / 1000 : 0, min = Math.max(1, Math.ceil(s / 60));
      throw new Error(`GitHub answers only so many questions an hour from one network, and they are used up. ${s > 0 ? `Try again in about ${min} minute${min > 1 ? 's' : ''}` : 'Try again later'}, ${ZIP_INSTEAD}.`);
    }
    if (r.status === 409) throw new Error(`The repository ${where} is empty.`);
    if (what === 'ref' && r.status === 422) throw new Error(`There is no “${ref}” in ${where}: no tag, branch or commit of that name.`);
    if (what === 'tree' && (r.status === 404 || r.status === 422)) throw new Error(`There is no such commit in ${where}, or no such repository (a private one cannot be read from here).`);
    if (r.status === 404) throw new Error(NO_REPO);
    if (r.status === 403 || r.status === 451) throw new Error(`GitHub does not let ${where} be read from here (${r.status}).`);
    throw new Error(`GitHub answered ${r.status}.`);
  }
  async function raw(commit, path) {
    const r = await ask(`https://raw.githubusercontent.com/${owner}/${repo}/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`, {});
    if (!r.ok) throw new Error(r.status === 404 ? `A file of it could not be read (${path}).` : `A file of it could not be read (${path}): GitHub answered ${r.status}.`);
    return new Uint8Array(await sent(r.arrayBuffer()));
  }
  // A file of the branch "dist" (not counted). null: it is not there (no such branch, or no such repository).
  async function dist(path, most, came = () => {}) {
    const wait = patientWhile();
    try { return await distRead(path, most, wait, came); } finally { wait.done(); }
  }
  async function distRead(path, most, { signal, beat }, came) {
    const r = await ask(`https://raw.githubusercontent.com/${owner}/${repo}/dist/${path.split('/').map(encodeURIComponent).join('/')}`, {}, { signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${where}.`);
    if (Number(r.headers.get('content-length')) > most) throw new Error(`A file of ${where}’s releases is too large (${path}).`);
    const blob = await sent(bytesUpTo(r, most, (n) => { beat(); came(n); }));   // (whatever it said of its size: not read past the most)
    if (!blob) throw new Error(`A file of ${where}’s releases is too large (${path}).`);
    return new Uint8Array(await blob.arrayBuffer());
  }
  // Its list of releases (readIndex); null: it has none.
  async function index() {
    const bytes = await dist('index.json', 1 << 20);
    return bytes && readIndex(td.decode(bytes), where);
  }
  const refPath = (ref) => ref.split('/').map(encodeURIComponent).join('/');
  // A tag's, branch's or short commit's full commit id.
  async function commitOf(ref) {
    const text = (await sent((await api(`commits/${refPath(ref)}`, 'ref', ref)).text())).trim();
    if (!SHA.test(text)) throw new Error('GitHub did not answer with a commit.');
    return text;
  }
  const tags = async () => sent((await api('tags?per_page=100', 'tags')).json());
  return { owner, repo, where, at, api, raw, dist, index, commitOf, tags };
}

// What to read when no tag or branch was asked for: the highest version tag, else the default branch.
async function newest(gh, tags) {
  const best = highestTag(tags ?? await gh.tags());
  return best ? { commit: best.commit.sha, ref: best.name } : { commit: await gh.commitOf('HEAD'), ref: '' };
}

// The mod in a repository at one commit, packed. id: the mod wanted, in a repository of several.
// The list of files says how large each one is: what is too large or too much to be a mod is refused
// by that list, before any file is read.
let largeCover = null;   // (one for all of them: a cover that is too large is not read, and stands in the list as this)
async function readAt(gh, { commit, path, id }, onProgress) {
  onProgress('Reading the list of files…');
  const tree = await sent((await gh.api(`git/trees/${commit}?recursive=1`, 'tree')).json());
  if (tree.truncated) throw new Error(`The repository ${gh.where} is too large to read from here. Download the mod as a zip and choose that file.`);
  const under = path ? `${path}/` : '';
  const blobs = (tree.tree ?? []).filter((e) => e.type === 'blob' && e.path.startsWith(under));
  // the mod's folder: the shallowest mod.json (under the folder asked for, if one was)
  const tops = blobs.map((e) => e.path).filter((p) => p === `${under}mod.json` || p.endsWith('/mod.json')).sort((x, y) => x.split('/').length - y.split('/').length || (x < y ? -1 : 1));
  if (!tops.length) throw new Error(`There is no mod.json in ${gh.where}${path ? `, under ${path}` : ''}: a mod is a folder with mod.json at its top.`);
  let top = tops[0], manifest = null;
  if (id && tops.length > 1) {
    top = null;
    // (a mod.json over the most one may be is no mod's: not read)
    const small = new Set(blobs.filter((e) => (e.size ?? 0) <= MOST_MANIFEST).map((e) => e.path));
    for (const p of tops.filter((t) => small.has(t)).slice(0, 30)) {
      const bytes = await gh.raw(commit, p);
      let m = null;
      try { m = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* not this one */ }
      if (m?.id === id) { top = p; manifest = bytes; break; }
    }
    if (!top) throw new Error(`${gh.where} has no mod “${id}” in it now.`);
  }
  const root = top.slice(0, -'mod.json'.length);
  const wanted = blobs.filter((e) => e.path.startsWith(root) && kept(e.path.slice(root.length)));
  if (wanted.length > MOST_FILES) throw new Error('That repository has too many files to be a mod.');
  const files = Object.create(null);
  // a cover that cannot be shown, by its name or size: said (packFiles), not read
  let unshown = 0;
  for (const e of blobs.filter((x) => x.path.startsWith(root) && isCover(x.path.slice(root.length)))) {
    const inside = e.path.slice(root.length), large = (e.size ?? 0) > MOST_COVER;
    if (!large && inside.endsWith('.jpg')) continue;
    if (++unshown > MOST_FILES) throw new Error('That repository has too many files to be a mod.');
    files[inside] = large ? (largeCover ??= new Uint8Array(MOST_COVER + 1)) : new Uint8Array(0);
    if (wanted.includes(e)) wanted.splice(wanted.indexOf(e), 1);
  }
  // (a file that is kept and cannot be in a mod refuses it, as the kit's packer does: said before any is read)
  for (const e of wanted) { const wrong = wrongWith(e.path.slice(root.length), e.size ?? 0); if (wrong) throw new Error(wrong); }
  // ... and so do all of them together
  if (wanted.reduce((n, e) => n + (e.size ?? 0), 0) > MOST_UNPACKED) throw new Error(`Its files are over ${MOST_UNPACKED >> 20} MB together: too much for a mod.`);
  // mod.json first: a program mod is not read any further
  manifest ??= await gh.raw(commit, top);
  if (readManifest(td.decode(manifest)).engine === 'program') throw new Error(`The mod in ${gh.where} has a program of its own, which has to be built first: such a mod is put on from the catalog only.`);
  let n = 0;
  for (const e of wanted) {
    onProgress(`Reading file ${++n} of ${wanted.length}…`);
    files[e.path.slice(root.length)] = e.path === top ? manifest : await gh.raw(commit, e.path);
  }
  return { packed: await packFiles(files), root };
}

// A release's zip, read from the branch "dist" and checked against what the list of releases (or the
// catalog) says of it: its size, its SHA-256, and its own mod.json's id and version. pack.js's answer
// (zip: the very bytes), from: { owner, repo, tag, sha256 } and release.
async function released(gh, mod, release, onProgress) {
  const what = `${gh.where} ${release.tag}`;
  const line = `Downloading ${mod.name || mod.id} ${release.version}…`;
  let said = line;
  onProgress(line);
  const bytes = await gh.dist(release.zip, MOST_ZIP, (n) => {   // (how far, for one that takes a while)
    const now = release.size > 1 << 20 ? `${line} ${Math.min(100, Math.floor((n / release.size) * 100))}%` : line;
    if (now !== said) onProgress(said = now);
  });
  if (!bytes) throw new Error(`The zip of ${what} is not there (${release.zip}).`);
  if (bytes.length !== release.size || await sha256Of(bytes) !== release.sha256) throw new Error(`The zip of ${what} is not the one that release names.`);
  const packed = await packZip(new Blob([bytes]));
  if (!packed.untouched) throw new Error(`The zip of ${what} is not packed the way fpvOS ModKit packs a mod.`);
  if (packed.manifest.id !== mod.id || packed.manifest.version !== release.version) throw new Error(`The zip of ${what} is another mod than that release says: ${packed.manifest.id} ${packed.manifest.version}.`);
  return { ...packed, from: { owner: gh.owner, repo: gh.repo, tag: release.tag, sha256: release.sha256 }, release };
}

// The files that differ between two mods' ({ name: Uint8Array }): [{ name, how: 'added' (only in the
// second) | 'removed' (only in the first) | 'changed' }], by name.
function differing(a, b) {
  const sameBytes = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((name) => (!(name in a) ? [{ name, how: 'added' }] : !(name in b) ? [{ name, how: 'removed' }] : sameBytes(a[name], b[name]) ? [] : [{ name, how: 'changed' }]));
}

// The mod at an address (pack.js's answer), and for one from a repository
// from: { owner, repo, tag, sha256 } for a release (with release: its entry in the list of releases), or
// { owner, repo, commit: the 40 digits it was read at, ref: the tag or branch, '' for a commit or the
// default branch } for one read file by file; apiCalls: the counted questions GitHub was asked (none
// for a release). from is null for a zip.
// goggles: what the connected goggles said (goggles.js parseList), to choose the newest release they can
// run when no tag is asked for; with none that they can run, the newest is answered all the same, and
// the card says why it cannot go on. fetch: the page's, or a test's.
export async function fetchMod(address, { fetch = globalThis.fetch, onProgress = () => {}, now = Date.now, id = '', goggles = null } = {}) {
  const a = typeof address === 'string' ? parseAddress(address) : address;
  if (!a) throw new Error('That is not an address this page knows: a GitHub repository (https://github.com/name/repository), or the address of a zip.');
  if (a.kind === 'zip') {
    onProgress('Downloading the zip…');
    const wait = patientWhile();
    let r;
    try { r = await fetch(a.url, { headers: {}, signal: wait.signal }); } catch { wait.done(); throw new Error(NOT_READ); }
    if (!r.ok) wait.done();
    if (!r.ok) throw new Error(r.status === 404 ? 'There is no zip at that address.' : `${new URL(a.url).host} answered ${r.status}.`);
    // by the size it says, before any of it is read; and read no further than that, whatever it says
    const large = Number(r.headers.get('content-length')) > MOST_FROM_ADDRESS, blob = large ? null : await sent(bytesUpTo(r, MOST_FROM_ADDRESS, wait.beat).finally(wait.done));
    if (large) wait.done();
    if (large) r.body?.cancel().catch(() => {});
    if (!blob) throw new Error('That zip is too large to be a mod.');
    return { ...await packZip(blob), from: null, apiCalls: 0 };
  }
  const gh = githubOf(a, { fetch, now });
  onProgress('Asking GitHub…');
  // a release, unless a folder or a commit was asked for (neither names one)
  if (!a.path && !SHA.test(a.ref)) {
    const index = await gh.index();
    if (index && (!id || index.id === id)) {
      const release = a.ref ? index.releases.find((r) => r.tag === a.ref) ?? index.releases.find((r) => r.version === a.ref) : newestFor(index.releases, index.kind, goggles) ?? index.releases[0];
      if (release) return { ...await released(gh, index, release, onProgress), apiCalls: gh.at.api };
    }
  }
  let at;
  if (SHA.test(a.ref)) at = { commit: a.ref, ref: '' };
  else if (a.ref) {
    const commit = await gh.commitOf(a.ref);
    at = { commit, ref: /^[0-9a-f]{7,40}$/.test(a.ref) && commit.startsWith(a.ref) ? '' : a.ref };   // (a short commit id is no tag or branch)
  } else at = await newest(gh);
  const { packed } = await readAt(gh, { commit: at.commit, path: a.path, id }, onProgress);
  return { ...packed, from: { owner: a.owner, repo: a.repo, commit: at.commit, ref: at.ref }, apiCalls: gh.at.api };
}

// A release the catalog lists (catalog.js: mod { repo, id, name }, release), read from the mod's own
// repository and checked against what the catalog says of it. fetchMod's answer for a release.
export async function fetchRelease(mod, release, { fetch = globalThis.fetch, onProgress = () => {}, now = Date.now } = {}) {
  const [owner, repo] = mod.repo.split('/'), gh = githubOf({ owner, repo }, { fetch, now });
  return { ...await released(gh, mod, release, onProgress), apiCalls: gh.at.api };
}

// Whether a release's zip is what its source packs to: the repository's files at the release's tag
// are read file by file and packed here, and the zip must come out with the release's SHA-256. Only
// for a mod that runs as it is written (a script, a theme): a program is built, and cannot be compared
// here. Asked for by the pilot: it costs 2 of GitHub's counted questions.
// got: fetchMod's answer for a release. { sourceChecked: true | false, differs: the files that are not
// the same ([{ name, how: 'added' (only in the release) | 'removed' (only in the source) | 'changed' }]),
// [] when it is the same, null when that could not be told, commit: what the tag names, apiCalls }
export async function checkSource(got, { fetch = globalThis.fetch, onProgress = () => {}, now = Date.now } = {}) {
  const from = got?.from;
  if (!from?.sha256) throw new Error('Only a release can be compared with its source.');
  if (got.manifest.engine === 'program') throw new Error('A mod with a program of its own is built from its source: the two cannot be compared here.');
  const gh = githubOf(from, { fetch, now });
  onProgress('Asking GitHub…');
  const commit = await gh.commitOf(`tags/${from.tag}`);
  const { packed } = await readAt(gh, { commit, path: '', id: got.manifest.id }, onProgress);
  if (packed.sha256 === from.sha256) return { sourceChecked: true, differs: [], commit, apiCalls: gh.at.api };
  let differs = null;
  try { differs = differing(await filesOfZip(packed.zip), await filesOfZip(got.zip)); } catch { /* said without the list */ }
  return { sourceChecked: false, differs, commit, apiCalls: gh.at.api };
}

// Whether the repository a mod came from has a newer one: asked only when the pilot presses for it.
// from: where the one on the goggles came from (goggles.js), id: its id.
// A release ({ owner, repo, tag, sha256 }): from the repository's list of releases, which costs none of
// GitHub's counted questions: the newest release the goggles can run (goggles: what they said), when
// its version is above the one on them. changed: the files that differ between the two zips.
// Read file by file ({ owner, repo, commit, ref }): the newest is found as for an address with no tag or
// branch (the highest version tag, else the default branch), or on the branch it came from when it came
// from a branch; nothing newer is the same commit.
// null: nothing newer. Else fetchMod's answer and changed: [{ name, how: 'added' | 'removed' |
// 'changed' }], the mod's files that differ, or null when that could not be told.
export async function checkNewer(from, { fetch = globalThis.fetch, onProgress = () => {}, now = Date.now, id = '', goggles = null } = {}) {
  const gh = githubOf(from, { fetch, now });
  onProgress('Asking GitHub…');
  if (from.sha256 != null) {
    const index = await gh.index();
    if (!index) throw new Error(`${gh.where} has no list of releases now.`);
    if (id && index.id !== id) throw new Error(`${gh.where} has another mod now (${index.name}).`);
    const best = newestFor(index.releases, index.kind, goggles), had = index.releases.find((r) => r.sha256 === from.sha256) ?? index.releases.find((r) => r.tag === from.tag);
    const was = had?.version ?? (versionOf(from.tag) ? from.tag : '');
    if (!best || best.sha256 === from.sha256 || best.tag === from.tag || (was && compareVersions(best.version, was) <= 0)) return null;
    const got = await released(gh, index, best, onProgress);
    let changed = null;
    try {
      const old = had?.sha256 === from.sha256 && await gh.dist(had.zip, MOST_ZIP);
      if (old && await sha256Of(old) === from.sha256) changed = differing(await filesOfZip(old), await filesOfZip(got.zip));
    } catch { /* the list of changed files is left out: the release itself was read */ }
    return { ...got, apiCalls: gh.at.api, changed };
  }
  const tags = await gh.tags(), named = (Array.isArray(tags) ? tags : []).find((t) => t?.name === from.ref);
  let at;
  if (from.ref && !named) at = { commit: await gh.commitOf(from.ref), ref: from.ref };   // a branch
  else {
    const best = highestTag(tags);
    at = best ? { commit: best.commit.sha, ref: best.name } : named && SHA.test(named.commit?.sha ?? '') ? { commit: named.commit.sha, ref: named.name } : await newest(gh, tags);
  }
  if (at.commit === from.commit) return null;
  const { packed, root } = await readAt(gh, { commit: at.commit, path: '', id }, onProgress);
  let changed = null;
  try {
    const diff = await (await gh.api(`compare/${from.commit}...${at.commit}`, 'compare')).json();
    if (Array.isArray(diff.files) && diff.files.length < 300) {
      const inMod = (p) => typeof p === 'string' && p.startsWith(root) && kept(p.slice(root.length));
      changed = diff.files.flatMap((f) => [
        inMod(f.filename) && { name: f.filename.slice(root.length), how: f.status === 'added' || f.status === 'removed' ? f.status : f.status === 'renamed' ? 'added' : 'changed' },
        f.status === 'renamed' && inMod(f.previous_filename) && { name: f.previous_filename.slice(root.length), how: 'removed' },
      ]).filter(Boolean);
    }
  } catch { /* the list of changed files is left out: the mod itself was read */ }
  return { ...packed, from: { owner: from.owner, repo: from.repo, commit: at.commit, ref: at.ref }, apiCalls: gh.at.api, changed };
}
