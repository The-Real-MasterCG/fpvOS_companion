// Mods on the goggles (fpvOS ModKit): put on and taken off from here, and nothing else: they are played and set on
// the goggles. The page's Mods view, on a goggle that names the page "mods" (goggles.js).
//
// Three tabs. Catalog: the mods that are listed (catalog.js). Installed: what is on the goggles, the games that came
// with them too. Manual install: a repository's address (sources.js) or a zip file (packed here when it is not a
// release's zip already, pack.js). The first two show one kind of mod at a time, the one chosen over them.
//
// Looking a mod up only shows it, in a window over the page (preview.js): the button there puts it on, and the goggles
// check it again. Nothing is put on or updated without a press, and nothing is counted or reported anywhere. "Update all"
// is one press for every newer release there is: it goes without that window, but for a mod it has something to say of (unseenWhy).
//
// Of a mod in the catalog only the versions we approved are offered, however it was asked for. A mod that is not in it goes on from
// its address or its zip, and its window says that we have not approved it.
//
// GitHub is asked only when the pilot presses: Look up, Check for update, Install, Update or Update all, Compare with
// source. The catalog comes with this page: it is read from the page's own server once the goggles' list is, and says
// which mods have a newer release. Not read, the rest works without it.
import { readList as readMapList } from '../courses/maps.js';
import { deleteMod, modsSupported, readList, sendMod, sizeWords } from './goggles.js';
import { KINDS, packZip } from './pack.js';
import { checkNewer, checkSource, fetchMod, fetchRelease, parseAddress, whyNot } from './sources.js';
import { NOT_APPROVED, previewOf, unseenWhy } from './preview.js';
import { forgetMod, keepMod, fliesCourses, known, loaded } from './covers.js';
import { LEVELS, LEVEL_MEANS, approvedOf, fetchCatalog, kindHeading, listedAs, listedRepo, newerFor, offersFor, takenBack, entryFor } from './catalog.js';

const root = document.getElementById('ar-mods'), panel = document.getElementById('mods-settings');
const TABS = { catalog: 'Catalog', installed: 'Installed', manual: 'Manual install' };
const SEARCH_FROM = 9;   // so many mods in a tab, and it has a search
// card: the mod looked up and not put on yet: { packed, file, update: the mod on the goggles it is a newer one of, or null,
//   manual: looked up by hand, source: what comparing it with its source found, open: whether its details are }
// maps: what the mods on the goggles let the pilot make in the Map Editor (courses/maps.js's kinds)
// info: the mod the window says more about, by its tile: { id, tab }, or null (a mod looked up is shown over it)
// tab: one of TABS; kind: the kind of mod shown; find: what is searched for
// catalog: the catalog as last read (kept while the page is open), or null; checking: it is being read by itself; catalogWhy: why that did not work
const st = { session: null, has: null, list: null, maps: [], work: '', said: '', error: '', card: null, info: null, tab: 'catalog', kind: 'ar-game', find: '', catalog: null, checking: false, catalogWhy: '' };
let drawn = [];   // what the block was last drawn from
const unit = () => globalThis.fpvosGoggles;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

const tabs = el('nav', { className: 'config-tabs' }, ...Object.entries(TABS).map(([id, text]) => {
  const b = el('button', { type: 'button', id: `mods-tab-${id}`, onclick: () => turnTo(id) }, text, el('span', { className: 'count' }));
  b.setAttribute('role', 'tab');
  b.setAttribute('aria-controls', `mods-${id}`);
  b.dataset.tab = id;
  return b;
}));
tabs.setAttribute('role', 'tablist');
tabs.setAttribute('aria-label', 'Mods');
// (from the keyboard: the arrows go from tab to tab)
tabs.onkeydown = (e) => {
  const ids = Object.keys(TABS), step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step) return;
  e.preventDefault();
  turnTo(ids[(ids.indexOf(st.tab) + step + ids.length) % ids.length]);
  tabs.querySelector('[aria-selected="true"]').focus();
};
const part = (id, ...kids) => {
  const e = el('section', { id: `mods-${id}` }, ...kids);
  e.setAttribute('role', 'tabpanel');
  e.setAttribute('aria-labelledby', `mods-tab-${id}`);
  return e;
};
root.replaceChildren(
  el('div', { className: 'mods-tabs' }, tabs),
  el('div', { className: 'mods-bar' },
    el('div', { id: 'mods-kinds' }),
    el('input', { type: 'search', id: 'mods-find', placeholder: 'Search', spellcheck: false, autocomplete: 'off' })),
  el('p', { id: 'mods-note', role: 'status' }),
  part('catalog', el('div', { className: 'mods-grid', id: 'mods-catalog-list' }), el('p', { className: 'mods-none', id: 'mods-catalog-why' })),
  part('installed',
    el('div', { id: 'mods-updates', hidden: true }, el('span'), el('button', { className: 'solid', onclick: () => updateAll() })),
    el('div', { className: 'mods-grid', id: 'mods-list' }), el('p', { className: 'mods-none', id: 'mods-list-none' })),
  part('manual',
    el('div', { className: 'mods-way' }, el('h3', { textContent: 'GitHub repository' }),
      el('div', { className: 'mods-add' },
        el('input', { type: 'text', id: 'mods-address', placeholder: 'github.com/name/repository', spellcheck: false, autocomplete: 'off' }),
        el('button', { id: 'mods-fetch', className: 'solid', textContent: 'Look up' }))),
    el('div', { className: 'mods-way', id: 'mods-drop' }, el('h3', { textContent: 'Zip file' }),
      el('div', { className: 'mods-add' },
        el('span', { textContent: 'Drop it here, or' }),
        el('button', { id: 'mods-file', textContent: 'Choose file…' }),
        el('input', { type: 'file', id: 'mods-file-input', accept: '.zip,application/zip', hidden: true })))),
  el('dialog', { id: 'mods-card', tabIndex: -1 }, el('div')),
);
const $ = (id) => document.getElementById(id);
$('mods-kinds').setAttribute('role', 'group');
$('mods-kinds').setAttribute('aria-label', 'Category');
$('mods-address').setAttribute('aria-label', 'Address of a mod’s GitHub repository');
$('mods-find').setAttribute('aria-label', 'Search mods');
$('mods-find').oninput = () => { st.find = $('mods-find').value; redraw(); };

