// Diagnostics (#diagnostics): the logs a bug report needs, as one .zip saved
// on this computer (docs/LOGS.md). Four sources, each said where it stands:
//
//   1. a receiver's flight logs, on its card: read over its USB network
//      (kestrel-gnd's /api/logs), or from the card's folder on this computer;
//      the newest three sessions unless others are chosen
//   2. the connected unit's own logs, in its memory: over the updater's
//      serial port, or over fpvOS's SSH in the desktop app (app.js reportParts)
//   3. screenshots of the receiver's screen, the video with the HUD and the
//      menus over it, taken here (kestrel-gnd's /api/screenshot): each one
//      shown, saved on its own or put in the report, as the tester chooses
//   4. this page's log
//
// Nothing is sent anywhere. The view only reads: it deletes nothing, on the
// card or the unit. The Gallery (export/export-view.js) is not part of it;
// its reader of a card's file and its list of recordings are used as they are.

import { DEFAULT_HOST, LIST_TIMEOUT_MS, HttpFile, listHttp } from '../export/receiver-http.js';
import { readRecording } from '../export/mp4-demux.js';
import { readHeader } from '../export/meta.js';
import { buildBundle, sessionsOf, sessionLabel, recordingsOf, headerForReport, isLogName, isFramesName, DEFAULT_SESSIONS, MAX_BYTES } from './bundle.js';
import { listLogsHttp, cardLogsHttp, cardLogsFiles, sessionsInFiles, noLogsWhy, screenshotHttp } from './sources.js';

// where the Gallery reads the receiver's card (?dvrHost: its tests' receiver)
const HOST = new URLSearchParams(location.search).get('dvrHost') || DEFAULT_HOST;
const ABSENT_TIMEOUT_MS = 6000;   // the list, with no receiver known to be plugged in
const HEADERS = 4;                // recordings whose header the manifest carries, the newest
const HEADERS_MS = 15000;         // and how long reading them may take
const SHOTS = 5;                  // screenshots held here at most

const root = document.getElementById('diagnostics');
const $ = (id) => document.getElementById(id);

const state = {
  source: 'receiver',     // 'receiver' | 'folder'
  looking: false,
  looked: false,          // the receiver was asked since this view opened
  listed: null,           // listLogsHttp's answer: null none, {old}, or {card, debug, logs}
  sessions: [],           // the source's sessions, the newest first
  recordings: [],         // the source's recordings: [{name, size, mtime, duration}]
  chosen: new Set(),      // the sessions' log names to save
  folder: '',             // the folder's name
  saving: false,
  progress: null,         // {text, done, total}
  result: '',
  missing: [],            // what the last report lacks: [{what, why}]
  last: null,             // the last report saved: {name, bytes, manifest}
  shots: [],              // screenshots taken: [{id, bytes, at (Date), url, chosen}], the newest last
  taking: false,
  shotSay: '',
};
let abort = null;
let lookId = 0;
let unitKey = '';

