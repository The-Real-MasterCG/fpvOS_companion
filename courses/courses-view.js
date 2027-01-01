// Map Editor (#courses): a race course, or a map for a mod, put on a real map (Ascent VRX Pro).
// A course is gates in the order they are flown, courses/course.js's, and any racing mod can have it. A
// mod's map has what that mod's mod.json says can be placed: gates, points, paths and zones
// (items.js). The map under both is courses/map.js's; this is the page between them.
//
// Save keeps it on the goggles; Import and Export are for files. What can be made is what the connected goggles
// take: race courses (goggles.js), and the maps their mods ask for (maps.js).
//
// Nothing leaves this computer by itself. Map pictures and ground heights are
// asked of their servers only after the pilot turned them on, on this visit; what
// is being built is kept in this browser (localStorage) until New.

import {
  History, MAX_GATES, NAME_MAX, PRESETS, SIZE, bestLap, check, clamp, cleanName, emptyCourse, farthest, fileName, fixed,
  formatCourse, formatShape, highest, identity, identityText, lowest, middle, offset, parseCourse, parsePlace, place, placeOk, racingLine, settle, transform, turn360,
} from './course.js';
import { MapView, NEAR, toWorld, fromWorld } from './map.js';
import { Ground3D } from './ground3d.js';
import { drawCourse, drawHere, drawThings, edgeHandle, itemColour, liftHandle, drawSide, standIn, turnHandle } from './draw.js';
import { MAX_POINTS, MAX_THINGS, checkMap, countOf, emptyMap, formatMap, itemOf, mapFileName, mapHead, newThing, numberOf, parseMap, spotOf, spotsOf, valuesOf } from './items.js';
import { GROUND, groundAt, loadKey, photosAt, sourceFor, sources } from './sources.js';
import { readTrack } from './imports.js';
import { coursesSupported, deleteCourse, readCourse, readList, sendCourse } from './goggles.js';
import { saveText } from '../save.js';
import { chooseMap, deleteMap, mapsSupported, readDecl, readList as readMapList, readMap, sendMap } from './maps.js';

const root = document.getElementById('courses');
const $ = (id) => document.getElementById(id);
const DRAFT = 'fpvos-course-draft', MAP_DRAFTS = 'fpvos-map-drafts', LAST = 'fpvos-map-kind';
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;

root.innerHTML = `
  <a class="view-back" href="#">← fpvOS Companion</a>
  <section class="panel" id="cb-top">
    <div class="cb-title">
      <h1>Map Editor</h1>
      <p class="lead">Race courses and maps for mods, placed where you fly.</p>
    </div>
    <p class="note" id="cb-none" hidden>No installed mod uses maps.</p>
    <div class="cb-bar">
      <label class="cb-field cb-for"><span>Map for</span><select id="cb-for"></select></label>
      <label class="cb-field cb-name"><span>Name</span><input id="cb-name" maxlength="${NAME_MAX}" placeholder="COURSE" autocomplete="off" spellcheck="false"></label>
      <label class="cb-field" id="cb-made-for"><span>Made for</span><select id="cb-preset">${Object.entries(PRESETS).map(([id, p]) => `<option value="${id}">${p.name} · ${p.size} m gates</option>`).join('')}</select></label>
      <div class="cb-files">
        <button id="cb-new">New</button>
        <button id="cb-open">Import…</button>
        <button id="cb-export">Export…</button>
        <button id="cb-save" class="solid">Save</button>
      </div>
      <input id="cb-file" type="file" accept=".txt,.json,text/plain,application/json" hidden>
    </div>
    <p class="note" id="cb-preset-note" hidden><span></span> <button id="cb-preset-all" class="link">Change all gates</button></p>
    <p class="cb-say" id="cb-say" role="status"></p>
  </section>
  <div class="cb-main">
    <div class="cb-left">
    <section class="cb-map" aria-label="Map">
      <canvas id="cb-ground3d" aria-hidden="true" hidden></canvas>
      <canvas id="cb-canvas" tabindex="0" role="application" aria-label="Course map" aria-describedby="cb-keys"></canvas>
      <div class="cb-modes" role="group" aria-label="What a tap on the map does">
        <button data-mode="move" title="Choose and move gates (V)">${icon('<path d="M5 3l14 8-6 1.5L10 19z"/>')}<span>Move</span></button>
        <button data-mode="add" title="Add gates (A)">${icon('<circle cx="12" cy="12" r="9"/><path d="M12 8.5v7M8.5 12h7"/>')}<span>Add gates</span></button>
        <button data-mode="takeoff" title="Set the take-off point (T)">${icon('<circle cx="12" cy="12" r="9"/><path d="M9 8v8M15 8v8M9 12h6"/>')}<span>Take-off</span></button>
      </div>
      <div class="cb-items" id="cb-items" role="group" aria-label="What to place" hidden></div>
      <div class="cb-zoom">
        <button id="cb-in" aria-label="Zoom in">+</button><button id="cb-out" aria-label="Zoom out">−</button>
        <button id="cb-fit" aria-label="Show the whole course" title="Show the whole course (F)">${icon('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>')}</button>
        <button id="cb-locate" aria-label="Go to where I am" title="Go to where I am (L)">${icon('<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>')}</button>
        <button id="cb-north" aria-label="Turn north up" title="Turn north up">${icon('<path class="cb-needle" d="M12 3l5 9H7z"/><path d="M7 12h10l-5 9z"/>')}</button>
      </div>
      <div class="cb-undo"><button id="cb-undo" title="Undo (Ctrl+Z)" aria-label="Undo">${icon('<path d="M8 5L4 9l4 4M4 9h10a6 6 0 010 12h-3"/>')}</button><button id="cb-redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">${icon('<path d="M16 5l4 4-4 4M20 9H10a6 6 0 000 12h3"/>')}</button></div>
      <div class="cb-hint" id="cb-hint" role="status"></div>
      <div class="cb-ask" id="cb-ask">
        <h2>Which map?</h2>
        <p>The pictures come from a map server, which then sees your internet address and the area you look at. Your course is not sent.</p>
        <div class="cb-ask-buttons"></div>
        <button data-source="" class="link">No map: a plain grid in metres</button>
      </div>
      <div class="cb-credit" id="cb-credit"></div>
    </section>
  <section class="panel" id="cb-heights">
    <div class="panel-head"><div><h2 id="cb-heights-title">Heights</h2><p id="cb-heights-lead">Along the lap, over the take-off point. Drag a gate up or down.</p></div>
      <button id="cb-ground">Look up ground height</button></div>
    <canvas id="cb-profile" aria-label="Heights along the lap"></canvas>
    <p class="note" id="cb-ground-note"></p>
  </section>
  <section class="panel cb-know">
    <h2>What the map cannot tell you</h2>
    <p>Pictures can be years old and a few metres off. They show no wires, new buildings, people or animals, and not how high trees are. <b>Walk the field before you fly</b>, keep every gate and turn clear of obstacles, keep the aircraft in sight, and check the rules for that place. On the goggles, gates also move by a metre or more with the GPS.</p>
    <p class="note" id="cb-keys">Keys on the map: arrows move the chosen one 1 m (Shift: 5 m, Alt: 0.1 m), Page Up and Page Down its height, [ and ] turn it, N and P next and previous, Delete removes it, + and − zoom, Ctrl+Z undoes. L goes to where you are. , and . turn the view.</p>
  </section>
    </div>
    <aside class="cb-side">
      <section class="panel" id="cb-place">
        <h2>Go to a place</h2>
        <div class="cb-go"><input id="cb-goto" placeholder="Latitude, longitude" aria-label="Latitude, longitude" autocomplete="off" spellcheck="false"><button id="cb-goto-go">Go</button></div>
        <p class="note">Copy the numbers from any map app, or <button id="cb-here" class="link">ask this device where it is</button>.</p>
      </section>
      <section class="panel" id="cb-whole" hidden>
        <h2 id="cb-whole-title">Whole course</h2>
        <p class="note">Drag it to its place, then turn it to fit the field. Heights and sizes stay as they are.</p>
        <label class="cb-row"><span>Turn</span><input type="range" id="cb-turn" min="-180" max="180" step="1"><output id="cb-turn-value"></output></label>
        <label class="cb-row"><span>Distances</span><input type="range" id="cb-scale" min="30" max="400" step="5"><output id="cb-scale-value"></output></label>
        <div class="cb-buttons"><button id="cb-whole-done" class="solid">Done</button><button id="cb-whole-cancel" class="link">Put it back</button></div>
      </section>
      <section class="panel" id="cb-gate" hidden>
        <div class="cb-gate-head"><h2 id="cb-gate-title"></h2>
          <div><button id="cb-earlier" title="Fly it earlier">Earlier</button><button id="cb-later" title="Fly it later">Later</button><button id="cb-delete" title="Delete (Del)">Delete</button></div></div>
        <label class="cb-row"><span>Height</span><input type="range" id="cb-height-range" step="0.5"><span class="cb-number"><input type="number" id="cb-height" step="0.5" inputmode="decimal"> m</span></label>
        <p class="cb-under" id="cb-height-note"></p>
        <label class="cb-row"><span>Heading</span><input type="range" id="cb-heading-range" min="0" max="359" step="1"><span class="cb-number"><input type="number" id="cb-heading" min="0" max="359" step="1" inputmode="numeric"> °</span></label>
        <div class="cb-under cb-buttons"><button id="cb-along" class="link">Face along the course</button><button id="cb-round" class="link">Turn round</button></div>
        <label class="cb-row"><span>Size</span><input type="range" id="cb-size-range" min="${SIZE.min}" max="${SIZE.max}" step="${SIZE.step}"><span class="cb-number"><input type="number" id="cb-size" min="${SIZE.min}" max="${SIZE.max}" step="${SIZE.step}" inputmode="decimal"> m</span></label>
        <div class="cb-under cb-buttons"><button id="cb-same-size" class="link">All gates this size</button><button id="cb-same-height" class="link">All gates this height</button></div>
        <label class="cb-row cb-where"><span>Place</span><input id="cb-gate-place" autocomplete="off" spellcheck="false" inputmode="decimal"></label>
        <div id="cb-gate-fields"></div>
      </section>
      <section class="panel" id="cb-thing" hidden>
        <div class="cb-gate-head"><h2 id="cb-thing-title"></h2>
          <div><button id="cb-point-delete">Delete point</button><button id="cb-thing-delete" title="Delete (Del)">Delete</button></div></div>
        ${[['height', 'Height', 0.5, 'm'], ['heading', 'Heading', 1, '°'], ['radius', 'Radius', 1, 'm'], ['bottom', 'From', 1, 'm'], ['top', 'Up to', 1, 'm']].map(([id, name, step, unit]) => `<label class="cb-row" id="cb-t-${id}-row"><span>${name}</span><input type="range" id="cb-t-${id}-range" step="${step}"><span class="cb-number"><input type="number" id="cb-t-${id}" step="${step}" inputmode="decimal"> ${unit}</span></label>`).join('')}
        <div id="cb-thing-fields"></div>
      </section>
      <section class="panel" id="cb-values" hidden><h2>Settings</h2><div id="cb-map-fields"></div></section>
      <section class="panel">
        <div class="panel-head"><h2 id="cb-list-title">Course</h2><button id="cb-whole-start" class="link">Move or turn it all</button></div>
        <dl class="cb-facts" id="cb-facts"></dl>
        <ol class="cb-list" id="cb-list"></ol>
        <ul class="cb-checks" id="cb-checks" aria-label="Checks"></ul>
      </section>
      <section class="panel" id="cb-goggles">
        <div class="panel-head"><h2>Saved</h2><button id="cb-gog-read" class="link" hidden>Read again</button></div>
        <p class="note" id="cb-gog-note" role="status"></p>
        <ul class="cb-gog-list" id="cb-gog-list" aria-label="Saved"></ul>
      </section>
    </aside>
  </div>
  <dialog id="cb-save-dialog">
    <h2 id="cb-save-title">Export the course</h2>
    <p id="cb-save-lead"></p>
    <div class="cb-save-choice">
      <button id="cb-save-course" class="solid">With its place<small>Anyone with this file can see where you fly.</small></button>
      <button id="cb-save-shape">Shape only<small>Sizes, heights and distances, with no place. The name is in it: choose one that does not give the place away.</small></button>
    </div>
    <p class="note" id="cb-save-id"></p>
    <div class="ask-buttons"><button id="cb-save-close" class="link">Close</button></div>
  </dialog>
  <dialog id="cb-gog-dialog">
    <h2 id="cb-gog-title"></h2>
    <p id="cb-gog-text"></p>
    <div class="ask-buttons" id="cb-gog-answers"></div>
  </dialog>`;