function turnTo(tab) {
  if (st.tab === tab) return;
  st.tab = tab; st.find = '';
  if (!st.work) st.said = st.error = '';
  redraw();
}

async function withGoggles(what, fn) {
  if (st.work) return;
  st.work = what; st.said = st.error = '';
  render();
  const session = unit().session;
  try { await fn(); } catch (e) {
    if (st.session !== session) return;
    st.error = e.message;
    unit().log(`mods on the goggles: ${e.message}`, 'warn');
  } finally { st.work = ''; render(); }
}
const say = (text) => { st.work = text; render(); };

// The list as it is now, and which maps the mods on it take: the Map Editor's part in them.
async function took(s, list) {
  st.list = list;
  st.maps = unit().has('maps') ? (await readMapList(s)).kinds : [];
}
const read = () => withGoggles('Reading mods…', () => unit().use(async (s) => {
  st.has = await modsSupported(s);
  if (st.has) await took(s, await readList(s));
})).then(() => { if (st.list) checkCatalog(); });
// The catalog, read by itself beside whatever else is done here: nobody waits for it, and without it the page is as it was.
async function checkCatalog() {
  if (st.checking) return;
  st.checking = true;
  render();
  try { st.catalog = await fetchCatalog(); st.catalogWhy = ''; } catch (e) {
    st.catalogWhy = e.message;
    unit().log(`mods: the catalog was not read: ${e.message}`, 'warn');
  } finally { st.checking = false; render(); }
}

// ---- Kinds of mod. Those the goggles take, in their order (goggles from before kinds have AR games only), then any other
// there is one of, here or in the catalog; those with no name known here are one, 'other'.
const kindOf = (kind, l) => (kindHeading(kind, l) === 'Other' ? 'other' : kind);
function kindsOf(l) {
  const takes = l.takes?.length ? l.takes.map((t) => t.kind) : ['ar-game'];
  return [...new Set([...takes, ...[...l.list.map((x) => x.kind), ...offered(l).map((o) => o.mod.kind)].map((k) => kindOf(k, l))])];
}
const takesKind = (kind, l) => (l.takes?.length ? l.takes.some((t) => t.kind === kind) : kind === 'ar-game');
// What the catalog has to offer: a mod with every release taken back is there for those who have it only.
const offered = (l) => offersFor(st.catalog, l).filter((o) => o.was || o.mod.releases.length || !o.mod.withdrawn.length);
// The mods of the kind shown that have a newer release.
const newerHere = (l) => newerFor(st.catalog, l).filter((n) => kindOf(n.mod.kind, l) === st.kind);
// All that is on the goggles: the pilot's own first, then the games that came with them.
const all = (l) => [...l.list, ...(l.own ?? []).map((x) => ({ ...x, kind: 'ar-game', ok: true, by: 'fpvOS' }))];

