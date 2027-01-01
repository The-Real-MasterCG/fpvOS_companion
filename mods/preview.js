// What the page says of a mod before it goes on the goggles: a mod is never put on by being looked
// up, only by the button under this. No browser APIs: the page and the Node tests share this file.
import { KINDS, coverFor, jpegSize, runsOn } from './pack.js';
import { fromHome, sizeWords as size, tooLarge } from './goggles.js';
import { OLDER_WAY, compareVersions, olderWay } from './sources.js';

export const kindName = (kind) => KINDS[kind]?.one ?? `“${kind}”`;
// "somebody/ring-run at v1.2.0, commit 1a2b3c4" (a mod read file by file at a commit)
export const fromWords = (from) => `${from.owner}/${from.repo}${from.ref ? ` at ${from.ref}` : ''}, commit ${from.commit.slice(0, 7)}`;

// Whether we approved this very zip, in the card's words. listed: the catalog's entry for it (the same
// SHA-256: { level, attested }, catalog.js listedAs) or null; catalog: 'read' or 'unread' (it was not
// read, or could not be). Nothing here says more than the catalog does.
export function checkOf(packed, { listed = null, catalog = 'unread' } = {}) {
  if (catalog !== 'read') return 'Not known: the fpvOS catalog was not read';
  return !listed ? 'Not approved by us: this file is not in the fpvOS catalog' : `Approved by us, in the fpvOS catalog${listed.attested === true ? ', build checked' : ''}`;
}
export const NOT_APPROVED = 'We have not looked at this file. Put it on only if you trust who made it.';
// Of a mod that takes the place of one with its id (was: the goggles' list's): whose that one is, when it is somebody
// else's; '' when it is the same mod's. The repository says it, or for one that came without any, its author.
export function otherOnes(packed, was) {
  const m = packed.manifest, repo = (from) => `${from.owner}/${from.repo}`.toLowerCase();
  if (!was?.mark || was.mark === packed.mark) return '';
  const other = packed.from && was.from ? repo(packed.from) !== repo(was.from) : (m.author ?? '').trim().toLowerCase() !== (was.by ?? '').trim().toLowerCase();
  return other ? [was.name, was.by && `by ${was.by}`, was.from && `from ${was.from.owner}/${was.from.repo}`].filter(Boolean).join(' ') : '';
}
// Why a mod with a program of its own (native code) cannot go on these goggles; '' when it can. All of
// these hold when it can: the goggles run programs, the zip has one built for their chip
// (bin/<chip>/main), it is a release (repository, tag, SHA-256), and the catalog lists that very zip
// with its build checked. The page checks no build itself: whoever makes the catalog does, where it can be proved.
export const PROGRAM_FROM_CATALOG = 'A mod with a program of its own is put on from the catalog only: that is where its build is checked.';
export const PROGRAM_NO_CATALOG = 'The catalog cannot be read right now, and a mod with a program of its own is put on from it only.';
export function programWhy(packed, l, { listed = null, catalog = 'unread' } = {}) {
  const socs = packed.socs ?? [];
  if (!(l.engines ?? ['luau']).includes('program')) return 'These goggles do not run a mod with a program of its own: update their fpvOS first.';
  if (!l.soc) return 'The goggles did not say which chip they have, so a mod with a program of its own cannot be put on.';
  if (!socs.includes(l.soc)) return `${packed.manifest.name} has no program built for these goggles (${l.soc}): it has one for ${socs.join(', ')}.`;
  if (!packed.from?.sha256) return PROGRAM_FROM_CATALOG;
  if (catalog !== 'read') return PROGRAM_NO_CATALOG;
  if (!listed) return PROGRAM_FROM_CATALOG;
  if (listed.attested !== true) return 'It is in the fpvOS catalog, but its build is not checked there yet: a mod with a program of its own is put on only once it is.';
  return '';
}
// What comparing a release with its source found (sources.js checkSource), in the card's words.
export function sourceWords(source) {
  if (source.sourceChecked) return 'The same as the source at the tag';
  const names = (source.differs ?? []).slice(0, 8).map((d) => `${d.name}${d.how === 'added' ? ' (only in the release)' : d.how === 'removed' ? ' (only in the source)' : ''}`).join(', ');
  return `Differs from the source at the tag${names ? `: ${names}${source.differs.length > 8 ? `, and ${source.differs.length - 8} more` : ''}` : ''}`;
}