// ------------------------------------------------------------------ state --

const state = {
  history: new History(emptyCourse()),
  kind: 'course',     // what is made: 'course', or a mod's map, one of kinds
  want: '', opened: false,   // what to make once the goggles were read; whether they were on this visit
  chosen: -1,         // of the gates
  thing: -1, point: 0,   // of the things a mod's map has beside gates, and of a path's points
  item: '',           // what a tap puts down, on a mod's map
  mode: 'takeoff',
  whole: null,        // the course as it was, while all of it is moved: { base, from, to, turn, scale }
  source: '',         // 'photo', 'map', one country's pictures, or '' for the grid
  asked: false,       // a map or the grid was chosen on this visit
  ground: null,       // { key, home, line: [], gates: [] } metres over the take-off
  groundSay: '',
  mapSay: '',
  say: '', sayKind: '',
};
const course = () => state.history.course;
// The maps the mods on the goggles take, by 'mod/map': { mod: its id, which: the map's, name: the mod's, decl: items.js readMaps's }. None for a course.
const kinds = new Map();
const kind = () => kinds.get(state.kind) ?? null;
const thingName = (t, i) => { const k = kind(), is = itemOf(k.decl, t); return is.most > 1 ? `${is.name} ${numberOf(course(), course().things, i)}` : is.name; };
const spots = () => spotsOf(course());
const empty = () => (kind() ? emptyMap(kind().decl) : emptyCourse());
let line = racingLine([]), problems = [];

function change(next, key = '') {
  if (state.sayKind === 'error') say('');
  state.history.set({ ...next, gates: settle(next.gates) }, key);
  refresh();
}
const setThing = (i, to, key) => change({ ...course(), things: course().things.map((t, j) => (j === i ? { ...t, ...to } : t)) }, key && `${key}t${i}`);
const setPoint = (i, n, to, key) => setThing(i, course().things[i].points ? { points: course().things[i].points.map((p, j) => (j === n ? { ...p, ...to } : p)) } : to, key && `${key}${n}-`);
const thing = () => course().things?.[state.thing];
// what of the chosen thing has a height: the thing, or its path's chosen point
const spot = () => (thing()?.points ? thing().points[state.point] : thing());
const setSpot = (to, key) => setPoint(state.thing, state.point, to, key);
const setGate = (i, to, key) => change({ ...course(), gates: course().gates.map((g, j) => (j === i ? { ...g, ...to } : g)) }, key && `${key}${i}`);
function say(text, kind = '') { state.say = text; state.sayKind = kind; $('cb-say').textContent = text; $('cb-say').dataset.kind = kind; }

// Moved over the ground: what was known of the ground under it no longer holds.
const moveGate = (i, p, key = 'move') => setGate(i, { ...p, over: 0 }, key);
// The goggles stand a gate with a known height over the ground by that one: both change together.
const raised = (g, height, size = g.size) => {
  const h = clamp(Math.round(height * 10) / 10, lowest(size), highest(size));
  return { height: h, size, over: g.over > 0 ? Math.max(lowest(size), g.over + h - g.height) : 0 };
};

function refresh() {
  const c = course();
  origin();
  if (state.chosen >= c.gates.length) state.chosen = c.gates.length - 1;
  if (state.thing >= (c.things?.length ?? 0)) state.thing = -1;
  state.point = clamp(state.point, 0, (thing()?.points?.length ?? 1) - 1);
  line = racingLine(c.gates);
  if (state.ground && state.ground.key !== groundKey()) state.ground = null;
  problems = kind() ? checkMap(c, kind().decl, state.ground) : check(c, line, state.ground?.gates);
  // its heights count from the take-off it was looked up for
  if (map.terrain && (map.terrain.from.lat !== c.takeoff?.lat || map.terrain.from.lon !== c.takeoff?.lon)) map.terrain = null;
  keepDraft();
  render();
  map.gridFrom = c.takeoff ?? spots()[0] ?? map.gridFrom;
  map.paint();
  paintSide();
}

// A mod's map in this browser, by its kind; with its take-off, for without one there is nothing placed yet.
const mapDrafts = () => { try { const d = JSON.parse(localStorage.getItem(MAP_DRAFTS)); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; } };
function keepDraft() {
  const c = course(), k = kind();
  if (k) {
    try {
      const all = mapDrafts();
      delete all[state.kind];
      if (c.takeoff) all[state.kind] = formatMap(c, { mod: k.mod, content: k.decl.id, decl: k.decl });
      localStorage.setItem(MAP_DRAFTS, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-20))));
    } catch { /* storage is off: the page works without it */ }
    return;
  }
  try {
    if (c.gates.length) localStorage.setItem(DRAFT, JSON.stringify({ text: formatCourse(c), preset: c.preset, auto: c.gates.map((g) => !!g.auto) }));
    else if (c.takeoff) localStorage.setItem(DRAFT, JSON.stringify({ takeoff: c.takeoff, preset: c.preset, name: cleanName(c.name) }));
    else localStorage.removeItem(DRAFT);
  } catch { /* storage is off: the page works without it */ }
}
function takeDraft() {
  const k = kind();
  if (k) { try { const text = mapDrafts()[state.kind]; return text ? parseMap(text, k.decl, map.centre).doc : null; } catch { return null; } }
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT));
    if (!d) return null;
    // (the take-off as it was kept, to the last digit: a place tapped on the map has more of them than one typed may have)
    const c = d.text ? parseCourse(d.text).course : { ...emptyCourse(), name: cleanName(d.name), takeoff: placeOk(d.takeoff) ? { lat: d.takeoff.lat, lon: d.takeoff.lon } : null };
    if (Object.hasOwn(PRESETS, d.preset)) c.preset = d.preset;
    c.gates.forEach((g, i) => { g.auto = d.auto?.[i] === true; });
    return c;
  } catch { return null; }
}

// -------------------------------------------------------------------- map --

// A country's box reaches over its borders: what turned out to have no pictures of a place (some
// 10 km across) is left out there, until Satellite is chosen again.
const without = new Set();
const cell = (id, p) => { const w = toWorld(p); return `${id.split('-')[0]}/${Math.floor(w.x * 4096)}/${Math.floor(w.y * 4096)}`; };
// who is asked for pictures is named before anything is chosen
const renderSources = () => root.querySelector('.cb-ask-buttons').replaceChildren(...sources().map((s, i) => { const b = el('button', s.name, i ? '' : 'solid'); b.dataset.source = s.id; b.append(el('small', s.host)); return b; }));
renderSources();
loadKey().then((has) => { if (has) { renderSources(); if (state.source) setSource(state.source); } });
const photosHere = (p = map.centre) => photosAt(p).filter(({ id }) => !without.has(cell(id, p)));