// What is said while a mod goes over: how far it is and, for one that takes a while, how long it still takes. (Drawn again only when
// the words are others: a mod of 32 MB is over eleven thousand parts.)
const LONG = 4 << 20;   // (from here on a card reader is much faster than the cable)
function sending(line) {
  const start = Date.now();
  let before = '';
  return (f) => {
    const gone = (Date.now() - start) / 1000, left = f > 0 && gone > 5 ? (gone / f) * (1 - f) : 0;
    const now = f >= 1 ? `${line} 100%, the goggles are checking it…` : `${line} ${Math.floor(f * 100)}%${left > 90 ? `, about ${Math.round(left / 60)} minutes left` : left > 20 ? ', about a minute left' : ''}`;
    if (now !== before) say(before = now);
  };
}
// ---- Putting on, taking off
async function putOn(c, at = '') {
  const { packed } = c, { manifest: m, zip, from } = packed, blocked = previewOf(packed, st.list, cardFacts(c)).blocked;
  if (blocked) throw new Error(blocked);
  // (a release's zip goes as it came; goggles from before releases are told the commit its tag names)
  await unit().use(async (s) => { await took(s, await sendMod(s, zip, { from, commit: packed.release?.commit ?? '', onProgress: sending(`${at}Installing ${m.name}…`) })); });
  globalThis.fpvosCourses?.modsChanged();
  await keepMod(packed);
  st.card = null;
  // (looked up by hand: shown where it is now)
  if (c.manual) { st.tab = 'installed'; st.kind = kindOf(m.kind, st.list); st.find = ''; }
  st.said = `${m.name} ${m.version} installed.${st.list?.keeps === 'goggles' ? ' No SD card ready: it moves there once it is.' : ''}`;
  unit().log(`mod put on the goggles: ${m.id} ${m.version}, ${zip.length} bytes`);
}
// Looked up: shown, and nothing more.
const show = (packed, more = {}) => { st.card = { packed, file: '', update: null, source: null, manual: false, open: false, ...more }; };
// What the window is drawn from, with what the catalog says of its zip as the catalog stands now: listed
// (the very zip: the same repository, the same SHA-256) and whether the catalog was read at all.
const cardFacts = (c) => ({ file: c.file, source: c.source, listed: listedAs(st.catalog, c.packed.from, c.packed.sha256), catalog: st.catalog ? 'read' : 'unread' });
// Whether we approved a mod is said by the catalog: not read yet, it is read when the pilot asks for a mod. One that cannot be read is said in the window.
async function catalogFor() {
  if (st.catalog) return;
  say('Reading the catalog…');
  try { st.catalog = await fetchCatalog(); st.catalogWhy = ''; } catch (e) { unit().log(`mods: the catalog was not read: ${e.message}`, 'warn'); }
}

const zipFile = (file) => withGoggles('Reading the zip…', async () => {
  st.card = null;
  const packed = await packZip(file);
  await catalogFor();
  show({ ...packed, from: null }, { file: file.name, manual: true });
});
$('mods-file').onclick = () => $('mods-file-input').click();
$('mods-file-input').onchange = () => {
  const file = $('mods-file-input').files[0];
  $('mods-file-input').value = '';
  if (file) zipFile(file);
};
// (anywhere on the tab: a file let go beside the box would leave the page for the file)
const drop = $('mods-manual'), over = (on) => { $('mods-drop').dataset.over = on; };
drop.ondragover = (e) => { e.preventDefault(); over(!st.work); };
drop.ondragleave = (e) => { if (!drop.contains(e.relatedTarget)) over(false); };
drop.ondrop = (e) => { e.preventDefault(); over(false); const file = e.dataTransfer.files[0]; if (file) zipFile(file); };