const size = (n) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MiB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`);
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const unit = () => window.fpvosReport?.unit?.() ?? { name: '', fpvos: false, ground: false, connected: false, ssh: false };

root.innerHTML = `
  <a class="view-back" href="#">← fpvOS Companion</a>
  <section class="panel" id="diag-start">
    <h1>Diagnostics</h1>
    <p class="lead">Collect the logs a bug report needs into one <code>.zip</code>, saved on this computer. Nothing is sent anywhere: attach the file to your report yourself.</p>
  </section>
  <section class="panel" id="diag-card">
    <div class="panel-head">
      <div><h2><span class="n">1</span>Flight logs</h2><p id="diag-from"></p></div>
      <button id="diag-look">Look again</button>
      <button id="diag-folder">Open a folder…</button>
      <input id="diag-folder-input" type="file" webkitdirectory multiple hidden>
    </div>
    <p id="diag-card-say" class="diag-say" role="status"></p>
    <div id="diag-sessions" class="diag-sessions"></div>
    <p class="diag-tools" id="diag-tools" hidden><button id="diag-all" class="link">Select all</button><button id="diag-none" class="link">Select none</button></p>
  </section>
  <section class="panel" id="diag-unit">
    <div class="panel-head"><div><h2><span class="n">2</span>The unit's own logs</h2><p>Its app's log, fpvos-diag's report and the kernel's log: kept in the unit's memory, gone when it is switched off.</p></div></div>
    <p id="diag-unit-say" class="diag-say" role="status"></p>
  </section>
  <section class="panel" id="diag-shot">
    <div class="panel-head">
      <div><h2><span class="n">3</span>Screenshots</h2><p>The receiver's screen as it is now: the video with the HUD and the menus over it. Bring up what shows the problem, then take it.</p></div>
      <button id="shot-take">Take a screenshot</button>
    </div>
    <p id="shot-say" class="diag-say" role="status"></p>
    <div id="shots" class="diag-shots"></div>
  </section>
  <section class="panel" id="diag-page">
    <div class="panel-head"><div><h2><span class="n">4</span>This page's log</h2><p>What this page did and what the unit answered, since it was opened. Always included.</p></div></div>
  </section>
  <section class="panel" id="diag-save-panel">
    <div class="flash-row">
      <button id="diag-save" class="solid">Save logs (.zip)</button>
      <span id="diag-result" class="diag-result" role="status"></span>
    </div>
    <div class="track" id="diag-track" hidden><div class="bar" id="diag-bar"></div></div>
    <ul id="diag-missing" class="diag-missing" hidden></ul>
    <p class="note diag-about">Serial numbers and network hardware addresses are replaced by a short hash. Screenshots go in as taken: they show whatever the screen showed. Recordings are never included, and of a goggle's settings only the ones this page reads. The logs are otherwise as the unit wrote them: read them before posting them somewhere public.</p>
  </section>`;

// ------------------------------------------------------------- the sources --

function take(sessions) {
  state.sessions = sessions;
  state.chosen = new Set(sessions.slice(0, DEFAULT_SESSIONS).map((s) => s.name));
}

// The receiver's card, asked over its USB network.
async function look() {
  if (state.saving) return;
  const id = ++lookId;
  const u = unit();
  state.source = 'receiver';
  state.folder = '';
  state.looking = true;
  take([]);
  state.recordings = [];
  render();
  const timeoutMs = u.fpvos && u.ground ? LIST_TIMEOUT_MS : ABSENT_TIMEOUT_MS;
  const listed = await listLogsHttp(HOST, { timeoutMs });
  if (id !== lookId) return;
  state.listed = listed;
  state.looked = true;
  take(listed?.logs ? sessionsOf(listed.logs) : []);
  state.looking = false;
  render();
  // the recordings made in each session, for its line and the manifest
  if (state.sessions.length) {
    const net = await listHttp(HOST, { timeoutMs });
    if (id !== lookId || !net) return;
    state.recordings = net.recordings.filter((r) => !r.recording);
    render();
  }
}

// A folder's files (the card in this computer, or a copy of it).
async function openFiles(files, name = 'Files') {
  if (state.saving) return;
  lookId += 1;
  state.source = 'folder';
  state.folder = name;
  state.looking = false;
  state.listed = null;
  take(await sessionsInFiles(files));
  state.recordings = [...files].filter((f) => /\.mp4$/i.test(f.name))
    .map((f) => ({ name: f.name, size: f.size, mtime: Math.floor((f.lastModified || 0) / 1000), duration: 0 }));
  render();
}
const wanted = (name) => isLogName(name) || isFramesName(name) || /\.mp4$/i.test(name);
async function openFolder() {
  if (!('showDirectoryPicker' in window)) { $('diag-folder-input').click(); return; }
  let dir;
  try { dir = await window.showDirectoryPicker({ id: 'fpvos-logs', mode: 'read' }); } catch { return; }
  // the card's own folder, or the card: one level down too
  const files = [];
  const walk = async (d, depth) => {
    for await (const [name, handle] of d.entries()) {
      if (handle.kind === 'file') { if (wanted(name)) files.push(await handle.getFile()); }
      else if (depth < 1 && !name.startsWith('.')) await walk(handle, depth + 1);
    }
  };
  try { await walk(dir, 0); } catch { /* a folder it may not read: what it has */ }
  await openFiles(files, dir.name);
}

// -------------------------------------------------------------------- save --

// The headers of the newest recordings among `sessions`' (the build, the
// receiver, the air unit, the HUD), set on them; within HEADERS_MS in all.
async function readHeaders(sessions, signal) {
  const recs = sessions.flatMap((s) => s.recordings ?? []).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(0, HEADERS);
  const until = Date.now() + HEADERS_MS;
  for (const r of recs) {
    if (signal.aborted || Date.now() > until) return;
    try {
      const file = new HttpFile(HOST, { name: r.name, size: r.size, mtime: r.mtime });
      const header = await Promise.race([
        (async () => { const rec = await readRecording(file); return rec?.tracks?.meta ? readHeader(file, rec.tracks.meta) : null; })(),
        new Promise((done) => setTimeout(() => done(null), Math.max(0, until - Date.now()))),
      ]);
      const kept = headerForReport(header);
      if (kept) r.header = kept;
    } catch { /* a recording that cannot be read: its name and size stand */ }
  }
}

// Saves the report; while one is being read, cancels it. -> the report, or null.
async function save() {
  if (state.saving) { abort?.abort(); return null; }
  if (state.looking) return null;
  abort = new AbortController();
  const signal = abort.signal;
  state.saving = true;
  state.result = '';
  state.missing = [];
  state.progress = { text: 'Reading…', done: 0, total: 0 };
  render();
  const chosen = state.sessions.filter((s) => state.chosen.has(s.name)).map((s) => s.name);
  const log = (text, level) => window.fpvosReport?.log?.(text, level);
  try {
    // 1. the card's logs
    const onCard = ({ done, total, name }) => { state.progress = { text: `Reading ${name}…`, done, total }; renderProgress(); };
    let card;
    if (state.source === 'folder') card = await cardLogsFiles(state.sessions, chosen, { signal, onProgress: onCard, budget: MAX_BYTES, folder: state.folder });
    else if (state.listed) card = await cardLogsHttp(HOST, chosen, { signal, onProgress: onCard, log, budget: MAX_BYTES });
    else card = { files: [], card: null, missing: [{ what: 'the receiver\'s card logs', why: 'no receiver answered over USB (and no folder was opened)' }] };
    if (card.card) {
      const taken = card.card.sessions.filter((s) => card.card.chosen.includes(s.name));
      for (const s of taken) {
        const made = recordingsOf(s, card.card.sessions, state.recordings).map((r) => ({ name: r.name, size: r.size, mtime: r.mtime, ...(r.duration ? { duration: r.duration } : {}) }));
        if (made.length) s.recordings = made;
      }
      if (state.source === 'receiver') {
        state.progress = { text: 'Reading the recordings\' headers…', done: 0, total: 0 };
        renderProgress();
        await readHeaders(taken, signal);
      }
      for (const s of taken) for (const r of s.recordings ?? []) delete r.mtime;
    }
    if (signal.aborted) throw new Error('Canceled');
    // 2. the unit's own, and 3. this page's log
    const host = /^http:\/\/(\d+\.\d+\.\d+\.\d+)$/.exec(HOST)?.[1] ?? null;
    const parts = await window.fpvosReport.parts({ signal, receiverHost: state.source === 'receiver' ? host : null,
      onProgress: ({ name }) => { state.progress = { text: `Reading ${name} from the unit…`, done: 0, total: 0 }; renderProgress(); } });
    if (signal.aborted) throw new Error('Canceled');
    // 3. the screenshots chosen, as they were taken
    const shots = shotFiles();
    const bundle = await buildBundle({ ...parts, files: [...parts.files, ...card.files, ...shots], missing: [...parts.missing, ...card.missing], card: card.card });
    window.fpvosReport.save(bundle.bytes, bundle.name, 'application/zip');
    const logs = bundle.manifest.files.filter((f) => /^card\/.*\.log$/.test(f.path)).length;
    state.last = bundle;
    state.missing = bundle.manifest.missing;
    state.result = `Saved ${bundle.name} (${size(bundle.bytes.length)}): ${many(logs, 'flight log')}, `
      + `${shots.length ? `${many(shots.length, 'screenshot')}, ` : ''}${many(bundle.manifest.files.length, 'file')} in all. Attach it to your report.`;
    log(`report saved: ${bundle.name}, ${bundle.manifest.files.map((f) => f.path).join(', ')}`
      + `${state.missing.length ? `; missing: ${state.missing.map((m) => `${m.what} (${m.why})`).join('; ')}` : ''}`);
    return bundle;
  } catch (e) {
    const canceled = signal.aborted || e.message === 'Canceled';
    state.result = canceled ? 'Canceled: no report was saved.' : `No report was saved: ${e.message}`;
    if (!canceled) log(`report not saved: ${e.message}`, 'warn');
    return null;
  } finally {
    state.saving = false;
    state.progress = null;
    abort = null;
    render();
  }
}

// ------------------------------------------------------------- screenshots --

const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', '-');
// The chosen ones, as the report's files: screen/screen-<UTC>.jpg.
function shotFiles() {
  const used = new Set();
  return state.shots.filter((s) => s.chosen).map((s) => {
    let path = `screen/screen-${stamp(s.at)}.jpg`;
    for (let k = 2; used.has(path); k++) path = `screen/screen-${stamp(s.at)}-${k}.jpg`;
    used.add(path);
    return { path, bytes: s.bytes, image: true, mtime: Math.floor(s.at.getTime() / 1000), from: 'the receiver\'s screen, over its USB network' };
  });
}

let shotAbort = null;
// Takes one; while one is on its way, cancels it. -> the shot, or null.
async function takeShot() {
  if (state.taking) { shotAbort?.abort(); return null; }
  if (state.shots.length >= SHOTS) {
    state.shotSay = `${SHOTS} screenshots at most: remove one to take another.`;
    render();
    return null;
  }
  shotAbort = new AbortController();
  state.taking = true;
  state.shotSay = 'Asking the receiver for a picture of its screen…';
  render();
  const log = (text, level) => window.fpvosReport?.log?.(text, level);
  try {
    const got = await screenshotHttp(HOST, { signal: shotAbort.signal,
      onProgress: ({ state: s }) => { state.shotSay = s === 'busy' ? 'The receiver is making another picture: waiting for it…' : 'The receiver is making the picture…'; renderShots(); } });
    if (got.old) {
      state.shotSay = 'This receiver\'s fpvOS is older than the screenshot: update it to take one.';
      return null;
    }
    const shot = { id: `s${got.at.getTime()}${state.shots.length}`, bytes: got.bytes, at: got.at, chosen: true,
      url: URL.createObjectURL(new Blob([got.bytes], { type: 'image/jpeg' })) };
    state.shots.push(shot);
    state.shotSay = `Taken (${size(got.bytes.length)}). It goes in the report unless you untick it.`;
    log(`screenshot taken: ${size(got.bytes.length)}`);
    return shot;
  } catch (e) {
    const canceled = shotAbort?.signal.aborted || e.message === 'Canceled';
    state.shotSay = canceled ? 'Canceled.' : /did not answer/.test(e.message)
      ? 'No receiver answers over USB: plug in a receiver or goggles running fpvOS (an air unit has no screen).'
      : `No screenshot: ${e.message}.`;
    if (!canceled) log(`screenshot not taken: ${e.message}`, 'warn');
    return null;
  } finally {
    state.taking = false;
    shotAbort = null;
    render();
  }
}
function removeShot(id) {
  const i = state.shots.findIndex((s) => s.id === id);
  if (i < 0) return;
  URL.revokeObjectURL(state.shots[i].url);
  state.shots.splice(i, 1);
  state.shotSay = '';
  render();
}
function saveShot(id) {
  const s = state.shots.find((x) => x.id === id);
  if (s) window.fpvosReport.save(s.bytes, `fpvOS-screen-${stamp(s.at)}.jpg`, 'image/jpeg');
}

function renderShots() {
  $('shot-take').textContent = state.taking ? 'Cancel' : 'Take a screenshot';
  $('shot-take').disabled = state.saving || (!state.taking && state.shots.length >= SHOTS);
  $('shot-say').textContent = state.shotSay;
  const list = $('shots');
  const key = state.shots.map((s) => s.id).join();
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.replaceChildren(...state.shots.map((s) => {
      const fig = document.createElement('figure');
      fig.className = 'diag-shot';
      fig.dataset.id = s.id;
      const a = document.createElement('a');
      a.href = s.url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.title = 'Open it at full size';
      const img = document.createElement('img');
      img.src = s.url;
      img.alt = `The receiver's screen at ${s.at.toLocaleTimeString()}`;
      a.append(img);
      const cap = document.createElement('figcaption');
      const box = document.createElement('label');
      const tick = document.createElement('input');
      tick.type = 'checkbox';
      tick.onchange = () => { s.chosen = tick.checked; render(); };
      box.append(tick, ` In the report · ${s.at.toLocaleTimeString()} · ${size(s.bytes.length)}`);
      const keep = document.createElement('button');
      keep.className = 'link';
      keep.textContent = 'Save image';
      keep.onclick = () => saveShot(s.id);
      const drop = document.createElement('button');
      drop.className = 'link';
      drop.textContent = 'Remove';
      drop.onclick = () => removeShot(s.id);
      cap.append(box, keep, drop);
      fig.append(a, cap);
      return fig;
    }));
  }
  for (const fig of list.children) {
    const s = state.shots.find((x) => x.id === fig.dataset.id);
    const tick = fig.querySelector('input');
    tick.checked = !!s?.chosen;
    tick.disabled = state.saving;
  }
}

