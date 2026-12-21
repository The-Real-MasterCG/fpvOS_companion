// The page's own reload onto a newer release (index.html's first script): only
// when the page is idle. The script is inline (a stale page's own modules may
// be gone from the server), so it is run here as it is written there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = /<script>((?:(?!<\/script>)[\s\S])*%SITE_REVISION%(?:(?!<\/script>)[\s\S])*)<\/script>/.exec(html)?.[1];
const MINE = 'a'.repeat(40), LIVE = 'b'.repeat(40);

// later(): the page's next look at the server (its ten-minute timer, the tab
// back in view, the window in use again), with the clock moved on by ms.
async function run({ live = LIVE, atWork, stored = {} }) {
  const timers = [], listeners = {};
  const link = { hidden: true, onclick: null };
  const listen = (on) => (type, fn) => { (listeners[`${on}:${type}`] ??= []).push(fn); };
  const env = { reloads: 0, stored, timers, link, live, now: 1e12, every: null, asks: 0,
    fetch: async () => { env.asks++; return { text: async () => `<script type="module" src="releases/${env.live}/app.js"></script>` }; },
    location: { href: 'https://example.test/', reload: () => { env.reloads++; } },
    sessionStorage: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; } },
    window: { fpvosAtWork: atWork, addEventListener: listen('window') },
    document: { readyState: 'complete', hidden: false, getElementById: (id) => (id === 'site-newer' ? link : null), addEventListener: listen('document') },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
    setInterval: (fn, ms) => { env.every = { fn, ms }; },
    Date: { now: () => env.now } };
  env.later = async (ms, by = 'timer') => {
    env.now += ms;
    if (by === 'timer') env.every.fn(); else for (const fn of listeners[by] ?? []) fn();
    await new Promise((r) => setImmediate(r));
  };
  new Function('fetch', 'location', 'sessionStorage', 'window', 'document', 'setTimeout', 'setInterval', 'Date', script.replace('%SITE_REVISION%', MINE))(
    env.fetch, env.location, env.sessionStorage, env.window, env.document, env.setTimeout, env.setInterval, env.Date);
  await new Promise((r) => setImmediate(r));
  return env;
}

test('the stale-page script is found in index.html', () => assert.ok(script, 'no inline script with %SITE_REVISION%'));

test('a newer release: reloaded at once when idle, once per release', async () => {
  const idle = await run({ atWork: () => false });
  assert.equal(idle.reloads, 1);
  assert.equal(idle.stored['fpvos-page-reloaded-for'], LIVE);
  assert.equal((await run({ atWork: () => false, stored: { 'fpvos-page-reloaded-for': LIVE } })).reloads, 0);
  assert.equal((await run({ atWork: () => false, live: MINE })).reloads, 0);   // the same release
  assert.equal((await run({ atWork: undefined })).reloads, 1);                  // app.js not there yet: nothing at work
});

test('a newer release found while an install runs: no reload until the page is idle', async () => {
  let busy = true;
  const env = await run({ atWork: () => busy });
  assert.equal(env.reloads, 0, 'reloaded under an install');
  assert.equal(env.stored['fpvos-page-reloaded-for'], undefined);
  assert.equal(env.timers.length, 1);
  env.timers.shift().fn();          // still at work: asked again later
  assert.equal(env.reloads, 0);
  assert.equal(env.timers.length, 1);
  busy = false;
  env.timers.shift().fn();
  assert.equal(env.reloads, 1);
  assert.equal(env.stored['fpvos-page-reloaded-for'], LIVE);
});

test('a page left open across a release: asked again every ten minutes and back in view, then reloaded', async () => {
  const env = await run({ live: MINE, atWork: () => false });
  assert.equal(env.every.ms, 600000);
  assert.equal(env.reloads, 0);
  assert.equal(env.link.hidden, true, 'said newer on the deployed release');
  await env.later(600000);
  assert.equal(env.asks, 2);
  assert.equal(env.reloads, 0);
  env.live = LIVE;                                  // released while the page was open
  await env.later(5000, 'document:visibilitychange');
  assert.equal(env.asks, 2, 'asked again within the minute');
  await env.later(60000, 'window:focus');
  assert.equal(env.asks, 3);
  assert.equal(env.reloads, 1);
  assert.equal(env.stored['fpvos-page-reloaded-for'], LIVE);
});

test('found after the start, the page says so and waits for what a reload would lose', async () => {
  const how = [];
  let holds = true;                                 // a connected unit, a chosen file: app.js counts them when asked "later"
  const env = await run({ live: MINE, atWork: (later) => { how.push(later); return later && holds; } });
  env.live = LIVE;
  await env.later(600000);
  assert.deepEqual(how, [true], 'not asked as later than the start');
  assert.equal(env.reloads, 0, 'reloaded under a connected unit');
  assert.equal(env.link.hidden, false, 'a newer version is not said in the footer');
  let stopped = false;
  env.link.onclick({ preventDefault: () => { stopped = true; } });   // its link: the reload, now
  assert.equal(stopped && env.reloads, 1);
  env.reloads = 0;
  await env.later(600000);                          // no second look while it waits
  assert.equal(env.asks, 2);
  holds = false;
  env.timers.shift().fn();
  assert.equal(env.reloads, 1);
});

test('at the start, the first look is not a later one; a release already reloaded for is said, not reloaded again', async () => {
  const how = [];
  const first = await run({ atWork: (later) => { how.push(later); return false; } });
  assert.deepEqual(how, [false]);
  assert.equal(first.reloads, 1);
  const again = await run({ atWork: () => false, stored: { 'fpvos-page-reloaded-for': LIVE } });
  assert.equal(again.reloads, 0);
  assert.equal(again.link.hidden, false);
});