const lookUp = () => {
  const address = $('mods-address').value.trim();
  if (address) withGoggles('Looking it up…', async () => {
    st.card = null;
    const at = parseAddress(address);
    if (at) await catalogFor();
    const mod = at?.kind === 'github' && listedRepo(st.catalog, at);
    if (mod) {   // (one of the catalog's: the version we approved, whatever the repository has besides)
      const { release, was } = approvedOf(st.catalog, mod, st.list, at.ref);
      const packed = await fetchRelease(mod, release, { onProgress: say });
      show({ ...packed, notes: [...packed.notes, `${mod.name} is in the catalog. This is ${at.ref && ![release.tag, release.version].includes(at.ref) ? `not ${at.ref}, which ${mod.releases.some((r) => [r.tag, r.version].includes(at.ref)) ? 'these goggles cannot run' : 'we have not approved'}, but ` : ''}the version we approved${release === mod.releases[0] ? ' last' : ''}.`] }, { update: was, manual: true });
    } else show(await fetchMod(address, { onProgress: say, goggles: st.list }), { manual: true });
    $('mods-address').value = '';
  });
};
$('mods-fetch').onclick = lookUp;
$('mods-address').onkeydown = (e) => { if (e.key === 'Enter') lookUp(); };
// A newer one of a mod that came from a repository: of a listed one what we approved since, of any other asked for there. Shown like any other.
const checkFor = (x) => withGoggles(`Checking ${x.name}…`, async () => {
  st.card = null;
  try { st.catalog = await fetchCatalog(); st.catalogWhy = ''; } catch (e) { if (!st.catalog) throw e; }   // (which of the two it is, is the catalog's to say)
  const mod = listedRepo(st.catalog, x.from);
  if (mod) {
    const newer = newerFor(st.catalog, st.list).find((n) => n.id === x.id);
    if (!newer) { st.said = `${x.name} is up to date.`; return; }
    show(await fetchRelease(mod, newer.release, { onProgress: say }), { update: x });
    return;
  }
  const newer = await checkNewer(x.from, { id: x.id, onProgress: say, goggles: st.list });
  if (!newer) { st.said = `${x.name} is up to date.`; return; }
  if (newer.manifest.id !== x.id) throw new Error(`${x.from.owner}/${x.from.repo} has another mod now (${newer.manifest.name}), not ${x.name}.`);
  show(newer, { update: x });
});
// A release the catalog lists, for these goggles: read from the mod's own repository, checked against
// what the catalog says of it, and shown like any other. was: the mod on the goggles it is a newer one of.
const fromCatalog = (mod, release, was) => withGoggles(`Reading ${mod.name}…`, async () => {
  st.card = null;
  const packed = await fetchRelease(mod, release, { onProgress: say });
  show(packed, { update: was ?? null });
});
// The same from the window that says what the mod is: put on at once, unless there is something of it to be read first.
const putNow = (mod, release, was) => withGoggles(`Reading ${mod.name}…`, async () => {
  const packed = await fetchRelease(mod, release, { onProgress: say }), c = { packed, file: '', source: null, update: was ?? null }, p = previewOf(packed, st.list, cardFacts(c));
  if (p.blocked || p.notes.length || p.state !== (was ? 'newer' : 'new') || (was ? unseenWhy(packed, was, mod) : packed.manifest.name !== mod.name)) show(packed, { update: was ?? null });
  else await putOn(c);
});
// Every newer release the catalog has of the kind shown, one after another, each checked as a single one is. One that
// does not go on leaves the others to go on; at the end it says which did and which did not.
const updateAll = () => withGoggles('Updating…', async () => {
  const { session } = unit(), todo = newerHere(st.list), done = [], not = [];
  st.card = null;
  for (const [i, { id, name, mod, release }] of todo.entries()) {
    const at = todo.length > 1 ? `${i + 1} of ${todo.length}: ` : '';
    try {
      say(`${at}Reading ${name}…`);
      const packed = await fetchRelease(mod, release, { onProgress: (t) => say(at + t) });
      const was = all(st.list).find((x) => x.id === id), why = unseenWhy(packed, was, mod);
      if (why) throw new Error(`${why}. Use its own Update button`);
      await putOn({ packed, file: '', source: null, update: was }, at);
      done.push(`${name} ${release.version}`);
    } catch (e) {
      if (unit().session !== session) throw e;   // (the goggles are gone: so is the rest)
      not.push(`${name}: ${e.message.replace(/\.$/, '')}.`);
      unit().log(`mods: ${id} was not updated: ${e.message}`, 'warn');
    }
  }
  const went = done.length ? `Updated: ${done.join(', ')}.` : '';
  st.said = went;
  if (not.length) st.error = `${went}${went ? ' ' : ''}Not updated: ${not.join(' ')}`;
});
// The release in the window, compared with its source at the tag: when the pilot asks (two counted questions).
const compare = (c) => withGoggles('Reading the source…', async () => {
  const source = await checkSource(c.packed, { onProgress: say });
  if (st.card === c) st.card = { ...c, source, open: true };
});