// Why a mod with the id of a game that came with the goggles (game: theirs) cannot go on; '' when it can: it is a newer one
// of that very game, a release from its own repository that the catalog lists as ours, and the goggles take updates.
export function updateWhy(packed, l, game, { listed = null, catalog = 'unread' } = {}) {
  const m = packed.manifest, came = game.included ?? game.version;
  if (!fromHome(m.id, packed.from)) return `"${m.id}" is the id of a game that came with the goggles: a mod needs one of its own.`;
  if (!l.updates) return `${m.name} came with these goggles. A newer one goes on once their fpvOS is updated.`;
  if (compareVersions(m.version, came) <= 0) return `These goggles came with ${came} of ${m.name} already.`;
  if (m.engine === 'program') return 'A game that comes with the goggles has no program of its own.';
  if (catalog !== 'read') return 'A game that came with the goggles is updated from the catalog only, and it was not read yet.';
  return listed?.level === 'official' ? '' : 'A game that came with the goggles is updated from the catalog only, and this is not in it.';
}

// Whether "Update all" may put a newer release on without its card being seen; '' when it may, else why not. was: the mod on
// the goggles (one of the list's, or a game of own), mod: the catalog's entry. Everything that stops a single one stops
// it as well (previewOf); this is what the pilot would have read on the card: another maker or name, or a program
// where there was a script (or where the version on the goggles is not in the catalog, so nobody can tell).
export function unseenWhy(packed, was, mod) {
  const m = packed.manifest;
  if (m.id !== mod.id) return `its release holds another mod (${m.name})`;
  if (!was.mark) return '';   // (a game that came with the goggles: ours, from its own repository)
  if ((m.author ?? '') !== (was.by ?? '')) return `it is by ${m.author || 'nobody named'} now, not by ${was.by || 'nobody named'}`;
  if (m.name !== was.name) return `it is called ${m.name} now`;
  if (m.engine === 'program' && mod.releases.find((r) => r.version === was.version)?.engine !== 'program') return 'it has a program of its own now';
  return '';
}