// ------------------------------------------------------------------ render --

function sessionText(s) {
  const made = recordingsOf(s, state.sessions, state.recordings).length;
  return [`${s.number ? `log ${s.number}` : 'log'} · ${size(s.size)}`, s.frames ? `radio frames ${size(s.frames)}` : '', made ? many(made, 'recording') : '']
    .filter(Boolean).join(' · ');
}
function cardSay() {
  if (state.looking) return 'Looking for a receiver\'s card over USB…';
  const n = state.sessions.length;
  if (state.source === 'folder') {
    return n ? `${many(n, 'session')} in ${state.folder}. Choose the ones to save: the newest ${Math.min(n, DEFAULT_SESSIONS) === 1 ? 'one is' : `${Math.min(n, DEFAULT_SESSIONS)} are`} chosen.`
      : `No fpvOS_<date>_<time>.log in ${state.folder}: the receiver keeps one only while SYSTEM > Debug is on.`;
  }
  if (!state.looked) return '';
  if (!state.listed) {
    return 'No receiver answers over USB. Plug in a receiver or goggles running fpvOS (their flight logs are on their card), or put the card in this computer and open its folder. '
      + 'An air unit has no card: its own logs are below.';
  }
  if (!n) return noLogsWhy(state.listed);
  return `${many(n, 'session')} on the receiver's card. Choose the ones to save: the newest ${Math.min(n, DEFAULT_SESSIONS) === 1 ? 'one is' : `${Math.min(n, DEFAULT_SESSIONS)} are`} chosen.`
    + (state.listed.debug === false ? ' SYSTEM > Debug is off now: the receiver keeps no log of this session.' : '');
}
function unitSay() {
  const u = unit();
  if (u.connected && u.fpvos) return `${u.name || 'The connected unit'}: read over USB serial when you save. Save before it is switched off.`;
  if (u.connected) return `${u.name || 'The connected unit'} runs its stock firmware: it has no report to give. This page's log is saved all the same.`;
  if (u.ssh) return 'No unit is connected over USB serial: press the plug button at the top right. Without it, this app reads a receiver that answers over USB by fpvOS\'s SSH instead.';
  return 'No unit is connected: press the plug button at the top right to add the unit\'s own logs.';
}