// ---- The tiles, the same in both tabs
const button = (text, name, fn, cls = '') => { const b = el('button', { textContent: text, className: cls, disabled: !!st.work, onclick: fn }); b.setAttribute('aria-label', `${text} ${name}`); return b; };
const badge = (level, title = '') => { const b = el('span', { className: 'mods-level', textContent: LEVELS[level], title }); b.dataset.level = level; return b; };
// A picture, or for a mod without one the goggles' drawing.
function picture(address) {
  if (address) return el('img', { className: 'pic', src: address, alt: '', loading: 'lazy', draggable: false, onerror: (e) => e.target.replaceWith(picture('')) });
  const box = el('div', { className: 'pic none' });
  box.innerHTML = '<svg viewBox="65 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g fill="none" stroke-width="5"><path d="M190 90l17-32h36l17 32-17 32h-36zM165 90h25M260 90h25"/><circle cx="225" cy="90" r="13"/></g></svg>';
  return box;
}
// facts: the version and who made it; help: one line of what it is; state: what is to be said of it, bad: it is a warning;
// acts: its buttons, or the word in their place. All of it somebody else's text: put in the page as text, never as markup.
function tile({ id, name, level, means, pic, facts, help = '', state = '', long = '', bad = false, ok = true, acts = [] }) {
  const t = el('article', { className: 'mod' }, el('div', { className: 'mod-pic' }, picture(pic), badge(level, means)),
    el('div', { className: 'mod-in' }, el('h4', { textContent: name }), el('p', { className: 'facts', textContent: facts }),
      ...(help ? [el('p', { className: 'help', textContent: help, title: help })] : []),
      ...(state ? [el('p', { className: `state${bad ? ' bad' : ''}`, textContent: state, title: long })] : []),
      el('div', { className: 'acts' }, ...acts)));
  // (pressed anywhere but on a button of it: more about it. Its name is the button for the keyboard)
  const more = el('button', { type: 'button', className: 'more', textContent: name, onclick: () => { if (!st.work) st.said = st.error = ''; st.info = { id, tab: st.tab }; render(); } });
  more.setAttribute('aria-haspopup', 'dialog');
  t.querySelector('h4').replaceChildren(more);
  t.dataset.id = id; t.dataset.ok = ok;
  return t;
}
const word = (text) => el('span', { className: 'have', textContent: text });
const upper = (t) => t.replace(/^./, (c) => c.toUpperCase());
const theirs = (why) => upper(why.toLowerCase().replace('fpvos', 'fpvOS'));   // (the goggles' own words, which are in capitals)
// Whether a mod is one of those searched for: every word is in its name, who made it or what it is.
const found = (...texts) => { const text = texts.filter(Boolean).join(' ').toLowerCase(); return st.find.toLowerCase().split(/\s+/).every((w) => text.includes(w)); };

// Why the catalog has none for these goggles, in a few words (whyNot's sentence is under the pointer).
function shortWhy(o, l) {
  if (!o.mod.releases.length) return 'Withdrawn';
  const whys = o.mod.releases.map((r) => whyNot(r, o.mod.kind, l).why);
  return whys.some((w) => w === 'api' || w === 'engine') || (whys[0] === 'kind' && !l.takes?.length) ? 'Needs a newer fpvOS' : whys[0] === 'kind' ? 'Not on these goggles yet' : 'Not for these goggles';
}
// The buttons that take a mod off the goggles; none for what cannot be taken off.
function removal(x, l) {
  const acts = [];
  // (an update of a game that came with them: off, and the one that came is back)
  if (x.update && (!x.update.card || l.keeps)) acts.push(button(`Back to ${x.included}`, x.name, () => withGoggles(`Removing the update of ${x.name}…`, () => unit().use(async (s) => {
    await took(s, await deleteMod(s, { id: x.id, mark: x.update.mark }));
    globalThis.fpvosCourses?.modsChanged();
    forgetMod(x.id);
    st.said = `${x.name} is back to ${x.included}.`;
  }))));
  if (x.mark && (!x.card || l.keeps)) acts.push(button('Remove', x.name, () => withGoggles(`Removing ${x.name}…`, () => unit().use(async (s) => {
    await took(s, await deleteMod(s, x));
    globalThis.fpvosCourses?.modsChanged();
    forgetMod(x.id);
    st.said = `${x.name} removed.`;
  }))));
  return acts;
}
// Install when it is not on the goggles; else Update, when the catalog has a newer one, and Remove. A mod of the
// same id from somewhere else is on them too, but the catalog does not update it: it is taken off first.
function catalogMod(o, l, put = fromCatalog) {
  const { mod, release } = o, newer = o.state === 'newer', on = o.was ?? [...l.list, ...(l.own ?? [])].find((x) => x.id === mod.id), other = on?.mark && !o.was;
  const acts = on ? removal(on, l) : release ? [button('Install', mod.name, () => put(mod, release, null), 'solid')] : [];
  if (newer) acts.unshift(button('Update', mod.name, () => put(mod, release, on), 'solid'));
  if (on && !acts.length) acts.push(word(on.mark ? 'Installed' : 'Built in'));
  return { id: mod.id, on, mod, release: release ?? mod.releases[0], name: mod.name, level: mod.level, means: LEVEL_MEANS[mod.level], pic: mod.picture || (o.was ? known(o.was).picture : mod.level === 'official' ? known({ id: mod.id }).picture : ''), help: mod.summary, ok: !!release || !!on,
    facts: [newer ? `${on.version} → ${release.version}` : (on ?? release ?? mod.releases[0])?.version, mod.author].filter(Boolean).join(' · '),
    state: other ? (on.from ? 'From another repository' : l.takes?.length ? 'From a file' : '') : release || on ? '' : shortWhy(o, l), long: o.why, acts };
}
function installedMod(x, l, newer, put = fromCatalog) {
  const other = x.mark && !takesKind(x.kind, l), k = known(x), entry = entryFor(st.catalog, x), acts = [];
  if (newer) acts.push(button('Update', x.name, () => put(newer.mod, newer.release, x), 'solid'));
  // (one the catalog has is looked after by it)
  else if (x.from && !entry) acts.push(button('Check for update', x.name, () => checkFor(x)));
  acts.push(...removal(x, l));
  if (!acts.length && !x.mark) acts.push(word('Built in'));
  const why = !x.ok ? theirs(x.why) : other ? 'Not for these goggles' : x.update && !x.update.ok ? `Update ${x.update.version} not used: ${theirs(x.update.why)}`
    : takenBack(st.catalog, l).includes(x.id) || newer?.withdrawn ? `${x.update?.version ?? x.version} was withdrawn` : '';
  const card = !x.mark ? '' : l.keeps ? !x.card && 'Not on the SD card yet' : x.card && 'On the SD card';
  return { id: x.id, mod: entry, release: newer?.release ?? entry?.releases.find((r) => r.version === x.version), from: x.from, name: x.name, level: x.mark ? 'listed' : 'official', on: x, pic: k.picture || entry?.picture, help: k.help || entry?.summary, ok: x.ok && !other, bad: !!why,
    facts: [newer ? `${x.version} → ${newer.release.version}` : x.version, x.by].filter(Boolean).join(' · '), state: [why, card].filter(Boolean).join(' · '),
    long: x.from ? `${x.from.owner}/${x.from.repo}${x.from.tag ?? x.from.ref ? ` at ${x.from.tag ?? x.from.ref}` : ''}` : '', acts };
}