// packed: a mod as pack.js / sources.js answer (manifest, zip, files, mark, socs, from, changed), list: the
// goggles' (goggles.js parseList), file: the zip file's name when it came from one; listed, catalog: what
// the catalog says of it (checkOf), source: checkSource's answer once the pilot asked.
// { state: against the mod of its id on the goggles: 'new' | 'newer' | 'older' | 'same' (the very
//   files) | 'differs' (its version, other files), was: that mod or null, blocked: why it cannot go on
//   these goggles ('' when it can), rows: [[label, words]] of the card, in order,
//   other: whose mod it would take the place of, when that is somebody else's (otherOnes): asked about before it goes on,
//   cover: the name of the picture to show (packed.covers) or '', notes: what is left out of it, in words }
// A mod with a program of its own goes on from the catalog only (programWhy): when it cannot, the
// card's Check line says why, and that is what blocks it. A mod with the id of a game that came with
// the goggles (their list's own) is blocked too, but for an update of that game (updateWhy): they refuse it, and only once all of it was sent.
export function previewOf(packed, list, { file = '', listed = null, catalog = 'unread', source = null } = {}) {
  const m = packed.manifest, l = list ?? { list: [], takes: [], later: [], device: '', soc: '', keeps: '' };
  const game = (l.own ?? []).find((x) => x.id === m.id) ?? null;
  const was = game ? (l.updates ? { ...game, mark: game.update?.mark ?? '', card: !!game.update?.card } : null) : l.list.find((x) => x.id === m.id) ?? null;
  const state = !was ? 'new' : was.mark === packed.mark ? 'same' : was.version === m.version ? 'differs' : compareVersions(m.version, was.version) < 0 ? 'older' : 'newer';
  const fits = !l.device || runsOn(m.devices, l.device, l.soc);
  const taken = l.takes.length ? l.takes.some((t) => t.kind === m.kind) : m.kind === 'ar-game';
  const later = l.later.find((t) => t.kind === m.kind);
  const release = packed.from?.sha256 ? packed.from : null;
  const program = m.engine === 'program' ? programWhy(packed, l, { listed, catalog }) : '', check = program || checkOf(packed, { listed, catalog });
  const blocked = !taken ? (later ? `${later.name}: not on these goggles yet.` : l.takes.length ? `These goggles do not take a mod of this kind (${kindName(m.kind)}).` : 'These goggles take AR games only: update their fpvOS first.')
    : !fits ? `${m.name} is not for these goggles: its "devices" lists ${m.devices.join(', ')}.`
    : m.kind === 'ar-game' && olderWay(m.api, m.engine, l) ? OLDER_WAY
    : game && updateWhy(packed, l, game, { listed, catalog }) ? updateWhy(packed, l, game, { listed, catalog })
    : program ? program
    : was?.card && !l.keeps ? `${m.name} is on the goggles’ SD card already: take it off there first.`
    : tooLarge(m.name, packed.zip.length, l);
  const other = blocked || game ? '' : otherOnes(packed, was);
  const notes = [...(packed.notes ?? []), ...(!blocked && !listed && !game ? [NOT_APPROVED] : []),
    ...(other ? [`The goggles have another mod with the id “${m.id}”: ${other}. This one takes its place.`] : [])];
  const covers = packed.covers ?? {}, cover = coverFor(Object.keys(covers), m.settings), more = Object.keys(covers).filter((n) => n !== 'cover.jpg').length;
  const picture = [cover && `${jpegSize(covers[cover]).join(' x ')}, ${size(covers[cover].length)}`, more && `${more} for its options`].filter(Boolean).join('; ');
  const against = { new: 'New: not on the goggles yet', newer: `${was?.version} → ${m.version}`, older: `${was?.version} → ${m.version}: an older one`,
    same: 'The goggles have exactly this', differs: 'Same version number, different files' }[state];
  const changed = packed.changed?.length ? packed.changed.slice(0, 12).map((c) => `${c.name}${c.how === 'added' ? ' (new)' : c.how === 'removed' ? ' (removed)' : ''}`).join(', ')
    + (packed.changed.length > 12 ? `, and ${packed.changed.length - 12} more` : '') : '';
  const rows = [
    ['Version', m.version],
    ['Kind', kindName(m.kind).replace(/^./, (c) => c.toUpperCase())],
    ...(m.author ? [['By', m.author]] : []),
    ...(release ? [['Repository', `${release.owner}/${release.repo}`], ['Tag', release.tag], ['SHA-256', `${release.sha256.slice(0, 12)}…`]]
      : [['From', packed.from ? fromWords(packed.from) : file ? `The zip file ${file}` : 'A zip']]),
    ...(check ? [['Check', check]] : []), ...(release && source ? [['Source', sourceWords(source)]] : []),
    ['Files', `${packed.files.length} file${packed.files.length > 1 ? 's' : ''}, ${size(packed.zip.length)}`],
    ...(m.kind === 'ar-game' ? [['Picture', picture || 'None: the goggles show a drawing']] : []),
    ['For these goggles', !l.device ? 'The goggles did not say which they are' : fits ? 'Yes' : `No: its "devices" lists ${m.devices.join(', ')}`],
    ['On the goggles', against],
    ...(changed ? [['Files changed', changed]] : []),
  ];
  return { state, was, other, blocked, rows, cover, notes };
}