function renderProgress() {
  const p = state.progress;
  $('diag-track').hidden = !p || !p.total;
  if (p?.total) $('diag-bar').style.width = `${Math.min(100, Math.round(100 * p.done / p.total))}%`;
  $('diag-result').textContent = p ? p.text : state.result;
}
function render() {
  const list = $('diag-sessions');
  $('diag-from').textContent = state.source === 'folder' ? `From a folder on this computer: ${state.folder}`
    : 'From the receiver\'s card, over USB: kept there only while SYSTEM > Debug is on.';
  $('diag-card-say').textContent = cardSay();
  $('diag-look').textContent = state.source === 'folder' ? 'Back to the receiver' : 'Look again';
  $('diag-look').disabled = state.looking || state.saving;
  $('diag-folder').disabled = state.saving;
  $('diag-tools').hidden = state.sessions.length < 2;
  $('diag-all').disabled = $('diag-none').disabled = state.saving;
  const key = `${state.source}|${state.folder}|${state.sessions.map((s) => `${s.name}:${s.size}:${s.frames}`).join()}|${state.recordings.length}`;
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.replaceChildren(...state.sessions.map((s) => {
      const label = document.createElement('label');
      label.className = 'diag-session';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = s.name;
      box.onchange = () => { if (box.checked) state.chosen.add(s.name); else state.chosen.delete(s.name); render(); };
      const when = document.createElement('span');
      when.className = 'diag-when';
      when.textContent = `${sessionLabel(s.name)}${s.current ? ' · this session' : ''}`;
      const what = document.createElement('span');
      what.className = 'diag-what';
      what.textContent = sessionText(s);
      label.append(box, when, what);
      return label;
    }));
  }
  for (const box of list.querySelectorAll('input')) { box.checked = state.chosen.has(box.value); box.disabled = state.saving; }
  $('diag-unit-say').textContent = unitSay();
  renderShots();
  $('diag-save').textContent = state.saving ? 'Cancel' : 'Save logs (.zip)';
  $('diag-save').disabled = state.looking;   // its card's logs are part of the report
  $('diag-save').classList.toggle('solid', !state.saving);
  const lacks = $('diag-missing');
  lacks.hidden = state.saving || !state.missing.length;
  lacks.replaceChildren(...state.missing.map((m) => {
    const li = document.createElement('li');
    const what = document.createElement('b');
    what.textContent = `Not in it: ${m.what}. `;
    li.append(what, m.why);
    return li;
  }));
  renderProgress();
}