// ---- The mod looked up, in a window over the page
const box = $('mods-card');
const cancel = () => { if (st.work) return; if (st.card) st.card = null; else st.info = null; st.said = st.error = ''; render(); };
box.oncancel = (e) => { e.preventDefault(); cancel(); };
box.onclose = () => { if (!box.open && (st.card || st.info) && !panel.hidden) { if (st.work) render(); else cancel(); } };   // (closed by the browser itself; told late, the next one may be open by now)
box.onclick = (e) => { if (e.target === box) cancel(); };   // (beside it)
function shut() {
  const note = $('mods-note');
  if (box.contains(note)) root.querySelector('.mods-bar').after(note);
  if (box.open) box.close();
  if (!st.card) box.firstChild.replaceChildren();
}
function open(name) {
  const note = $('mods-note');
  box.setAttribute('aria-label', name);
  if (!box.contains(note)) box.append(note);
  if (!box.open) { box.showModal(); box.focus(); }   // (itself, no button: Enter held a little long installs nothing)
}
// What a mod is: from the catalog and the goggles, with nothing asked of GitHub. Its buttons are its tile's.
// What it works with: how it can be played, then the receivers its release names, by name or by chip.
const HOW = { gps: 'GPS', vision: 'No GPS', indoor: 'Indoor' }, ON = { 'soc:rk3568': 'VRX Pro', 'caddx-ascent-vrx-pro': 'VRX Pro', 'soc:ar9311': 'AR9311' };
const worksWith = (mod, release) => [...new Set([...(mod?.plays ?? []).map((p) => HOW[p]),
  ...(release?.devices ?? []).map((d) => ON[d] ?? (d.startsWith('soc:') ? d.slice(4).toUpperCase() : d.split('-').map(upper).join(' ')))])];
