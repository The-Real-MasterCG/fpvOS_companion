// The pictures of the games on the goggles, and what each game is, in words. The goggles say neither (goggles.js): the
// ones of the games that came with them are here, and those of a mod put on from this browser are kept in it
// (IndexedDB), by the mod's mark: the same files. Nothing is asked of any server for them.
import { coverFor } from './pack.js';
import { entryFor } from './catalog.js';
import { homeRepo } from './goggles.js';

// The games that came with the goggles, as their own mod.json and covers have them (kestrel-gnd mods/).
export const OWN = {
  'ar-gates': { covers: ['cover.jpg'], help: "Race a course of gates with lap times: your own, recorded where you fly, or one we make, EASY to HARD with loops. In the air, Down sends you back to gate 1. It cannot see trees, wires or people." },
  'popup-gates': { covers: ['cover.jpg'], help: "One gate at a time comes up ahead, for a few seconds. Gates in a row score more. It cannot see trees, wires or people." },
  'coin-run': { covers: ['cover.jpg'], help: "20 coins against the clock, in any order. In a Play Area they are spread over it; without one they are left where you fly. In the air, Down starts again, twice sets new ones. It cannot see trees, wires or people." },
  'freestyle-playground': { covers: ['cover.jpg'], help: "A dive tower, a trick box that asks for a move, and a gate to loop over, in any order for one score. Its Level adds a chimney, a crane and more to fly through. It cannot see trees, wires or people." },
  'air-race': { covers: ['cover.jpg'], help: "12 gates in the air. Fly each as the drawing in it shows; the nearer, the more points. Its Race Level says how hard: banks, then steeper ones, then upside down and backward. It cannot see trees, wires or people." },
  'bando': { covers: ['cover.jpg'], help: "A building of light to fly into. Through the lit gap scores, more the sooner after the last; down the shaft from the roof scores most. Through a wall ends the chain. It cannot see trees, wires or people." },
  'snake': { covers: ['cover.jpg'], help: "Take the pellets. The way you flew stays behind you as a tail, longer with each one: fly into it and the run is over. Over or under it is fair. It cannot see trees, wires or people." },
  'worlds': { covers: ['cover.jpg', 'cover-world-1.jpg'], help: "A world in the air to fly in: an island with tunnels, or a canyon with a river. Its option World says which. They cannot see trees, wires or people." },
  'lockdown': { covers: ['cover.jpg'], help: "Security machines come in waves. Stand in the air and turn to face them: the gun fires by itself, or with USER1 (its option Fire); with Auto Aim it finds them too. One that takes aim is put off by a hit. Made for a room, without a GPS; larger with one. Leave the quad still for 2 s before you arm. It cannot see walls or people." },
};

const MOST = 60;   // mods whose pictures are kept, the last put on first
const kept = new Map(), urls = new Map();   // id -> { id, mark, help, settings, covers: { name: Blob }, at }
const db = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('fpvos-mods', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('mods', { keyPath: 'id' });
  r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
});
async function store(mode, fn) {
  const d = await db();
  try {
    return await new Promise((resolve, reject) => {
      const t = d.transaction('mods', mode), r = fn(t.objectStore('mods'));
      t.oncomplete = () => resolve(r?.result); t.onerror = t.onabort = () => reject(t.error);
    });
  } finally { d.close(); }
}
const drop = (id) => { for (const [k, url] of urls) if (k.startsWith(`${id}/`)) { URL.revokeObjectURL(url); urls.delete(k); } };
// (a browser that keeps nothing, a private window: they are there until the page is closed)
export const loaded = store('readonly', (s) => s.getAll()).then((all) => { for (const m of all) if (!kept.has(m.id)) kept.set(m.id, m); }).catch(() => {});

// A mod that was put on: packed (pack.js).
export function keepMod({ manifest: m, mark, covers }) {
  const one = { id: m.id, mark, courses: m.courses, help: m.help, settings: m.settings, at: Date.now(), covers: Object.fromEntries(Object.entries(covers).map(([n, b]) => [n, new Blob([b], { type: 'image/jpeg' })])) };
  drop(m.id); kept.set(m.id, one);
  const old = [...kept.values()].sort((a, b) => b.at - a.at).slice(MOST);
  for (const o of old) { drop(o.id); kept.delete(o.id); }
  return store('readwrite', (s) => { s.put(one); old.forEach((o) => s.delete(o.id)); }).catch(() => {});
}
export function forgetMod(id) { drop(id); kept.delete(id); return store('readwrite', (s) => s.delete(id)).catch(() => {}); }

// Whether a mod on the goggles (x: goggles.js's, of its list or its own) flies race courses. The goggles do not say it: it
// is known of the very mod put on from this browser, and of the version the catalog tells of. Not of one that cannot be played.
export function fliesCourses(x, catalog) {
  const now = x.update?.ok ? { ...x, ...x.update } : x;
  if (now.ok === false) return false;
  if (known(now).courses || (!x.mark && known({ id: x.id }).courses)) return true;
  const e = now.mark ? entryFor(catalog, now) : catalog?.mods.find((m) => m.id === x.id && m.level === 'official' && m.repo.toLowerCase() === homeRepo(x.id).toLowerCase());
  return !!e?.courses && e.releases[0]?.version === now.version;
}

// What is known here of a game on the goggles: { help, picture: its address or '', courses: it flies race courses }. x: goggles.js's, of its list
// (with a mark) or its own; values: what its options are now ({ option: value }).
export function known(x, values = {}) {
  if (!x.mark) {
    const o = OWN[x.id];
    const name = o ? coverFor(o.covers, [...new Set(o.covers.map((c) => /^cover-(.+)-\d+\.jpg$/.exec(c)?.[1]).filter(Boolean))].map((id) => ({ id, def: 0 })), values) : '';
    return { courses: x.id === 'ar-gates', help: o?.help ?? '', picture: name ? new URL(`covers/${x.id}-${name}`, import.meta.url).href : '' };
  }
  const m = kept.get(x.id);
  if (!m || m.mark !== x.mark) return { help: '', picture: '', courses: false };
  const name = coverFor(Object.keys(m.covers), m.settings, values), key = `${x.id}/${name}`;
  if (name && !urls.has(key)) urls.set(key, URL.createObjectURL(m.covers[name]));
  return { courses: m.courses === true, help: m.help, picture: name ? urls.get(key) : '' };
}
