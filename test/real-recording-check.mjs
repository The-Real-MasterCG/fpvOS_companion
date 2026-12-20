#!/usr/bin/env node
// The Gallery with a real recording from a receiver, in headless Chrome: a
// stand-in for kestrel-gnd's web server (httpd/server.cpp: /api/recordings,
// /dvr/<name> by Range, /thumb/) serves the file from disk, and the page
// lists it, opens it before it is copied, seeks, copies it, exports a cut
// with the HUD and one without, and the exports are read back.
//
//   CHROME=... node test/real-recording-check.mjs RECORDING.mp4 [OUTDIR]
//
// Not part of the unit tests: recordings are hundreds of megabytes. UA=linux
// has the page take the browser's own H.265 decoder (as on Windows/Linux);
// the default is this machine's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openBrowser } from './browser-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// LIVE=http://192.168.3.1 NAME=fpvOS_....mp4: a receiver itself instead of the
// stand-in (reads only: nothing is deleted or changed on it); no file argument.
const LIVE = process.env.LIVE || null;
const file = LIVE ? null : process.argv[2] && path.resolve(process.argv[2]);
if (!LIVE && (!file || !fs.existsSync(file))) { console.error('usage: real-recording-check.mjs RECORDING.mp4 [OUTDIR]'); process.exit(2); }
const out = process.argv[LIVE ? 2 : 3] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'real-rec-'));
fs.mkdirSync(out, { recursive: true });
let NAME = LIVE ? process.env.NAME : path.basename(file), SIZE = LIVE ? 0 : fs.statSync(file).size;
if (LIVE) {
  const list = (await (await fetch(`${LIVE}/api/recordings`)).json()).recordings.filter((r) => !r.recording);
  const pick = list.find((r) => r.name === NAME) || list[0];
  NAME = pick.name; SIZE = pick.size;
  console.log(`live: ${LIVE}, ${list.length} recordings, taking ${NAME} (${(SIZE / 1e6).toFixed(1)} MB, ${pick.duration} s)`);
}
// an older receiver's recording: its .telemetry.jsonl beside it is served too
const SIDE = !LIVE && fs.existsSync(`${file}.telemetry.jsonl`) ? `${file}.telemetry.jsonl` : null;
const CUT = { startUs: Number(process.env.CUT_START ?? 20.4) * 1e6, endUs: Number(process.env.CUT_END ?? 24.4) * 1e6 };

let harness;
const seen = { ranges: 0, bytes: 0, maxAtOnce: 0, now: 0 };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  // as the receiver: its recordings' replies carry the headers; its thumbnails' only since kestrel-gnd's thumb-cors (THUMB_CORS=1)
    if (req.headers.origin === harness?.origin && (process.env.THUMB_CORS || !url.pathname.startsWith('/thumb/'))) {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
  }
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Range');
    return res.end();
  }
  if (url.pathname === '/api/recordings') {
    res.setHeader('Content-Type', 'application/json');
    // as kestrel-gnd next answers: telemetry 0 for a unified recording
    return res.end(JSON.stringify({ card: true, free: 20e9, total: 32e9, recordings: [
      { name: NAME, size: SIZE, mtime: Math.floor(fs.statSync(file).mtimeMs / 1000), duration: Number(process.env.DURATION ?? 100), telemetry: SIDE ? fs.statSync(SIDE).size : 0, recording: false, playable: true }] }));
  }
  if (url.pathname.startsWith('/thumb/')) { seen.thumbs = (seen.thumbs || 0) + 1; res.statusCode = 404; return res.end('no thumbnail\n'); }   // an AR9311: none
  const wanted = decodeURIComponent(url.pathname);
  const served = wanted === `/dvr/${NAME}` ? file : SIDE && wanted === `/dvr/${NAME}.telemetry.jsonl` ? SIDE : null;
  if (!served) { res.statusCode = 404; return res.end('not found\n'); }
  const size = fs.statSync(served).size;
  const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
  const a = m ? Number(m[1]) : 0, b = m ? Math.min(Number(m[2]), size - 1) : size - 1;
  res.setHeader('Accept-Ranges', 'bytes');
  if (m) { res.statusCode = 206; res.setHeader('Content-Range', `bytes ${a}-${b}/${size}`); }
  res.setHeader('Content-Length', b - a + 1);
  if (req.method === 'HEAD') return res.end();
  seen.ranges++; seen.bytes += b - a + 1; seen.maxAtOnce = Math.max(seen.maxAtOnce, ++seen.now);
  fs.createReadStream(served, { start: a, end: b }).on('close', () => { seen.now--; }).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const host = LIVE || `http://127.0.0.1:${server.address().port}`;