const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
// The Map Editor's part in a mod on the goggles: [[what the button says, what the editor then makes]]. A mod that flies race courses has those too.
function mapsOf({ id, on }) {
  if (!on) return [];
  return [...(unit().has('courses') && fliesCourses(on, st.catalog) ? [['Edit courses', 'course']] : []), ...st.maps.filter((x) => x.mod === id).map((x) => [`Edit ${x.name.toLowerCase()}`, x.key])];
}
function about() {
  const l = st.list, { id, tab } = st.info, o = tab === 'catalog' && l && offered(l).find((x) => x.mod.id === id), x = tab !== 'catalog' && l && all(l).find((y) => y.id === id);
  const m = o ? catalogMod(o, l, putNow) : x ? installedMod(x, l, newerFor(st.catalog, l).find((n) => n.id === id), putNow) : null;
  if (!m) { st.info = null; return shut(); }   // (it was taken off)
  const { mod, release } = m, repo = mod?.repo ?? (m.from ? `${m.from.owner}/${m.from.repo}` : '');
  const rows = [
    ...(worksWith(mod, release).length ? [['Compatibility', worksWith(mod, release).join(', ')]] : []),
    ...(mod?.options.length ? [['Options', mod.options.map((t) => upper(t.toLowerCase())).join(', ')]] : []),
    ...(release?.date ? [['Released', day(release.date)]] : []),
    ...(release?.size ? [['Size', `${Math.max(1, Math.round(release.size / 1024))} KB`]] : []),
    ...(repo ? [['Source', el('a', { href: `https://github.com/${repo}`, target: '_blank', rel: 'noopener noreferrer', textContent: repo })]] : []),
  ];
  box.dataset.state = 'about';
  box.firstChild.replaceChildren(
    el('div', { className: 'mod-pic' }, picture(m.pic), badge(m.level, m.means)),
    el('h3', { textContent: m.name }), el('p', { className: 'facts', textContent: m.facts }),
    ...(mod?.help || m.help ? [el('p', { className: 'help', textContent: mod?.help || m.help })] : []),
    ...(m.state ? [el('p', { className: m.bad ? 'checked' : 'state', textContent: m.state })] : []),
    ...(mod?.level === 'listed' ? [el('p', { className: 'state', textContent: LEVEL_MEANS.listed })] : []),
    ...(rows.length ? [el('dl', {}, ...rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', {}, v)]))] : []),
    el('div', { className: 'acts' }, ...m.acts, ...mapsOf(m).map(([text, key]) => button(text, m.name, () => { cancel(); globalThis.fpvosCourses?.edit(key); location.hash = '#courses'; })), el('button', { id: 'mods-cancel', textContent: 'Close', disabled: !!st.work, onclick: cancel })),
  );
  open(m.name);
}

function saveZip({ manifest: m, zip }) {
  const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
  el('a', { href: url, download: `${m.id}-${m.version}.zip` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function card() {
  if (root.hidden || panel.hidden || !(st.card || st.info)) return shut();
  if (!st.card) return about();
  const c = st.card;
  const facts = cardFacts(c), p = previewOf(c.packed, st.list, facts), m = c.packed.manifest;
  box.dataset.state = p.state;
  if (c.cover === undefined) c.cover = p.cover ? URL.createObjectURL(new Blob([c.packed.covers[p.cover]], { type: 'image/jpeg' })) : '';
  const against = { new: '', newer: `${p.was?.version} → ${m.version}`, older: `Older than yours: ${p.was?.version} → ${m.version}`, same: 'Already installed', differs: 'Same version, different files' }[p.state];
  const checked = p.blocked || facts.listed?.level === 'official' ? '' : facts.listed ? LEVEL_MEANS.listed : NOT_APPROVED;
  const long = !p.blocked && c.packed.zip.length > LONG;
  const put = el('button', { id: 'mods-put', className: 'solid', textContent: { same: 'Reinstall', newer: 'Update' }[p.state] ?? 'Install', disabled: !!st.work || !!p.blocked,
    onclick: () => {
      // (somebody else's mod would go: asked first)
      if (p.other && put.dataset.sure !== '1') { put.dataset.sure = '1'; put.textContent = `Replace ${p.was.name}?`; return; }
      withGoggles(`Installing ${m.name}…`, () => putOn(c));
    } });
  const details = el('details', { open: c.open, ontoggle: () => { c.open = details.open; } }, el('summary', { textContent: 'Details' }),
    el('dl', {}, ...p.rows.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })])),
    // a release of a mod that runs as it is written: its zip can be compared with its source, when the pilot asks
    ...(c.packed.from?.sha256 && m.engine !== 'program' && !c.source ? [el('button', { id: 'mods-compare', textContent: 'Compare with source', disabled: !!st.work, onclick: () => compare(c) })] : []));
  box.firstChild.replaceChildren(
    ...(m.kind === 'ar-game' ? [el('div', { className: 'mod-pic' }, picture(c.cover), badge(facts.listed?.level ?? 'listed'))] : []),
    el('h3', { textContent: m.name }), el('p', { className: 'facts', textContent: [m.version, m.author].filter(Boolean).join(' · ') }),
    ...(m.help ? [el('p', { className: 'help', textContent: m.help })] : []),
    ...(against ? [el('p', { className: 'against', textContent: against })] : []),
    ...(p.blocked ? [el('p', { className: 'blocked', textContent: p.blocked })] : checked ? [el('p', { className: 'checked', textContent: checked })] : []),
    ...p.notes.filter((t) => t !== NOT_APPROVED).map((t) => el('p', { className: 'left', textContent: t })),
    ...(long ? [el('p', { className: 'left', textContent: `${sizeWords(c.packed.zip.length)} takes many minutes over USB. Faster: save the zip, put it in fpvos/mods on the goggles’ SD card with a card reader, and restart the goggles.` })] : []),
    details,
    el('div', { className: 'acts' },
      put, ...(long ? [el('button', { id: 'mods-save', textContent: 'Save the zip', onclick: () => saveZip(c.packed) })] : []),
      el('button', { id: 'mods-cancel', textContent: 'Cancel', disabled: !!st.work, onclick: cancel })),
  );
  open(m.name);
}

// ---- The page
function redraw() { drawn = []; render(); }   // (nothing new from the goggles: another tab or kind, or a search)
function render() {
  const u = unit(), session = u?.session ?? null, why = u?.why ?? null;
  if (st.session !== session) Object.assign(st, { session, has: null, list: null, said: '', error: '', card: null, info: null, tab: 'catalog', kind: 'ar-game', find: '' });
  const ready = !!session && why === '';
  if (ready && st.has === null && !st.work && !st.error && !panel.hidden) { read(); return; }
  root.hidden = !(ready && st.has);
  // Refresh: at the end of the tabs, or under what was not read
  const again = $('mods-reload'), bar = root.querySelector('.mods-tabs');
  again.hidden = !ready || (root.hidden && !!st.work);
  again.disabled = !!st.work || st.checking;
  if (root.hidden) { if (again.parentElement !== panel) $('mods-about').after(again); } else if (again.parentElement !== bar) bar.append(again);
  $('mods-about').textContent = root.hidden ? st.work || st.error : '';
  if (root.hidden || panel.hidden) { card(); drawn = []; return; }   // (drawn when it is shown)
  // nothing new to draw: its buttons stay as they are
  const from = [st.list, st.card, st.info, st.work, st.said, st.error, st.catalog, st.checking, st.catalogWhy];
  if (drawn.length && from.every((v, i) => v === drawn[i])) return;
  drawn = from;
  const l = st.list ?? { list: [], takes: [], later: [] }, kinds = kindsOf(l);
  if (!kinds.includes(st.kind)) st.kind = kinds[0];
  const newer = newerFor(st.catalog, l), here = newerHere(l), is = (kind) => kindOf(kind, l) === st.kind;
  const mods = all(l).filter((x) => is(x.kind)), offers = offered(l).filter((o) => is(o.mod.kind));

  for (const b of tabs.children) {
    const on = b.dataset.tab === st.tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    $(`mods-${b.dataset.tab}`).hidden = !on;
  }
  // (on its tab, how many of all kinds have a newer release)
  const count = tabs.querySelector('[data-tab="installed"] .count');
  count.textContent = newer.length || '';
  count.title = newer.length ? `${newer.length} to update` : '';
  root.querySelector('.mods-bar').hidden = st.tab === 'manual';
  $('mods-kinds').replaceChildren(...kinds.map((kind) => {
    const b = el('button', { type: 'button', textContent: kind === 'other' ? 'Other' : kindHeading(kind, l), onclick: () => { st.kind = kind; st.find = ''; redraw(); $('mods-kinds').querySelector('[aria-pressed="true"]').focus(); } });
    b.dataset.kind = kind;
    b.dataset.newer = kinds.length > 1 && newer.some((n) => kindOf(n.mod.kind, l) === kind);
    b.setAttribute('aria-pressed', String(kind === st.kind));
    return b;
  }));
  if ($('mods-find').value !== st.find) $('mods-find').value = st.find;
  $('mods-find').hidden = !st.find && (st.tab === 'catalog' ? offers : mods).length < SEARCH_FROM;

  const none = `Nothing found for “${st.find.trim()}”.`;
  const listed = offers.filter((o) => found(o.mod.name, o.mod.author, o.mod.repo, o.mod.summary)).map((o) => tile(catalogMod(o, l)));
  $('mods-catalog-list').replaceChildren(...listed);
  $('mods-catalog-why').textContent = st.catalogWhy || (listed.length ? '' : !st.catalog ? 'Reading the catalog…' : offers.length ? none : 'Nothing here yet.');
  const on = mods.filter((x) => found(x.name, x.by, x.from && `${x.from.owner}/${x.from.repo}`, known(x).help)).map((x) => tile(installedMod(x, l, here.find((n) => n.id === x.id))));
  $('mods-list').replaceChildren(...on);
  $('mods-list-none').textContent = on.length ? '' : mods.length ? none : 'Nothing here yet.';
  const [text, update] = $('mods-updates').children;
  $('mods-updates').hidden = !here.length;
  text.textContent = here.length === 1 ? '1 update' : `${here.length} updates`;
  update.textContent = here.length > 1 ? 'Update all' : 'Update';
  update.disabled = !!st.work;
  for (const id of ['mods-fetch', 'mods-file', 'mods-address']) $(id).disabled = !!st.work;
  card();
  $('mods-note').textContent = st.work || st.error || st.said;
  $('mods-note').dataset.kind = st.work ? 'work' : st.error ? 'error' : '';
}

$('mods-reload').onclick = () => { if (st.work) return; if (st.has) read(); else { st.has = null; st.error = st.said = ''; render(); } };
new MutationObserver(render).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
loaded.then(redraw);
globalThis.fpvosMods = { unit: render, st };   // unit: app.js, when the unit changed; st for the tests
render();