const map = new MapView($('cb-canvas'), {
  draw(c, m) {
    drawHere(c, m);
    drawCourse(c, m, { course: course(), chosen: state.whole ? -1 : state.chosen, line, bad: new Set(problems.filter((p) => p.kind !== 'note').map((p) => p.gate)) });
    if (kind()) drawThings(c, m, { things: course().things, decl: kind().decl, chosen: state.whole ? -1 : state.thing, point: state.point, name: thingName, bad: new Set(problems.map((p) => p.thing)) });
  },
  down: take,
  // which country's pictures: by where the map now is
  moved() {
    renderHint();
    $('cb-north').firstElementChild.style.transform = `rotate(${-map.bearing}deg)`;
    if (!state.source) return;
    const s = sourceFor(state.source, map.centre, map.zoom, photosHere());
    if (s.id !== map.source?.id || state.photos !== photosHere().map((p) => p.id).join()) { state.mapSay = ''; map.setSource(s); renderCredit(); }
  },
  nothing(source) { const c = cell(source.id, map.centre); if (without.has(c)) return; without.add(c); setTimeout(() => map.go(map.centre)); },
  // a gap in the pictures is no fault: said only if nothing has come some seconds later
  failed: (n) => { if (n === 6) setTimeout(() => { if (map.lost < 6) return; state.mapSay = navigator.onLine === false ? 'No internet: the map cannot load. The course and the grid still work.' : 'The map server does not answer. The course still works without it.'; renderCredit(); }, 3000); },
  busy: () => { if (state.mapSay && map.lost === 0) { state.mapSay = ''; renderCredit(); } },
});
globalThis.fpvosCourses = { map, state, kinds, get gog() { return gog; }, edit, unit: () => renderGoggles(), modsChanged };   // unit: app.js, when the unit changed; the rest for the tests

const hit = (q, touch) => {
  const near = touch ? 30 : 18;
  let best = -1, d = near;
  course().gates.forEach((g, i) => { const p = map.pixel(g), e = Math.hypot(p.x - q.x, p.y - q.y); if (e < d) { d = e; best = i; } });
  return best;
};

// The thing there, of a mod's map, and which of its points: { i, n, d } or null. A zone is taken by its middle.
const hitThing = (q, touch) => {
  let best = null, d = touch ? 30 : 18;
  course().things?.forEach((t, i) => (t.points ?? [t]).forEach((p, n) => {
    const at = map.pixel(t.radius === undefined ? p : { ...p, height: Math.max(t.bottom, map.groundUnder(p)) }), e = Math.hypot(at.x - q.x, at.y - q.y);
    if (e < d) { d = e; best = { i, n, d }; }
  }));
  return best;
};

// What a finger or the mouse has hold of; null: the map itself.
function take(q, e) {
  const c = course(), touch = e.pointerType === 'touch';
  if (state.whole) {
    const w = state.whole, level = middleHeight(), start = map.placeAt(q, level), at = w.to;
    if (hit(q, touch) < 0 && !hitThing(q, touch) && !nearLine(q, 14)) return null;
    return { move(to) { const d = offset(start, map.placeAt(to, level)); w.to = place(at, d); applyWhole(); }, cancel() {} };
  }
  if (c.gates[state.chosen]) {
    const i = state.chosen, g = c.gates[i], t = liftHandle(map, g);
    if (Math.hypot(t.x - q.x, t.y - q.y) < (touch ? 28 : 16)) {
      const m = map.mppAt(g) / Math.max(0.3, map.camera().up.z);
      return { move(to) { setGate(i, raised(course().gates[i], Math.round((g.height + (q.y - to.y) * m) * 2) / 2), 'height'); }, tap() {} };
    }
  }
  if (c.gates[state.chosen]) {
    const t = turnHandle(map, c.gates[state.chosen]);
    if (Math.hypot(t.x - q.x, t.y - q.y) < (touch ? 28 : 16)) {
      const i = state.chosen;
      return { move(to) { const d = offset(c.gates[i], map.placeAt(to, c.gates[i].height)); setGate(i, { heading: turn360(Math.round(Math.atan2(d.x, d.y) * 180 / Math.PI)), auto: false }, 'turn'); }, tap() {} };
    }
  }
  const near = touch ? 28 : 16, held = (h) => Math.hypot(h.x - q.x, h.y - q.y) < near;
  if (thing()) {
    const i = state.thing, n = state.point, t = thing(), is = itemOf(kind().decl, t), p = spot();
    if (t.radius !== undefined) {
      if (held(edgeHandle(map, t))) return { move(to) { const d = offset(t, map.placeAt(to, t.bottom)); setThing(i, { radius: clamp(Math.round(Math.hypot(d.x, d.y)), is.small, is.large) }, 'radius'); }, tap() {} };
    } else {
      if (held(liftHandle(map, standIn(p)))) {
        const m = map.mppAt(p) / Math.max(0.3, map.camera().up.z);
        return { move(to) { setPoint(i, n, { height: clamp(Math.round((p.height + (q.y - to.y) * m) * 2) / 2, is.low, is.high) }, 'height'); }, tap() {} };
      }
      if (is.turns && !t.points && held(turnHandle(map, standIn(t)))) return { move(to) { const d = offset(t, map.placeAt(to, t.height)); setThing(i, { heading: turn360(Math.round(Math.atan2(d.x, d.y) * 180 / Math.PI)) }, 'turn'); }, tap() {} };
    }
  }
  const at = hitThing(q, touch), i = hit(q, touch);
  if (at && (i < 0 || at.d < Math.hypot(map.pixel(c.gates[i]).x - q.x, map.pixel(c.gates[i]).y - q.y))) {
    const t = c.things[at.i], p = (t.points ?? [t])[at.n], height = p.height ?? Math.max(t.bottom, map.groundUnder(t)), from = map.pixel({ ...p, height }), dx = from.x - q.x, dy = from.y - q.y;
    return {
      move(to) { state.chosen = -1; state.thing = at.i; state.point = at.n; const { lat, lon } = map.placeAt({ x: to.x + dx, y: to.y + dy }, height); setPoint(at.i, at.n, { lat, lon }, 'move'); },
      tap() { chooseThing(at.i, at.n); },
    };
  }
  if (i >= 0) {
    const p = map.pixel(c.gates[i]), dx = p.x - q.x, dy = p.y - q.y;
    return {
      move(to) { state.chosen = i; state.thing = -1; moveGate(i, map.placeAt({ x: to.x + dx, y: to.y + dy }, c.gates[i].height)); },
      tap() { choose(i); },
    };
  }
  if (c.takeoff && state.mode !== 'add') {
    const p = map.pixel(c.takeoff);
    if (Math.hypot(p.x - q.x, p.y - q.y) < (touch ? 28 : 16)) return { move(to) { change({ ...course(), takeoff: map.placeAt(to) }, 'takeoff'); }, tap() {} };
  }
  return { tap: () => tapped(map.placeAt(q)), up() {}, get move() { return null; } };
}
const middleHeight = () => { const g = spots().filter((x) => x.height !== undefined); return g.reduce((s, x) => s + x.height, 0) / Math.max(1, g.length); };
function nearLine(q, near) {
  const g = course().gates;
  return g.length > 0 && line.points.some((p) => { const a = map.pixel({ ...place(g[0], p), height: p.z }); return Math.hypot(a.x - q.x, a.y - q.y) < near; });
}