harness = await openBrowser({ root, out });
const { cdp, evaluate: js, until, screenshot: shot, problems } = harness;
const fail = [], notes = [];
const dvr = (code) => js(`import('/export/export-view.js').then(async (m) => ${code})`);
const t0 = Date.now(), at = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
try {
  // a unit connected (the Gallery is the connected unit's): the page's fake serial port, as browser-check.mjs has it
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.__fake = { regrant: true };\n${fs.readFileSync(path.join(root, 'test/fake-serial.js'), 'utf8')}` });
  if (process.env.UA === 'linux') await cdp('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36' });
  await cdp('Page.navigate', { url: `${harness.origin}/?dvrHost=${encodeURIComponent(host)}#gallery` });
  await until("document.readyState === 'complete' && document.body.dataset.view === 'gallery'", 15000, 'gallery');
  await until(`/\\d+p\\d+ H\\.26[45]/.test(document.querySelector('#export-list').textContent)`, 20000, 'the recording listed with its format');
  const card = await js(`(() => { const c = document.querySelector('.dvr-card[data-name=${JSON.stringify(NAME)}]'); return { text: c.innerText.replace(/\\s+/g, ' '), bad: c.dataset.bad, badges: [...c.querySelectorAll('.dvr-badge')].map((b) => b.textContent).join() }; })()`);
  notes.push(`listed at ${at()}: ${card.text} [${card.badges}]`);
  if (card.bad === 'true') fail.push(`listed as unusable: ${card.text}`);
  const listReads = { ...seen };
  await shot('real-list');

  // opened before it is copied
  if (LIVE) {
    await new Promise((r) => setTimeout(r, 4000));
    notes.push(`cards: ${await js("document.querySelectorAll('.dvr-card').length")}, thumbnails shown: ${await js("document.querySelectorAll('.dvr-thumb img').length")}, space: ${await js("(document.querySelector('#export-space')?.textContent || document.querySelector('.dvr-bar')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 120)")}`);
    await shot('real-list');
  }
  await js(`document.querySelector('.dvr-card[data-name=${JSON.stringify(NAME)}]').click()`);
  const tOpen = Date.now();
  await until("!document.querySelector('#dvr-edit-panel').hidden", 30000, 'the editor');
  notes.push(`editor ${((Date.now() - tOpen) / 1000).toFixed(1)} s after the click; index + list took ${listReads.ranges} reads, ${(listReads.bytes / 1e6).toFixed(1)} MB`);
  const early = await js("import('/export/export-view.js').then((m) => m.previewState())");
  notes.push(`early preview: ${JSON.stringify(early)}`);
  if (early.mode === 'software') {
    await until("import('/export/export-view.js').then((m) => m.previewState().drawn > 0)", 30000, 'a first picture from the receiver');
    notes.push(`first picture ${((Date.now() - tOpen) / 1000).toFixed(1)} s after the click`);
    // a jump while it is still on the receiver, then the HUD over it
    await dvr('m.previewSeek(33.3)');
    await until("import('/export/export-view.js').then((m) => Math.abs(m.previewState().seconds - 33.3) < 0.05 && (m.previewState().drawn > 1 || m.previewState().mode === 'video'))", 30000, 'a jump before the copy (or the copy done first)');
  }
  const details = await dvr('m.details()');
  notes.push(`details: ${JSON.stringify(details.facts)} | gyro: ${details.gyro} | hud: ${details.hudSub}`);
  if (details.facts.some(([, v]) => /\[object Object\]/.test(v))) fail.push(`details print an object: ${JSON.stringify(details.facts.filter(([, v]) => /\[object/.test(v)))}`);
  await shot('real-early');

  // copied
  await until("document.querySelector('#dvr-bg-copy').hidden && import('/export/export-view.js').then((m) => m.previewState().copying === null)", 600000, 'the copy');
  notes.push(`copied at ${at()}: ${LIVE ? `${(SIZE / 1e6 / ((Date.now() - tOpen) / 1000)).toFixed(1)} MB/s from the click` : `${seen.ranges} reads, at most ${seen.maxAtOnce} at once`}`);
  if (seen.maxAtOnce > 6) fail.push(`${seen.maxAtOnce} requests at once (a browser's six a host)`);
  await until("import('/export/export-view.js').then((m) => m.previewState().mode !== null)", 30000, 'the preview from the copy');
  await new Promise((r) => setTimeout(r, 3000));
  const mode = await js("import('/export/export-view.js').then((m) => m.previewState())");
  notes.push(`preview from the copy: ${JSON.stringify(mode)}`);
  // the HUD over the preview: seeks back and forth, the overlay canvas compared with the track composited apart
  const overlayAt = (s) => `(async () => { const m = await import('/export/export-view.js'); m.previewSeek(${s});
    const t0 = performance.now(); let lit = 0; const c = document.querySelector('#export-overlay');
    for (;;) { await new Promise((r) => setTimeout(r, 150)); if (Math.abs(m.previewState().seconds - ${s}) < 0.2 && performance.now() - t0 > 900) break; if (performance.now() - t0 > 20000) return { timeout: true, state: m.previewState() }; }
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < px.length; i += 4) lit += px[i] > 0;
    return { ms: Math.round(performance.now() - t0), lit, hidden: c.hidden, seconds: m.previewState().seconds }; })()`;
  for (const s of [61.9, 5.2, 80.1, 12.7].filter((x) => x < Number(process.env.DURATION ?? 100))) {
    const o = await js(overlayAt(s));
    notes.push(`seek ${s} s: ${JSON.stringify(o)}`);
    if (o.timeout) fail.push(`seek to ${s} s did not land: ${JSON.stringify(o.state)}`);
    else if (details.hudSub.startsWith('Recorded') && o.lit < 50000) fail.push(`no HUD drawn at ${s} s (${o.lit} px)`);
  }
  await shot('real-edit');

  // exports: a cut with the HUD, the same cut without, read back
  const readBack = (out) => `(async () => { const o = ${out}; const d = await import('/export/mp4-demux.js');
    const rec = o.blob && await d.readRecording(o.blob);
    return { ok: o.ok, message: o.message, decoder: o.decoder, seconds: o.seconds, bytes: o.blob && o.blob.size, count: rec && rec.count, us: rec && rec.durationUs, keys: rec && rec.samples.filter((s) => s.key).length,
      codec: rec && rec.codecString, tracks: rec && Object.entries(rec.tracks).filter(([, t]) => t).map(([k, t]) => k + ':' + t.samples.length + '/' + (t.durationTicks / t.timescale).toFixed(3)).join(),
      note: document.querySelector('#export-result .export-tracks')?.textContent || '', heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null }; })()`;
  await dvr(`m.editCurrent({ startUs: ${CUT.startUs}, endUs: ${CUT.endUs} })`);
  await until("document.querySelectorAll('#export-codec button:not([hidden])').length > 0 && !document.querySelector('#export-go').disabled", 30000, 'export ready');
  const hud = await dvr(readBack('await m.exportSelected()'));
  notes.push(`cut with the HUD: ${JSON.stringify(hud)}`);
  if (!hud.ok) fail.push(`cut with the HUD failed: ${hud.message}`);
  await shot('real-exported-hud');
  await dvr(`m.editCurrent({ hud: false, startUs: ${CUT.startUs}, endUs: ${CUT.endUs} })`);
  await until("!document.querySelector('#export-go').disabled", 30000, 'export ready (no HUD)');
  // the cut without the HUD keeps the overlay track: its state at the cut's
  // start and 2 s in must be the recording's at those times
  const clean = await js(`(async () => { const m = await import('/export/export-view.js'); const d = await import('/export/mp4-demux.js'); const ov = await import('/export/overlay.js');
    const o = await m.exportSelected(); if (!o.ok) return { ok: false, message: o.message };
    const rec = await d.readRecording(o.blob);
    const out = { ok: true, count: rec.count, us: rec.durationUs, tracks: Object.entries(rec.tracks).filter(([, t]) => t).map(([k, t]) => k + ':' + t.samples.length + '/' + (t.durationTicks / t.timescale).toFixed(3)).join(),
      note: document.querySelector('#export-result .export-tracks')?.textContent || '' };
    window.__cut = o.blob; return out; })()`);
  notes.push(`cut without the HUD: ${JSON.stringify(clean)}`);
  if (!clean.ok) fail.push(`cut without the HUD failed: ${clean.message}`);
  if (clean.ok && hud.ok && (clean.count !== hud.count || clean.us !== hud.us)) fail.push(`the two cuts differ: ${clean.count}/${clean.us} against ${hud.count}/${hud.us}`);
  // the source's own tracks against the cut's (the page fetches the source by ranges from the stand-in)
  const cmp = await js(`(async () => { const d = await import('/export/mp4-demux.js'); const ov = await import('/export/overlay.js'); const h = await import('/export/receiver-http.js');
    const meta = await import('/export/meta.js'); const gp = await import('/export/gpmf.js');
    const src = new h.HttpFile(${JSON.stringify(host)}, { name: ${JSON.stringify(NAME)}, size: ${SIZE} });
    const a = await d.readRecording(src), b = await d.readRecording(window.__cut);
    const out = { overlay: [], first: null };
    // the cut starts at the first picture at or after startUs
    let first = 0; while (first < a.count - 1 && d.sampleUs(a, first) < ${CUT.startUs}) first++;
    const shift = d.sampleUs(a, first); out.shiftUs = shift;
    if (a.tracks.overlay && b.tracks.overlay) {
      const ra = new ov.OverlayReader(src, a.tracks.overlay), rb = new ov.OverlayReader(window.__cut, b.tracks.overlay);
      const W = a.width, H = a.height;
      for (const t of [0, 40000, 1000000, 2500000, b.durationUs - 20000]) {
        const pa = (await ra.at(shift + t)).composite(new Uint8ClampedArray(W * H * 4), W, H);
        const pb = (await rb.at(t)).composite(new Uint8ClampedArray(W * H * 4), W, H);
        let diff = 0, lit = 0; for (let i = 0; i < pa.length; i += 4) { lit += pa[i + 3] > 0; if (pa[i] !== pb[i] || pa[i + 1] !== pb[i + 1] || pa[i + 2] !== pb[i + 2] || pa[i + 3] !== pb[i + 3]) diff++; }
        out.overlay.push({ t, lit, diff });
      }
      out.overlayErrors = [ra.error, rb.error];
    }
    if (b.tracks.meta) { const m = await meta.readMeta(window.__cut, b.tracks.meta); out.meta = { header: !!m.header, cut: m.header && m.header.cut, started: m.header && m.header.started, readings: m.readings.length, firstUs: m.readings[0] && m.readings[0].us,
      lastUs: m.readings.length && m.readings[m.readings.length - 1].us, firstKeys: m.readings[0] && Object.keys(m.readings[0].data).join() };
      const sm = await meta.readHeader(src, a.tracks.meta); out.meta.srcStarted = sm && sm.started; }
    if (b.tracks.gpmf) { const g = await gp.readGpmf(window.__cut, b.tracks.gpmf); const G = g.streams.GYRO; out.gyro = G && { count: G.count, t0: G.t[0], tN: G.t[G.count - 1], tsmp: G.tsmp }; }
    return out; })()`);
  notes.push(`cut's tracks against the recording's: ${JSON.stringify(cmp)}`);
  for (const o of cmp.overlay) if (o.diff) fail.push(`cut overlay differs from the recording's at ${o.t} us: ${o.diff} px of ${o.lit} lit`);
  if (cmp.overlayErrors?.some(Boolean)) fail.push(`overlay errors: ${cmp.overlayErrors}`);
} catch (e) {
  fail.push(`${e.message} (at ${at()})`);
  try { await shot('real-failed'); } catch { /* gone */ }
} finally {
  if (!LIVE) notes.push(`thumbnail requests (all answered 404): ${seen.thumbs || 0}`);
  if (!LIVE && process.env.THUMB_CORS && seen.thumbs > 4) fail.push(`${seen.thumbs} thumbnail requests for a recording that has none, on a receiver that says so`);
  for (const n of notes) console.log(n);
  if (problems.length) console.log(`page problems: ${[...new Set(problems)].slice(0, 8).join(' | ')}`);
  await harness.close();
  server.closeAllConnections(); server.close();
}
console.log(`screenshots: ${out}`);
console.log(fail.length ? `FAIL\n  ${fail.join('\n  ')}` : 'PASS');
process.exit(fail.length ? 1 : 0);