// ------------------------------------------------------------------ wiring --

$('diag-look').onclick = () => look();
$('diag-folder').onclick = () => openFolder();
$('diag-folder-input').onchange = (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) openFiles(files, files[0].webkitRelativePath?.split('/')[0] || 'Files');
};
$('diag-all').onclick = () => { state.chosen = new Set(state.sessions.map((s) => s.name)); render(); };
$('diag-none').onclick = () => { state.chosen = new Set(); render(); };
$('diag-save').onclick = () => { save(); };
$('shot-take').onclick = () => { takeShot(); };

// The page's render (app.js) calls this: the unit's line follows the unit, and
// the receiver's card is looked for when the view opens, and again when
// another unit is connected with the view open.
let shown = false;
window.fpvosDiagnostics = {
  render() {
    const now = document.body.dataset.view === 'diagnostics';
    const u = unit();
    const key = `${u.connected}|${u.name}|${u.fpvos}`;
    const opened = now && !shown, changed = now && key !== unitKey;
    shown = now;
    unitKey = key;
    if (!now) return;
    // (a unit that connects while the card is looked for: asked again, with the time a receiver known to be there is given)
    if (!state.saving && state.source === 'receiver' && (opened ? !state.looking : changed && (state.looking || !state.sessions.length))) look();
    else render();
  },
  atWork: () => state.saving || state.taking,
};
window.fpvosDiagnostics.render();

// For the browser check.
export { openFiles, look, save, takeShot, removeShot };
export const last = () => state.last;
export const choose = (...names) => { state.chosen = new Set(names); render(); };
export const view = () => ({ source: state.source, looking: state.looking, saving: state.saving, from: $('diag-from').textContent, say: $('diag-card-say').textContent,
  unit: $('diag-unit-say').textContent, save: $('diag-save').textContent, result: $('diag-result').textContent,
  missing: [...$('diag-missing').children].map((li) => li.textContent),
  shot: { say: $('shot-say').textContent, take: $('shot-take').textContent, disabled: $('shot-take').disabled,
    shots: [...$('shots').children].map((f) => ({ id: f.dataset.id, chosen: f.querySelector('input').checked, text: f.textContent,
      loaded: f.querySelector('img').complete && f.querySelector('img').naturalWidth > 0, width: f.querySelector('img').naturalWidth })) },
  sessions: [...$('diag-sessions').querySelectorAll('label')].map((l) => ({ name: l.querySelector('input').value, chosen: l.querySelector('input').checked, text: l.textContent })) });