function tapped(p) {
  if (state.mode === 'takeoff') {
    const first = !course().takeoff;
    change({ ...course(), takeoff: p });
    setMode(first && !spots().length ? 'add' : 'move');
  } else if (state.mode === 'add') { if (kind()) addItem(p); else addGate(p); } else choose(-1);
}
// One of a mod's items where the map was tapped: on a chosen path of that kind, its next point.
function addItem(p) {
  const c = course(), is = kind().decl.items.find((i) => i.id === state.item), t = thing();
  if (!is) return;
  if (!c.takeoff) { say('Set the take-off point first.', 'error'); return; }
  if (is.shape === 'path' && t?.item === is.id) {
    if (t.points.length >= MAX_POINTS) { say(`A path has ${MAX_POINTS} points at most.`, 'error'); return; }
    const n = state.point + 1, points = t.points.slice();
    points.splice(n, 0, { lat: p.lat, lon: p.lon, height: spot().height });
    state.point = n;
    say('');
    setThing(state.thing, { points });
    return;
  }
  if (countOf(c, is.id) >= is.most || c.things.length >= MAX_THINGS) { say(`${is.name}: ${is.most} at most.`, 'error'); return; }
  if (is.shape === 'gate') { addGate(p, is); return; }
  state.chosen = -1; state.thing = c.things.length; state.point = 0;
  say('');
  change({ ...c, things: [...c.things, newThing(is, p, c.things.findLast((x) => x.item === is.id))] });
}
// is: the mod's kind of gate, on its map
function addGate(p, is = null) {
  const c = course();
  state.thing = -1;
  if (c.gates.length >= MAX_GATES) { say(`A course holds ${MAX_GATES} gates at most.`, 'error'); return; }
  const at = state.chosen >= 0 ? state.chosen + 1 : c.gates.length, like = c.gates[at - 1], preset = PRESETS[c.preset];
  const gates = c.gates.slice();
  gates.splice(at, 0, { ...p, height: like?.height ?? preset.height, heading: 0, size: is ? clamp(like?.size ?? preset.size, is.small, is.large) : like?.size ?? preset.size, over: 0, auto: true, ...(is ? { item: is.id, values: valuesOf(is.fields, like?.item === is.id ? like.values : {}) } : {}) });
  state.chosen = at;
  say('');
  change({ ...c, gates });
}
function choose(i) { state.chosen = i; state.thing = -1; shown(); }
function chooseThing(i, n = 0) { state.chosen = -1; state.thing = i; state.point = n; if (state.item && thing()) state.item = thing().item; shown(); }
function shown() { renderGate(); renderThing(); renderItems(); renderList(); renderHint(); map.paint(); paintSide(); }
function setMode(mode) { state.mode = mode; renderItems(); for (const b of root.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', b.dataset.mode === mode); renderHint(); }

function setSource(id) {
  state.source = id;
  state.asked = true;
  state.mapSay = '';
  without.clear();
  if (id) map.ground ??= Object.assign(new Ground3D($('cb-ground3d')), { again: () => map.paint() });
  if (id && !map.ground.works) say('This browser cannot draw the map (it has no WebGL 2): the course stands on a plain grid.', 'error');
  map.setSource(sourceFor(id, map.centre, map.zoom, photosHere()));
  // the grid needs somewhere to be: metres mean little on a whole world
  if (!state.source && map.zoom < 14) map.go(map.centre, 17);
  renderCredit();
  renderHint();
}

// ---------------------------------------------------------- whole course --

function startWhole(from = middle(spots()), isNew = false) {
  if (!from) return;
  state.whole = { base: course(), from, to: from, turn: 0, scale: 1, isNew };
  setMode('move');
  render();
  map.paint();
}
function applyWhole() {
  const w = state.whole;
  state.history.set({ ...transform(w.base, w), gates: transform(w.base, w).gates.map((g) => ({ ...g, over: 0 })) }, 'whole');
  state.history.last.t = Infinity;   // however long it takes, one step to undo
  refresh();
}
function endWhole(back) {
  const w = state.whole;
  if (!w) return;
  if (back) { w.to = w.from; w.turn = 0; w.scale = 1; state.history.set(w.base, 'whole'); }
  state.whole = null;
  state.history.last = { key: '', t: 0 };
  refresh();
}

// ------------------------------------------------------------------ files --

async function open(file) {
  if (!file) return;
  try {
    if (file.size > 4 << 20) throw new Error('This file is too large to be a course.');
    const text = await file.text(), head = mapHead(text), track = head ? null : readTrack(text, file.name);
    if (head) { openMap(text, head); return; }
    if (!track && file.size > 65536) throw new Error('This file is too large to be a course.');
    const read = track ?? parseCourse(text);
    if (!can('course')) throw new Error('This is a race course, and these goggles take none.');
    setKind('course');
    show(read);
    begin();
  } catch (e) { say(e.message, 'error'); }
}
// A mod's map: what is made here becomes that one's.
function openMap(text, { mod, content }) {
  const key = `${mod}/${content}`, k = kinds.get(key);
  if (!k) throw new Error(`This map is for the mod "${mod}", which is not installed.`);
  const { doc, shape, notes } = parseMap(text, k.decl, (state.kind === key && course().takeoff) || map.centre);
  setKind(key);
  endWhole();
  state.chosen = state.thing = -1;
  change(doc);
  setMode('move');
  fit();
  if (shape && spots().length) startWhole(doc.takeoff, true);
  begin();
  say([shape ? 'This map has no place: drag it to your field, then turn it to fit.' : `Opened ${doc.name}.`, ...notes].join(' '));
}
// What can be made for the goggles connected: a race course when they take those, and kinds.
const can = (key) => (key === 'course' ? !!unit()?.has('courses') : kinds.has(key));
// What is made from here on: 'course', or one of kinds. What was being made is kept, and comes back with its kind.
function setKind(key, again = false) {
  if ((key === state.kind && !again) || !can(key)) return;
  endWhole();
  state.kind = key;
  state.chosen = state.thing = -1; state.point = 0; state.ground = null; state.groundSay = '';
  const draft = takeDraft();
  state.history = new History(draft ?? empty());
  state.item = kind()?.decl.items[0].id ?? '';
  try { localStorage.setItem(LAST, key); } catch { /* storage is off */ }
  say('');
  setMode(!course().takeoff ? 'takeoff' : spots().length ? 'move' : 'add');
  refresh();
  if (state.asked) fit();
}
// The Mods page's way here: a mod's map, or with none a course.
function edit(key = 'course') { state.want = key; fitKinds(); }
// What there is to choose from: what the goggles said they take.
let fitted = null;
function fitKinds() {
  if (gog.kinds && gog.kinds !== fitted) {
    fitted = gog.kinds;
    const now = new Map(fitted.map((k) => [k.key, k])), was = JSON.stringify(kind()?.decl), left = kind() && !now.has(state.kind) ? state.kind : '';
    for (const key of [...kinds.keys()]) if (!now.has(key) && key !== left) kinds.delete(key);
    for (const [key, k] of now) kinds.set(key, k);
    // (another version of the mod on: what was being made is read again, by what that one takes)
    if (kind() && !left && was !== JSON.stringify(kind().decl)) setKind(state.kind, true);
    if (left) {
      setKind(can('course') ? 'course' : [...now.keys()][0]);
      kinds.delete(left);
      if (state.kind === left) { state.kind = 'course'; state.history = new History(takeDraft() ?? empty()); refresh(); }   // (nothing to make: cb-none says so)
    }
    if (!state.want && !state.opened) { try { state.want = localStorage.getItem(LAST) ?? ''; } catch { /* storage is off */ } }
    state.opened = true;
  }
  if (state.want && can(state.want)) { const key = state.want; state.want = ''; setKind(key); }
  if (!can(state.kind) && kinds.size) setKind([...kinds.keys()][0]);
  const pick = $('cb-for'), options = [...(can('course') ? [['course', 'Race course']] : []), ...[...kinds].map(([key, k]) => [key, `${k.name} · ${k.decl.name}`])];
  if (pick.dataset.of !== JSON.stringify(options)) {
    pick.dataset.of = JSON.stringify(options);
    pick.replaceChildren(...options.map(([value, text]) => { const o = el('option', text); o.value = value; return o; }));
  }
  pick.value = state.kind;
  const none = !!gog.kinds && !options.length;
  $('cb-none').hidden = !none;
  for (const e of root.querySelectorAll('.cb-bar, .cb-main')) e.hidden = none;
}
// A course read from somewhere, put on the map.
function show({ course: c, shape, notes }) {
    endWhole();
    state.chosen = -1;
    if (shape) {
      // no place of its own: at the take-off, or in the middle of what is looked at
      const at = course().takeoff ?? map.centre;
      const put = transform(c, { from: middle(c.gates), to: at });
      change(put);
      if (map.zoom < 15) map.fit(put.gates);
      startWhole(middle(put.gates), true);
      say(['This is a shape without a place. Go to your field on the map, then drag, turn and size it to fit.', ...notes].join(' '));
    } else {
      change(c);
      setMode('move');
      map.fit([...c.gates, ...(c.takeoff ? [c.takeoff] : [])]);
      const extra = c.markers.length ? [`It has ${c.markers.length} printed marker${c.markers.length > 1 ? 's' : ''}: kept where they are.`] : [];
      say([`Opened ${c.name || 'the course'}: ${c.gates.length} gate${c.gates.length > 1 ? 's' : ''}.`, ...(c.takeoff ? [] : ['It does not say where the take-off is: set it.']), ...extra, ...notes].join(' '));
    }
}

async function askExport() {
  const c = course(), k = kind(), stop = problems.find((p) => p.kind === 'stop');
  if (!spots().length) { say(k ? 'Place something first.' : 'Put a gate on the map first.', 'error'); return; }
  if (stop) { say(`Not exported. ${stop.text}`, 'error'); return; }
  const warns = problems.filter((p) => p.kind === 'warn').length;
  $('cb-save-title').textContent = k ? 'Export the map' : 'Export the course';
  $('cb-save-lead').textContent = k ? `${cleanName(c.name) || 'MAP'}, for ${k.name}.${warns ? ` ${warns} thing${warns > 1 ? 's' : ''} to check.` : ''}` : `${cleanName(c.name) || 'COURSE'}: ${c.gates.length} gate${c.gates.length > 1 ? 's' : ''}, about ${Math.round(line.length)} m a lap.${warns ? ` ${warns} thing${warns > 1 ? 's' : ''} to check ${warns > 1 ? 'are' : 'is'} still listed beside the map.` : ''}`;
  $('cb-save-id').textContent = '';
  $('cb-save-dialog').showModal();
  const id = k ? '' : await identity(c.gates).catch(() => '');
  if (id) $('cb-save-id').textContent = `Course code ${id.slice(0, 8)}. Two pilots with the same code have exactly the same gates, so their times can be compared.`;
}
async function exportFile(how) {
  const c = course(), k = kinds.get(state.kind), shape = how === 'shape', name = k ? mapFileName(c.name, shape ? `${k.mod}-shape` : k.mod) : fileName(c.name, how);
  try {
    const where = await saveText(k ? formatMap(c, { mod: k.mod, content: k.decl.id, decl: k.decl, shape }) : shape ? formatShape(c) : formatCourse(c), name);
    if (where === null) return;   // the Save dialog was cancelled
    $('cb-save-dialog').close();
    say(where || `Exported ${name}.`);
  } catch (e) { $('cb-save-dialog').close(); say(e.message, 'error'); }
}

// --------------------------------------------------------------- goggles --

// The courses and maps on the goggles connected over USB (goggles.js, maps.js), through app.js's window.fpvosGoggles.
// kinds: what their mods take, null before they were read; has: whether they take courses; lists: what is on them, by
// kind: { list, now: the one played }.
const NOTHING = { kinds: null, has: null, lists: {}, said: '', error: '' };
const gog = { session: null, work: '', ...NOTHING };
const unit = () => globalThis.fpvosGoggles;
const here = () => gog.lists[state.kind] ?? { list: [], now: '' };

// The saved one that what is made here was opened from or saved as: { id, session }. It goes with every step of the
// history (refresh), so that Undo over New, Open or Import brings it back too: Save replaces that one without asking.
const origins = new WeakMap();
const begin = (id = '') => origins.set(course(), { id, session: gog.session });
function origin() {
  const { list, at } = state.history;
  let o = null;
  for (let i = at; i >= 0 && !o; i--) o = origins.get(list[i]);
  origins.set(list[at], o ??= { id: '', session: null });
  return o;
}

// One thing asked of the goggles; what: said while it goes on. saving: said beside Save, not over the list.
async function withGoggles(what, fn, saving = false) {
  if (gog.work) return false;
  gog.work = what; gog.said = gog.error = '';
  if (saving) say(what);
  renderGoggles();
  const session = unit().session;
  try { await unit().use(fn); return true; } catch (e) {
    if (gog.session !== session) return false;
    if (saving) say(`Not saved. ${e.message}`, 'error'); else gog.error = e.message;
    unit().log(`maps on the goggles: ${e.message}`, 'warn');
    return false;
  } finally { gog.work = ''; renderGoggles(); }
}
const tookCourses = ({ list, now }) => { gog.lists.course = { list, now }; };
const tookMaps = ({ kinds: all }) => { for (const { key, list, now } of all) gog.lists[key] = { list, now }; };
const readGoggles = () => withGoggles('Reading…', async (s) => {
  const has = await coursesSupported(s), found = [];
  if (has) tookCourses(await readList(s));
  if (await mapsSupported(s)) {
    const all = await readMapList(s);
    tookMaps(all);
    for (const k of all.kinds) { const decl = await readDecl(s, k); if (decl) found.push({ key: k.key, mod: k.mod, which: k.which, name: k.title, decl }); }
  }
  if (gog.session === s) Object.assign(gog, { has, kinds: found });
});
const bestText = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}` : `${s.toFixed(2)} s`);

// A question with its answers as buttons: the one chosen, or -1.
function askGoggles(title, text, answers) {
  const d = $('cb-gog-dialog');
  $('cb-gog-title').textContent = title;
  $('cb-gog-text').textContent = text;
  return new Promise((done) => {
    let chosen = -1;
    $('cb-gog-answers').replaceChildren(...[...answers, 'Cancel'].map((a, i) => {
      const b = document.createElement('button');
      b.textContent = a;
      b.className = i === answers.length ? 'link' : i ? '' : 'solid';
      b.onclick = () => { chosen = i === answers.length ? -1 : i; d.close(); };
      return b;
    }));
    d.addEventListener('close', () => done(chosen), { once: true });
    d.showModal();
  });
}

// On the goggles: over the one it was opened from or saved as last. Asked first where that would lose something: another
// one has its name, it has a new name of its own, or a best lap flown on other gates would go.
async function save() {
  const c = course(), k = kind(), key = state.kind, stop = problems.find((p) => p.kind === 'stop');
  if (!spots().length || gog.work) return;
  if (stop) { say(`Not saved. ${stop.text}`, 'error'); return; }
  const name = cleanName(c.name) || (k ? 'MAP' : 'COURSE'), its = origin(), from = its.session === gog.session ? its.id : '';
  let there = null, same = true;
  if (!await withGoggles('Saving…', async (s) => {
    if (k) tookMaps(await readMapList(s)); else tookCourses(await readList(s));
    const { list } = gog.lists[key] ?? { list: [] };
    there = list.find((x) => x.id === from) ?? list.find((x) => x.name === name) ?? null;
    if (there && !k) same = identityText((await readCourse(s, there.id)).course.gates) === identityText(c.gates);
  }, true)) return;
  let over = there;
  const loses = !!there?.best && !same;
  if (there && (there.id !== from || there.name !== name || loses)) {
    say('');
    const best = !there.best ? '' : same ? ` Its best lap, ${bestText(there.best)}, stays.` : ` Its best lap, ${bestText(there.best)}, is cleared: the gates are not the same.`;
    // the first is the one offered: not the one that clears a best lap
    const answers = loses ? ['Keep both', 'Replace'] : ['Replace', 'Keep both'], answer = await askGoggles(`Replace ${there.name}?`, `${there.name} is saved already.${best}`, answers);
    if (answer < 0) return;
    if (answers[answer] === 'Keep both') over = null;
  }
  await withGoggles('Saving…', async (s) => {
    const after = k ? await sendMap(s, k, formatMap(c, { mod: k.mod, content: k.decl.id, decl: k.decl }), over, (f) => say(`Saving… ${Math.round(f * 100)}%`)) : await sendCourse(s, c, over);
    if (k) tookMaps(after); else tookCourses(after);
    Object.assign(its, { id: after.id, session: s });   // (this one's, whatever is being made by now)
    say(`${name} saved.`);
    unit().log(k ? `a map for ${k.mod} was saved on the goggles` : 'a course was saved on the goggles');
  }, true);
}
const openSaved = (x) => withGoggles(`Opening ${x.name}…`, async (s) => {
  const k = kind();
  if (k) openMap(await readMap(s, k, x.id), { mod: k.mod, content: k.decl.id });
  else { const read = await readCourse(s, x.id); setKind('course'); show(read); }
  begin(x.id);
});
const useMap = (x, k = kind()) => withGoggles('Saving…', async (s) => tookMaps(await chooseMap(s, k, x.id)));
async function deleteSaved(x) {
  const k = kind();
  if (gog.work || await askGoggles(`Delete ${x.name}?`, `${x.best ? `Its best lap, ${bestText(x.best)}, goes too. ` : ''}To keep a copy, open it and export it first.`, ['Delete']) < 0) return;
  await withGoggles('Deleting…', async (s) => {
    if (k) tookMaps(await deleteMap(s, k, x)); else tookCourses(await deleteCourse(s, x));
    for (const step of state.history.list) if (origins.get(step)?.id === x.id) origins.set(step, { id: '', session: null });   // (its number is given again)
    gog.said = `${x.name} deleted.`;
    unit().log(k ? `a map for ${k.mod} was deleted from the goggles` : 'a course was deleted from the goggles');
  });
}

function renderGoggles() {
  const u = unit(), why = u?.why ?? null, session = u?.session ?? null;
  if (gog.session !== session) Object.assign(gog, { session }, NOTHING, { lists: {} });
  const ready = !!session && why === '';
  // read once a connection, and again after the mods changed, when the page is looked at
  if (ready && !gog.kinds && !gog.work && !gog.error && !root.hidden) { readGoggles(); return; }
  if (ready) fitKinds();
  const { list, now } = here(), k = kind(), on = ready && !!gog.kinds;
  $('cb-save').disabled = !on || !!gog.work || !spots().length;
  $('cb-gog-read').hidden = !(ready && gog.error); $('cb-gog-read').disabled = !!gog.work;
  $('cb-gog-note').textContent = gog.work || gog.error || gog.said || why || (on && !list.length ? 'Nothing yet.' : '');
  $('cb-gog-note').dataset.kind = !gog.work && gog.error ? 'error' : '';
  $('cb-gog-list').replaceChildren(...(on ? list : []).map((x) => {
    const li = document.createElement('li'), what = document.createElement('div'), b = document.createElement('b'), small = document.createElement('small');
    b.textContent = x.name;
    small.textContent = (k ? [x.why || `${x.things} item${x.things === 1 ? '' : 's'}`, x.id === now && 'in use'] : [`${x.gates} gate${x.gates > 1 ? 's' : ''}`, x.best && `best ${bestText(x.best)}`, x.id === now && 'in use']).filter(Boolean).join(' · ');
    what.append(b, small);
    const act = (text, fn) => { const e = document.createElement('button'); e.textContent = text; e.setAttribute('aria-label', `${text} ${x.name}`); e.disabled = !!gog.work; e.onclick = fn; return e; };
    li.dataset.id = x.id;
    li.append(what, ...(k && x.id !== now && !x.why ? [act('Use', () => useMap(x))] : []), act('Open', () => openSaved(x)), act('Delete', () => deleteSaved(x)));
    return li;
  }));
}
// (the Mods page put one on or took one off: what can be made is another)
function modsChanged() { gog.kinds = null; gog.error = ''; renderGoggles(); }
$('cb-gog-read').onclick = readGoggles;

// ---------------------------------------------------------------- ground --

const groundKey = () => JSON.stringify([course().takeoff, course().gates.map((g) => [g.lat, g.lon, g.heading]), (course().things ?? []).map((t) => [spotOf(t).lat, spotOf(t).lon])]);
async function lookUpGround() {
  const c = course();
  if (!c.takeoff || !spots().length) { state.groundSay = 'Set the take-off point and a gate first.'; renderGround(); return; }
  const key = groundKey(), from = c.gates[0], things = (c.things ?? []).map(spotOf), n = 1 + c.gates.length;
  const asked = [c.takeoff, ...c.gates, ...things, ...(from ? line.points.map((p) => place(from, p)) : [])];
  state.groundSay = 'Looking up…'; renderGround();
  try {
    const all = await groundAt(asked);
    if (key !== groundKey()) { state.groundSay = 'The course moved meanwhile: look it up again.'; renderGround(); return; }
    const over = all.map((v) => (v == null || all[0] == null ? null : v - all[0]));
    state.ground = { key, gates: over.slice(1, n), things: over.slice(n, n + things.length), line: over.slice(n + things.length) };
    state.groundSay = '';
    await shapeOfGround(c).catch(() => {});   // the ground is flat without it
  } catch (e) { state.groundSay = `No ground heights: ${e.message}`; }
  refresh();
}

// The ground's shape around the course: from the same server, over the take-off.
async function shapeOfGround(c) {
  const w = [c.takeoff, ...spotsOf(c)].map(toWorld), xs = w.map((p) => p.x), ys = w.map((p) => p.y), n = 49;
  if (Math.max(...xs) - Math.min(...xs) > 0.5) return;
  const { k } = map.camera(), size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), room = Math.max(150 / k, size * 0.5);
  const t = { x: Math.min(...xs) - room, y: Math.min(...ys) - room, n, from: c.takeoff };
  t.w = Math.max(...xs) + room - t.x; t.h = Math.max(...ys) + room - t.y;
  const spots = Array.from({ length: n * n }, (_, i) => fromWorld({ x: t.x + t.w * (i % n) / (n - 1), y: t.y + t.h * Math.floor(i / n) / (n - 1) }));
  const [home, ...z] = await groundAt([c.takeoff, ...spots]);
  const now = course().takeoff;
  if (home == null || z.some((v) => v == null) || now?.lat !== c.takeoff.lat || now?.lon !== c.takeoff.lon) return;
  map.terrain = { ...t, z: z.map((v) => v - home) };
  map.paint();
}

// ----------------------------------------------------------------- render --

function el(tag, text, cls) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
const put = (id, v) => { const e = $(id); if (document.activeElement !== e || e.type === 'range') e.value = v; };
const metres = (v) => `${Number(v.toFixed(1))}`;

function render() {
  const c = course();
  renderGoggles();
  const k = kind();
  put('cb-name', c.name);
  $('cb-name').placeholder = k ? 'MAP' : 'COURSE';
  $('cb-for').value = state.kind;
  $('cb-made-for').hidden = !!k;
  $('cb-list-title').textContent = k ? 'On the map' : 'Course';
  $('cb-whole-title').textContent = k ? 'Whole map' : 'Whole course';
  root.querySelector('[data-mode="add"]').hidden = !!k;
  $('cb-preset').value = c.preset;
  const p = PRESETS[c.preset], others = c.gates.filter((g) => g.size !== p.size).length;
  $('cb-preset-note').hidden = !!k || !others || !!state.whole;
  $('cb-preset-note').firstElementChild.textContent = `${p.name} gates are ${p.size} m; ${others} of ${c.gates.length} here ${others > 1 ? 'are' : 'is'} another size.`;
  $('cb-undo').disabled = !state.history.canUndo;
  $('cb-redo').disabled = !state.history.canRedo;
  $('cb-whole').hidden = !state.whole;
  if (state.whole) {
    $('cb-turn').value = state.whole.turn; $('cb-turn-value').textContent = `${state.whole.turn}°`;
    $('cb-scale').value = Math.round(state.whole.scale * 100); $('cb-scale-value').textContent = `${Math.round(state.whole.scale * 100)}%`;
  }
  $('cb-whole-start').hidden = !spots().length || !!state.whole;
  $('cb-export').disabled = !spots().length;
  renderGoggles();
  $('cb-place').classList.toggle('last', !!spots().length);
  $('cb-values').hidden = !k?.decl.fields.length;
  if (k) renderFields('cb-map-fields', state.kind, k.decl.fields, c.values, (id, v) => change({ ...course(), values: { ...course().values, [id]: v } }, `value-${id}`));
  renderThing(); renderItems();
  renderGate(); renderList(); renderGround(); renderHint(); renderCredit();
}
function renderGate() {
  const i = state.chosen, g = course().gates[i];
  $('cb-gate').hidden = !g || !!state.whole;
  if (!g) return;
  const is = kind() && itemOf(kind().decl, g);
  $('cb-gate-title').textContent = is ? `${is.name} ${numberOf(course(), course().gates, i)}` : `Gate ${i + 1}`;
  renderFields('cb-gate-fields', `${state.kind} ${i} ${g.item}`, is?.fields ?? [], g.values, (id, v) => setGate(i, { values: { ...course().gates[i].values, [id]: v } }, `value-${id}`));
  for (const id of ['cb-size', 'cb-size-range']) { $(id).min = is?.small ?? SIZE.min; $(id).max = is?.large ?? SIZE.max; }
  $('cb-earlier').disabled = i === 0; $('cb-later').disabled = i === course().gates.length - 1;
  for (const id of ['cb-height', 'cb-height-range']) { $(id).min = lowest(g.size); $(id).max = Math.min(highest(g.size), id === 'cb-height' ? 999 : Math.max(60, g.height)); put(id, metres(g.height)); }
  const under = state.ground?.gates[i], bottom = g.height - g.size / 2;
  $('cb-height-note').textContent = `Its middle over the take-off. Bottom edge at ${metres(bottom)} m${under == null ? '' : `, about ${Math.round(bottom - under)} m over the ground there`}.`;
  put('cb-heading', Math.round(g.heading) % 360); put('cb-heading-range', Math.round(g.heading) % 360);
  $('cb-along').hidden = g.auto || course().gates.length < 2;
  put('cb-size', metres(g.size)); put('cb-size-range', g.size);
  put('cb-gate-place', `${fixed(g.lat, 6)}, ${fixed(g.lon, 6)}`);
}
// A mod's own settings, of its map or of one thing on it: as rows, made anew only when they are of something else.
function renderFields(box, key, fields, values = {}, set) {
  const e = $(box);
  if (e.dataset.of !== key || e.childElementCount !== fields.length) {
    e.dataset.of = key;
    e.replaceChildren(...fields.map((f) => {
      const row = el('label', null, 'cb-row cb-value'), id = `${box}-${f.id}`;
      row.append(el('span', f.name.toLowerCase().replace(/^./, (x) => x.toUpperCase())));
      let input;
      if (f.kind === 'choice') { input = el('select'); f.choices.forEach((c, i) => { const o = el('option', c.toLowerCase().replace(/^./, (x) => x.toUpperCase())); o.value = i; input.append(o); }); } else {
        input = el('input');
        input.type = { number: 'number', switch: 'checkbox', text: 'text' }[f.kind];
        if (f.kind === 'number') Object.assign(input, { min: f.from, max: f.to, step: f.step, inputMode: 'decimal' });
        if (f.kind === 'text') input.maxLength = f.most;
      }
      input.id = id;
      row.append(input);
      return row;
    }));
  }
  for (const f of fields) {
    const input = $(`${box}-${f.id}`), v = values[f.id] ?? f.def;
    const take = () => { const x = f.kind === 'switch' ? input.checked : f.kind === 'text' ? input.value : Number(input.value); if (f.kind === 'number' && (input.value === '' || !Number.isFinite(x) || x < f.from || x > f.to)) return; set(f.id, x); };
    if (f.kind === 'switch') { input.checked = v; input.onchange = take; } else {
      if (document.activeElement !== input) input.value = v;
      input[f.kind === 'choice' ? 'onchange' : 'oninput'] = take;
      if (f.kind === 'number') input.onblur = () => render();
    }
  }
}
// What a mod's map can have, beside the map's own tools: pressed, a tap puts one down.
function renderItems() {
  const k = kind(), box = $('cb-items'), c = course();
  box.hidden = !k || !state.asked || !!state.whole;
  if (!k) { box.replaceChildren(); box.dataset.of = ''; return; }
  const key = state.kind;
  if (box.dataset.of !== key) {
    box.dataset.of = key;
    box.replaceChildren(...k.decl.items.map((i) => {
      const b = el('button'), dot = el('i', null, `cb-dot ${i.shape}`);
      b.dataset.item = i.id; b.type = 'button';
      dot.style.color = itemColour(k.decl, i.id);
      b.append(dot, el('span', i.name), el('small'));
      return b;
    }));
  }
  for (const b of box.children) {
    const i = k.decl.items.find((x) => x.id === b.dataset.item), n = countOf(c, i.id);
    b.setAttribute('aria-pressed', state.mode === 'add' && state.item === i.id);
    b.lastChild.textContent = n < i.least ? `${n}/${i.least}` : n || '';
    b.lastChild.dataset.need = n < i.least;
    b.disabled = !c.takeoff;
  }
}
function renderThing() {
  const t = thing(), p = spot(), box = $('cb-thing');
  box.hidden = !t || !!state.whole;
  if (!t) return;
  const is = itemOf(kind().decl, t), row = (id, on, v, lo, hi) => { $(`cb-t-${id}-row`).hidden = !on; if (!on) return; for (const e of [`cb-t-${id}`, `cb-t-${id}-range`]) { $(e).min = lo; $(e).max = hi; put(e, metres(v)); } };
  $('cb-thing-title').textContent = thingName(t, state.thing);
  $('cb-point-delete').hidden = !(t.points?.length > 1);
  $('cb-point-delete').textContent = `Delete point ${state.point + 1}`;
  const zone = t.radius !== undefined;
  row('height', !zone, p.height, is.low, is.high);
  row('heading', is.turns && !zone && !t.points, Math.round(t.heading ?? 0) % 360, 0, 359);
  row('radius', zone, t.radius, is.small, is.large);
  row('bottom', zone, t.bottom, 0, t.top - 1);
  row('top', zone, t.top, t.bottom + 1, Math.max(is.high, t.top));
  const i = state.thing;
  renderFields('cb-thing-fields', `${state.kind} ${i} ${t.item}`, is.fields, t.values, (id, v) => setThing(i, { values: { ...course().things[i].values, [id]: v } }, `value-${id}`));
}
// The list beside a mod's map.
function renderMapList() {
  const c = course(), k = kind();
  const row = (x, name, facts, data, on) => {
    const li = el('li'), b = el('button'), dot = el('i', null, `cb-dot ${itemOf(k.decl, x).shape}`);
    Object.assign(b.dataset, data);
    dot.style.color = itemColour(k.decl, x.item);
    b.setAttribute('aria-current', on);
    b.append(dot, el('b', name), el('span', facts));
    li.append(b);
    return li;
  };
  $('cb-facts').replaceChildren();
  $('cb-list').classList.add('map');
  $('cb-list').replaceChildren(
    ...c.gates.map((g, i) => row(g, `${itemOf(k.decl, g).name} ${numberOf(c, c.gates, i)}`, `${metres(g.height)} m`, { gate: i }, i === state.chosen)),
    ...c.things.map((t, i) => row(t, thingName(t, i), t.points ? `${t.points.length} point${t.points.length > 1 ? 's' : ''}` : t.radius !== undefined ? `${metres(t.radius)} m radius` : `${metres(t.height)} m`, { thing: i }, i === state.thing)));
  $('cb-list').hidden = !spots().length;
  $('cb-checks').replaceChildren(...problems.map((p) => {
    const li = el('li'); li.dataset.kind = p.kind;
    if (p.gate >= 0 || p.thing >= 0) { const b = el('button', p.text, 'link'); if (p.gate >= 0) b.dataset.gate = p.gate; else b.dataset.thing = p.thing; li.append(b); } else li.append(p.text);
    return li;
  }), ...(spots().length ? problems.length ? [] : [Object.assign(el('li', 'Nothing to fix. Obstacles are yours to check.'), { className: 'ok' })] : [el('li', c.takeoff ? 'Nothing placed yet. Choose what to place, then tap the map.' : 'Set the take-off point first.')]));
}
function renderList() {
  if (kind()) { renderMapList(); return; }
  $('cb-list').classList.remove('map');
  const c = course(), far = farthest(c), turns = line.legs.map((l) => l.radius), best = bestLap(c);
  const top = Math.max(...c.gates.map((g) => g.height + g.size / 2));
  const facts = c.gates.length ? [['Gates', `${c.gates.length} of ${MAX_GATES}`], ['Lap', c.gates.length > 1 ? `about ${Math.round(line.length)} m` : '-'],
    ['Tightest turn', c.gates.length > 2 ? (Math.min(...turns) > 500 ? 'none' : `about ${Math.max(1, Math.round(Math.min(...turns)))} m`) : '-'], ['Highest edge', `${metres(top)} m`],
    ['Farthest from take-off', far == null ? '-' : `${Math.round(far)} m`], ...(best ? [['Best lap', `${best.toFixed(2)} s`]] : [])] : [];
  $('cb-facts').replaceChildren(...facts.map(([k, v]) => { const d = el('div'); d.append(el('dt', k), el('dd', v)); return d; }));
  $('cb-list').replaceChildren(...c.gates.map((g, i) => {
    const li = el('li'), b = el('button');
    b.dataset.gate = i;
    b.setAttribute('aria-current', i === state.chosen);
    b.setAttribute('aria-label', `Gate ${i + 1}: ${metres(g.height)} metres high, heading ${Math.round(g.heading) % 360} degrees, ${metres(g.size)} metres across`);
    b.append(el('b', i + 1), el('span', `${metres(g.height)} m`), el('span', `${Math.round(g.heading) % 360}°`), el('span', `${metres(g.size)} m`));
    li.append(b);
    return li;
  }));
  $('cb-list').hidden = !c.gates.length;
  $('cb-checks').replaceChildren(...problems.map((p) => {
    const li = el('li'); li.dataset.kind = p.kind;
    if (p.gate >= 0) { const b = el('button', p.text, 'link'); b.dataset.gate = p.gate; li.append(b); } else li.append(p.text);
    return li;
  }), ...(c.gates.length > 1 && !problems.length ? [Object.assign(el('li', 'Within limits. Obstacles are yours to check.'), { className: 'ok' })] : []),
  ...(c.gates.length ? [] : [el('li', 'No gates yet. Set the take-off point, then tap the map where each gate goes, in the order you fly them.')]));
}
function renderHint() {
  const c = course(), k = kind(), is = k && state.mode === 'add' ? k.decl.items.find((i) => i.id === state.item) : null, t = thing();
  $('cb-hint').textContent = state.whole ? `Drag the ${k ? 'map' : 'course'} to its place`
    : is && c.takeoff ? (is.shape === 'path' && t?.item === is.id ? `Tap to go on with ${thingName(t, state.thing)}. Press ${is.name} again for a new one` : countOf(c, is.id) >= is.most ? `${is.name}: all ${is.most} placed` : `Tap where ${/^[AEIOU]/i.test(is.name) ? 'an' : 'a'} ${is.name.toLowerCase()} goes`)
    : k && t && state.mode === 'move' ? 'Drag it to move it, its circles to change it'
    : state.source && map.zoom < 13 && !spots().length ? 'Zoom in to your field, or type its place in Go to a place'
    : state.mode === 'takeoff' ? `Tap where you take off. ${matchMedia('(pointer: coarse)').matches ? 'Two fingers move' : 'Shift and drag moves'} the map`
      : state.mode === 'add' ? (c.gates.length >= MAX_GATES ? 'The course is full: 32 gates' : `Tap where gate ${(state.chosen >= 0 ? state.chosen + 1 : c.gates.length) + 1} goes`)
        : map.zoom < NEAR ? 'Drag to move the map. Zoom in to see it from the side'
        : !c.gates[state.chosen] ? (matchMedia('(pointer: coarse)').matches ? 'Drag to look around, two fingers to move' : 'Drag to look around, with Shift to move')
        : 'Drag the gate to move it, its circles to raise and turn it';
  $('cb-hint').hidden = !state.asked;
}
function renderCredit() {
  $('cb-ask').hidden = state.asked;
  const box = $('cb-credit'), kids = [];
  if (state.asked) {
    const pick = el('select'), here = photosHere();
    state.photos = here.map((p) => p.id).join();
    pick.setAttribute('aria-label', 'Map');
    for (const [id, name] of [['photo', 'Satellite'], ...(here.length > 1 ? here.map((p) => [p.id, `Satellite: ${p.name}`]) : []), ['map', 'Map'], ['', 'Plain grid']]) { const o = el('option', name); o.value = id; pick.append(o); }
    pick.value = state.source;
    if (pick.selectedIndex < 0) pick.value = 'photo';
    pick.onchange = () => setSource(pick.value);
    kids.push(pick);
    if (state.source && state.source !== 'map' && !here.length && map.zoom >= 13) kids.push(el('span', 'No free satellite pictures of this place yet: this is the map.', 'cb-map-bad'));
    if (state.mapSay) kids.push(el('span', state.mapSay, 'cb-map-bad'));
    else for (const [text, href] of map.source?.credit ?? []) { const a = el('a', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; kids.push(a); }
  }
  box.replaceChildren(...kids);
}
function renderGround() {
  const n = $('cb-ground-note');
  $('cb-heights').hidden = !spots().length;
  $('cb-profile').hidden = $('cb-heights-lead').hidden = !course().gates.length;
  $('cb-heights-title').textContent = course().gates.length ? 'Heights' : 'Ground';
  $('cb-heights-lead').textContent = `${kind() ? 'The gates' : 'Along the lap'}, over the take-off point. Drag a gate up or down.`;
  $('cb-ground').hidden = !!state.ground;
  n.textContent = state.groundSay || (state.ground ? GROUND.about : kind() ? GROUND.askMap : GROUND.ask);
  if (state.ground) for (const [text, href] of GROUND.credit) { const a = el('a', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; n.append(' ', a); }
}

let side = null;
function paintSide() {
  const cv = $('cb-profile'), r = cv.getBoundingClientRect();
  if (!r.width || !course().gates.length) { side = null; return; }
  const d = Math.min(3, devicePixelRatio || 1);
  if (cv.width !== Math.round(r.width * d) || cv.height !== Math.round(r.height * d)) { cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(d, 0, 0, d, 0, 0);
  side = drawSide(ctx, { course: course(), line, ground: state.ground, chosen: state.chosen, width: r.width, height: r.height });
}
{
  const cv = $('cb-profile');
  let held = null;
  const at = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  cv.addEventListener('pointerdown', (e) => {
    if (!side || state.whole) return;
    const q = at(e);
    let best = -1, d = 22;
    course().gates.forEach((g, i) => { const m = Math.abs(side.at(i) - q.x); if (m < d || (m === d && i === state.chosen)) { d = m; best = i; } });
    if (best < 0) return;
    cv.setPointerCapture(e.pointerId);
    held = { i: best, by: course().gates[best].height - side.z(q.y), scale: side };
    choose(best);
  });
  cv.addEventListener('pointermove', (e) => { if (held) { const g = course().gates[held.i]; setGate(held.i, raised(g, Math.round((held.scale.z(at(e).y) + held.by) * 2) / 2), 'height'); } });
  for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, () => { held = null; });
  new ResizeObserver(paintSide).observe(cv);
}

// ----------------------------------------------------------------- wiring --

const chosen = () => course().gates[state.chosen];
const undo = (by) => { state.whole = null; state.history.step(by); refresh(); };
const numberIn = (id, take) => {
  for (const one of [id, `${id}-range`]) {
    $(one).oninput = () => { const v = Number($(one).value); if ($(one).value !== '' && Number.isFinite(v) && chosen()) take(v, one === id); };
    $(one).onchange = $(one).onblur = () => renderGate();
  }
};
// typed: "1" on the way to "12" is not yet a height; it is put right when the field is left
numberIn('cb-height', (v, typed) => { const g = chosen(); if (typed && (v < lowest(g.size) || v > highest(g.size))) return; setGate(state.chosen, raised(g, v), 'height'); });
numberIn('cb-size', (v, typed) => { const g = chosen(), is = g && kind() && itemOf(kind().decl, g), lo = is?.small ?? SIZE.min, hi = is?.large ?? SIZE.max; if (typed && (v < lo || v > hi)) return; setGate(state.chosen, raised(g, g.height, clamp(v, lo, hi)), 'size'); });
numberIn('cb-heading', (v) => setGate(state.chosen, { heading: turn360(Math.round(v)), auto: false }, 'heading'));
$('cb-gate-place').onchange = () => { const p = parsePlace($('cb-gate-place').value); if (p && chosen()) { moveGate(state.chosen, p, ''); map.go(p); } else say('That is not a latitude and longitude.', 'error'); renderGate(); };
$('cb-along').onclick = () => setGate(state.chosen, { auto: true });
$('cb-round').onclick = () => setGate(state.chosen, { heading: turn360(chosen().heading + 180), auto: false });
$('cb-same-size').onclick = () => { const s = chosen().size; change({ ...course(), gates: course().gates.map((g) => ({ ...g, ...raised(g, g.height, s) })) }); };
$('cb-same-height').onclick = () => { const h = chosen().height; change({ ...course(), gates: course().gates.map((g) => ({ ...g, ...raised(g, h) })) }); };
const swap = (by) => { const i = state.chosen, j = i + by, gates = course().gates.slice(); if (!gates[j]) return; [gates[i], gates[j]] = [gates[j], gates[i]]; state.chosen = j; change({ ...course(), gates }); };
$('cb-earlier').onclick = () => swap(-1);
$('cb-later').onclick = () => swap(1);
const remove = () => { if (!chosen()) return; const gates = course().gates.slice(); gates.splice(state.chosen, 1); state.chosen = Math.min(state.chosen, gates.length - 1); change({ ...course(), gates }); };
$('cb-delete').onclick = remove;
const removeThing = () => { if (thing()) { const things = course().things.toSpliced(state.thing, 1); state.thing = -1; change({ ...course(), things }); } };
const removePoint = () => { const t = thing(); if (!(t?.points?.length > 1)) { removeThing(); return; } const points = t.points.toSpliced(state.point, 1); state.point = Math.max(0, state.point - 1); setThing(state.thing, { points }); };
$('cb-thing-delete').onclick = removeThing;
$('cb-point-delete').onclick = removePoint;
// (typed: only what is within its limits is taken; put right when the field is left)
const thingNumber = (id, take) => {
  for (const one of [`cb-t-${id}`, `cb-t-${id}-range`]) {
    const e = $(one);
    e.oninput = () => { const v = Number(e.value); if (e.value !== '' && Number.isFinite(v) && v >= Number(e.min) && v <= Number(e.max) && thing()) take(v); };
    e.onchange = e.onblur = () => renderThing();
  }
};
thingNumber('height', (v) => setSpot({ height: v }, 'height'));
thingNumber('heading', (v) => setThing(state.thing, { heading: turn360(Math.round(v)) }, 'turn'));
for (const id of ['radius', 'bottom', 'top']) thingNumber(id, (v) => setThing(state.thing, { [id]: v }, id));
$('cb-items').onclick = (e) => {
  const b = e.target.closest('[data-item]'), is = b && kind()?.decl.items.find((i) => i.id === b.dataset.item);
  if (!is) return;
  // (pressed again with a path of it chosen: the next tap begins another)
  if (is.shape !== 'path' || state.mode === 'add' && state.item === is.id || thing()?.item !== is.id) state.thing = -1;
  state.item = is.id;
  setMode('add');
  shown();
};
$('cb-for').onchange = () => { state.want = ''; setKind($('cb-for').value); };
for (const id of ['cb-list', 'cb-checks']) $(id).onclick = (e) => {
  const o = e.target.closest('[data-thing]');
  if (o && !state.whole) {
    const i = Number(o.dataset.thing), at = spotOf(course().things[i]), p = map.pixel({ ...at, height: at.height ?? 0 });
    chooseThing(i);
    if (p.x < 30 || p.y < 30 || p.x > map.width - 30 || p.y > map.height - 30) map.go(at);
    $('cb-list').querySelector(`[data-thing="${i}"]`)?.focus({ preventScroll: true });
    return;
  }
  const b = e.target.closest('[data-gate]');
  if (!b || state.whole) return;
  const i = Number(b.dataset.gate);
  choose(i);
  const p = map.pixel(course().gates[i]);
  if (p.x < 30 || p.y < 30 || p.x > map.width - 30 || p.y > map.height - 30) map.go(course().gates[i]);
  $('cb-list').querySelector(`[data-gate="${i}"]`)?.focus({ preventScroll: true });
};

$('cb-name').oninput = () => change({ ...course(), name: $('cb-name').value }, 'name');
$('cb-name').onblur = () => { const n = cleanName(course().name); if (n !== course().name) change({ ...course(), name: n }, 'name'); $('cb-name').value = n; };
$('cb-preset').onchange = () => change({ ...course(), preset: $('cb-preset').value });
$('cb-preset-all').onclick = () => { const p = PRESETS[course().preset]; change({ ...course(), gates: course().gates.map((g) => ({ ...g, ...raised(g, Math.max(g.height, p.height), p.size) })) }); };
$('cb-new').onclick = () => { if (spots().length || course().takeoff) { endWhole(); state.chosen = state.thing = -1; state.history.set(empty()); refresh(); begin(); setMode('takeoff'); say(`A new ${kind() ? 'map' : 'course'}. Undo brings the last one back.`); } };
$('cb-open').onclick = () => $('cb-file').click();
$('cb-file').onchange = () => { const f = $('cb-file').files[0]; $('cb-file').value = ''; open(f); };
$('cb-save').onclick = save;
$('cb-export').onclick = askExport;
$('cb-save-course').onclick = () => exportFile('course');
$('cb-save-shape').onclick = () => exportFile('shape');
$('cb-save-close').onclick = () => $('cb-save-dialog').close();
root.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
// (a file dropped here is a course, and this view's alone: left to go on up, the page would take it as a file to install)
root.addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); e.stopPropagation(); open(e.dataTransfer.files[0]); } });

root.querySelector('.cb-modes').onclick = (e) => { const b = e.target.closest('[data-mode]'); if (b) { if (state.whole) endWhole(); setMode(b.dataset.mode); } };
$('cb-ask').onclick = (e) => { const b = e.target.closest('[data-source]'); if (b) setSource(b.dataset.source); };
$('cb-in').onclick = () => map.zoomBy(1); $('cb-out').onclick = () => map.zoomBy(-1);
const fit = () => { const c = course(), p = [...spots(), ...(c.takeoff ? [c.takeoff] : [])]; if (p.length) map.fit(p, Math.min(90, map.width / 5)); };
$('cb-fit').onclick = fit;
$('cb-north').onclick = () => map.turnNorth();
$('cb-undo').onclick = () => undo(-1); $('cb-redo').onclick = () => undo(1);

$('cb-whole-start').onclick = () => startWhole();
$('cb-whole-done').onclick = () => { const w = state.whole; endWhole(); if (w?.isNew && !course().takeoff) setMode('takeoff'); };
$('cb-whole-cancel').onclick = () => endWhole(true);
$('cb-turn').oninput = () => { state.whole.turn = Number($('cb-turn').value); applyWhole(); };
$('cb-scale').oninput = () => { state.whole.scale = Number($('cb-scale').value) / 100; applyWhole(); };

$('cb-ground').onclick = lookUpGround;
const goTo = () => { const p = parsePlace($('cb-goto').value); if (p) { map.go(p, Math.max(17, map.zoom)); say(''); $('cb-canvas').scrollIntoView({ block: 'center' }); } else say('That is not a latitude and longitude, such as 12.3456, -65.4321.', 'error'); };
$('cb-goto-go').onclick = goTo;
$('cb-goto').onkeydown = (e) => { if (e.key === 'Enter') goTo(); };
// To where this device is, as near as shows a field, or all of the circle it may be in.
// The place is only drawn: not kept, not in the course, sent nowhere (the map server sees the area).
const FIELD = 300, BLOCKED = 1;
function arrived({ coords: { latitude: lat, longitude: lon, accuracy } }) {
  map.here = { lat, lon, accuracy };
  map.go(map.here, map.zoomFor(lat, Math.max(FIELD, accuracy * 2.4)));
  const none = state.source === 'photo' && !photosHere(map.here).length;
  say(`Your location, to within about ${accuracy < 1000 ? `${Math.max(1, Math.round(accuracy))} m` : `${Math.round(accuracy / 1000)} km`}.${accuracy > FIELD ? ' Move the map to your field from there.' : ''}${none ? ' There are no free satellite pictures of this country here yet: this is the street map.' : ''}`);
}
function goHere() {
  const button = $('cb-locate');
  if (button.disabled) return;
  if (!navigator.geolocation) { say('This browser has no location service.', 'error'); return; }
  const over = () => { button.disabled = false; };
  button.disabled = true;
  say('Asking this device where it is…');
  $('cb-canvas').scrollIntoView({ block: 'nearest' });
  navigator.geolocation.getCurrentPosition((p) => { over(); arrived(p); }, (e) => {
    over();
    say(e.code === BLOCKED ? 'This page may not see your location. Allow it in the browser or the system settings, or type a latitude and longitude.' : 'This device could not find its location. Move the map there, or type a latitude and longitude.', 'error');
  }, { enableHighAccuracy: true, timeout: 15000 });
}
$('cb-here').onclick = goHere; $('cb-locate').onclick = goHere;

root.addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea') || $('cb-save-dialog').open) return;
  const cmd = e.ctrlKey || e.metaKey;
  if (cmd && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(e.shiftKey ? 1 : -1); return; }
  if (cmd && e.key.toLowerCase() === 'y') { e.preventDefault(); undo(1); return; }
  if (cmd || e.target !== $('cb-canvas')) return;
  const g = chosen(), by = e.shiftKey ? 5 : e.altKey ? 0.1 : 1, n = course().gates.length, t = thing(), is = t && itemOf(kind().decl, t);
  const all = n + (course().things?.length ?? 0), at = t ? n + state.thing : state.chosen, go = (i) => (i < n ? choose(i) : chooseThing(i - n));
  const rise = (d) => (g ? setGate(state.chosen, raised(g, g.height + d), 'height') : t && t.radius === undefined && setSpot({ height: clamp(Math.round((spot().height + d) * 10) / 10, is.low, is.high) }, 'height'));
  const turn = (d) => (g ? setGate(state.chosen, { heading: turn360(g.heading + d), auto: false }, 'turn') : is?.turns && !t.points && t.radius === undefined && setThing(state.thing, { heading: turn360(t.heading + d) }, 'turn'));
  let arrow = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
  // up is away from you: to the nearest of north, east, south and west
  if (arrow) for (let i = Math.round(map.bearing / 90) % 4; (g || t) && i > 0; i--) arrow = [arrow[1], -arrow[0]];
  const act = {
    ',': () => map.turnTo(map.bearing - 10, map.pitch), '.': () => map.turnTo(map.bearing + 10, map.pitch),
    PageUp: () => rise(by), PageDown: () => rise(-by),
    '[': () => turn(-5), ']': () => turn(5),
    Delete: () => (t ? removePoint() : remove()), Backspace: () => (t ? removePoint() : remove()), n: () => all && go((at + 1) % all), p: () => all && go((at + all - 1 + (at < 0 ? 1 : 0)) % all),
    '+': () => map.zoomBy(0.5), '=': () => map.zoomBy(0.5), '-': () => map.zoomBy(-0.5), f: fit, l: goHere, v: () => setMode('move'), a: () => setMode('add'), t: () => setMode('takeoff'),
    Escape: () => (state.whole ? endWhole() : choose(-1)),
    // the middle of the map is where a gate goes from the keyboard
    Enter: () => !state.whole && tapped(map.centre),
  }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (arrow) {
    e.preventDefault();
    if (g && !state.whole) moveGate(state.chosen, place(g, { x: arrow[0] * by, y: arrow[1] * by }));
    else if (t && !state.whole) setSpot(place(spot(), { x: arrow[0] * by, y: arrow[1] * by }), 'move');
    else map.go(map.placeAt({ x: map.width / 2 + arrow[0] * 60, y: map.height / 2 - arrow[1] * 60 }));
  } else if (act && !state.whole || act && e.key === 'Escape') { e.preventDefault(); act(); }
});

const draft = takeDraft();
if (draft) { state.history = new History(draft); setMode(draft.gates.length ? 'move' : draft.takeoff ? 'add' : 'takeoff'); if (draft.gates.length || draft.takeoff) say('Your course from last time, kept in this browser.'); } else setMode('takeoff');
refresh();
// the view is hidden until opened: only then has the map a size
new MutationObserver(() => { if (!root.hidden) { map.resize(); if (!state.shown) { state.shown = true; fit(); } paintSide(); renderGoggles(); } }).observe(root, { attributes: true, attributeFilter: ['hidden'] });
if (!root.hidden) { state.shown = true; map.resize(); fit(); paintSide(); }
