#!/usr/bin/env node
// The Flasher with a test catalog from a gist (gist-catalog.js), in headless
// Chrome against fake-serial.js: GitHub's gist API and raw host answered by
// this script through CDP's Fetch domain (the page asks the real addresses;
// nothing leaves the computer). Checks the banner, the warning before a test
// image, an install, the checksum and board refusals, the catalog box by the
// heading (a gist typed in and Enter, its list: Live and the last gist), and
// a stock unit's hand-off to the app with no gist in it.
//   node test/gist-browser-check.mjs [OUTDIR]
// CHROME=/path/to/chromium selects a browser. Screenshots go to OUTDIR.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { airImage } from './fixtures.mjs';
import { openBrowser } from './browser-harness.mjs';
import { crc32 } from '../checksum.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'gist-check-'));
fs.mkdirSync(out, { recursive: true });
const md5 = (b) => createHash('md5').update(b).digest('hex');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

// the images: the synthetic air image, another valid build of the same size
// (what a gist file replaced after its catalog was made looks like), and a P1 Air bundle
const air = Buffer.from(airImage());
const corrupt = Buffer.from(airImage());
const p1 = (() => {
  const parts = ['kernel', 'dtb', 'root'].map((s) => Buffer.from(s));
  const h = Buffer.alloc(512);
  h.write('FPVOSUP1');
  [1, 1345409867, 525, 3].forEach((n, i) => h.writeUInt32LE(n, 8 + i * 4));
  h.write('gist-test', 24);
  parts.forEach((p, i) => {
    const at = 96 + 104 * i;
    h.write(['kernel.img', 'betafpv-p1-air.dtb', 'rootfs.squashfs'][i], at);
    h.writeUInt32LE(p.length, at + 32); h.write(sha256(p), at + 36);
  });
  h.writeUInt32LE(crc32(h), 508);
  return Buffer.concat([h, ...parts]);
})();

// the gist: catalog.json and its images, as GitHub's API lists them
const ID = 'f00dfeedc0ffee123456';
const REV = '0123456789abcdef0123456789abcdef01234567';
const RAW = `https://gist.githubusercontent.com/tester/${ID}/raw`;
const gistFiles = { 'air.img': air, 'air-corrupt-sha.img': corrupt, 'air-corrupt-md5.img': corrupt, 'p1-air.fwu': p1 };
const image = (file, bytes, over = {}) => ({ devices: ['ascent-air'], file, name: 'Ascent_H_Sky_18_21_10.img', size: bytes.length, md5: md5(bytes), sha256: sha256(bytes), ...over });
const catalog = { releases: [
  { release: 'gist-good', images: [image('air.img', air)] },
  // listed as the good image (its MD5, its SHA-256), the gist's file changed since
  { release: 'gist-bad-sha', images: [image('air-corrupt-sha.img', corrupt, { md5: md5(air), sha256: sha256(air) })] },
  // a catalog with no SHA-256, as a published one: the page's MD5 check refuses it
  { release: 'gist-bad-md5', images: [image('air-corrupt-md5.img', corrupt, { md5: md5(air), sha256: undefined })] },
  // a P1 Air bundle listed for the air unit: the page's board check refuses it
  { release: 'gist-wrong-board', images: [image('p1-air.fwu', p1, { name: 'fpvos.fwu' })] },
  // a release asset: left out, said in the log
  { release: 'gist-asset', images: [image('https://github.com/gehee/fpvOS/releases/download/x/air.img', air)] },
] };
const files = { ...gistFiles, 'catalog.json': Buffer.from(JSON.stringify(catalog)) };
const apiBody = JSON.stringify({
  id: ID, html_url: `https://gist.github.com/tester/${ID}`, description: 'fpvOS test images', updated_at: '2026-12-14T10:00:00Z',
  owner: { login: 'tester' }, history: [{ version: REV }], truncated: false,
  files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, { filename: name, size: bytes.length,
    raw_url: `${RAW}/${sha256(name).slice(0, 40)}/${name}`, truncated: name !== 'catalog.json', content: name === 'catalog.json' ? bytes.toString() : '' }])),
});
const routes = new Map([[`https://api.github.com/gists/${ID}`, { body: Buffer.from(apiBody), type: 'application/json' }],
  ...Object.entries(files).map(([name, bytes]) => [`${RAW}/${sha256(name).slice(0, 40)}/${name}`, { body: bytes, type: 'application/octet-stream' }])]);
const asked = [];

// the page's own published catalog, to come back to
const published = path.join(out, 'catalog.json');
fs.writeFileSync(published, JSON.stringify({ releases: [{ release: 'test-new', images: [{ devices: ['ascent-air'], file: 'test-new/air.img',
  name: 'Ascent_H_Sky_18_21_10.img', size: air.length, md5: md5(air) }] }] }));
const airFile = path.join(out, 'air.img');
fs.writeFileSync(airFile, air);

let harness;
const answer = async ({ method, params }) => {
  if (method !== 'Fetch.requestPaused') return;
  asked.push(params.request.url);
  const r = routes.get(params.request.url);
  try {
    await harness.cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: r ? 200 : 404,
      responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }, { name: 'content-type', value: r?.type ?? 'text/plain' },
        { name: 'access-control-expose-headers', value: 'x-ratelimit-remaining, x-ratelimit-reset' }],
      body: (r?.body ?? Buffer.from('Not Found')).toString('base64') });
  } catch { /* the page went away meanwhile */ }
};
harness = await openBrowser({ root, out, onEvent: (e) => { answer(e); },
  extra: { 'firmware/catalog.json': published, 'firmware/test-new/air.img': airFile } });
const { cdp, evaluate: js, until, screenshot: shot, chooseFile, problems } = harness;
const base = `${harness.origin}/`;
const fake = fs.readFileSync(path.join(root, 'test/fake-serial.js'), 'utf8');
const fail = [];
const check = async (expression, what) => { if (!await js(expression)) fail.push(what); };
const text = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).textContent`);

async function open(query) {
  await cdp('Page.navigate', { url: `${base}${query}` });
  // Connect, by hand: the page opens no unit by itself
  await until("document.readyState === 'complete' && !document.querySelector('#header-connect').hidden", 10000, 'the page, before Connect');
  await js("document.querySelector('#header-connect').click()");
  await until("document.querySelector('#unit-info') && !document.querySelector('#unit-info').hidden", 10000, 'the unit\'s card');
}
async function choose(value) {
  await js("document.querySelector('#release-button').click()");
  await js(`document.querySelector('#release-list li[data-value=${JSON.stringify(value)}]').click()`);
  await until(`document.querySelector('#release').value === ${JSON.stringify(value)}`, 3000, `${value} chosen`);
}
// the unit let go: the landing, its heading and the catalog box by it
async function landing() {
  await js("document.querySelector('#header-connect').click()");
  await until("!document.querySelector('#start').hidden && document.querySelector('#catalog').offsetParent !== null", 5000, 'the landing and its catalog box');
}
const options = () => js("[...document.querySelectorAll('#release option')].map((o) => o.textContent).join('|')");

try {
  await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://api.github.com/*' }, { urlPattern: 'https://gist.githubusercontent.com/*' }] });
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `if (!location.hash) history.replaceState(null, '', location.pathname + location.search + '#flasher');\n`
      + `window.__fake = { regrant: true };\n${fake}`,
  });

  console.log('--- ?gist=<id>: the banner, the test images, nothing downloaded before Install');
  await open(`?gist=${ID}`);
  await until("document.querySelector('#gist-banner').dataset.state === 'ok'", 5000, 'gist banner');
  const banner = await text('#gist-banner-text');
  if (!banner.startsWith(`${ID} (“fpvOS test images”)`) || banner.includes('tester') || !banner.includes('revision 0123456') || !/not fpvOS releases/.test(banner) || !/some entries left out/.test(banner)) fail.push(`banner: ${banner}`);
  await check("!document.querySelector('#gist-link') && !document.querySelector('#gist-copy') && !/gist\\.github\\.com/.test(document.querySelector('#gist-banner').innerHTML)", 'no link to the gist, nothing to share');
  const listed = await options();
  if (listed !== 'fpvOS gist-good · test image|fpvOS gist-bad-sha · test image|fpvOS gist-bad-md5 · test image|fpvOS gist-wrong-board · test image') fail.push(`release list: ${listed}`);
  if (asked.some((u) => u.startsWith(RAW) && !u.endsWith('catalog.json'))) fail.push('an image was downloaded before Install');
  await check("/release asset/.test(document.querySelector('#log').textContent)", 'the release asset left out is said in the log');
  await shot('gist-banner');

  console.log('--- a test image: the warning, then the install');
  await choose('gist-good');
  if (await text('#flash') !== 'Install the test image gist-good') fail.push(`install button: ${await text('#flash')}`);
  await js("document.querySelector('#flash').click()");
  await until("document.querySelector('#ask').open", 10000, 'test image warning');
  const title = await text('#ask-title'), warning = await text('#ask-text');
  if (title !== 'Install the test image gist-good on your Caddx Ascent Lite?') fail.push(`warning title: ${title}`);
  if (!warning.includes(`tester's gist ${ID}, not an fpvOS release`)) fail.push(`warning text: ${warning}`);
  await shot('gist-warning');
  // no: nothing flashed
  await js("document.querySelector('#ask').close('')");
  await new Promise((r) => setTimeout(r, 300));
  await check("!window.__fake.md5ok && !window.__fake.remotePath", 'flashed after the warning was refused');
  await js("document.querySelector('#flash').click()");
  await until("document.querySelector('#ask').open", 10000, 'test image warning again');
  if (await text('#ask-ok') !== 'Install the test image') fail.push(`warning button: ${await text('#ask-ok')}`);
  await js("document.querySelector('#ask-ok').click()");
  await until("!document.querySelector('#result').hidden", 120000, 'install finished');
  const done = await js("({ ok: document.querySelector('#result').dataset.ok, text: document.querySelector('#result').textContent, md5ok: window.__fake.md5ok })");
  console.log(done.text);
  if (done.ok !== 'true' || !done.md5ok) fail.push(`install: ${JSON.stringify(done)}`);

  console.log('--- refused: a SHA-256, an MD5, a board');
  await open(`?gist=${ID}`);
  await until("document.querySelector('#gist-banner').dataset.state === 'ok'", 5000, 'gist banner');
  await choose('gist-bad-sha');
  await js("document.querySelector('#flash').click()");
  await until("!document.querySelector('#result').hidden", 10000, 'sha256 refusal');
  const sha = await text('#result');
  if (!/not the one its catalog lists \(SHA-256/.test(sha)) fail.push(`sha256 refusal: ${sha}`);
  await check("!document.querySelector('#ask').open && !window.__fake.remotePath", 'a refused image reached the warning or the unit');
  await choose('gist-bad-md5');
  await js("document.querySelector('#flash').click()");
  await until("/MD5 differs/.test(document.querySelector('#checks').textContent)", 10000, 'md5 refusal');
  await js("document.querySelector('#flash').click()");   // again: refused again, never asked about, never sent
  await new Promise((r) => setTimeout(r, 500));
  await check("/cannot be installed/.test(document.querySelector('#hint').textContent) && !document.querySelector('#ask').open && !window.__fake.remotePath", 'md5 refusal still flashable');
  await shot('gist-md5-refused');
  await choose('gist-wrong-board');
  await js("document.querySelector('#flash').click()");
  await until("/This image is for BETAFPV P1 Air/.test(document.querySelector('#checks').textContent)", 10000, 'board refusal');
  await js("document.querySelector('#flash').click()");   // again: refused again, never asked about, never sent
  await new Promise((r) => setTimeout(r, 500));
  await check("/cannot be installed/.test(document.querySelector('#hint').textContent) && !document.querySelector('#ask').open && !window.__fake.remotePath", 'board refusal still flashable');

  console.log('--- connected: the catalog box beside the unit\'s name; back to Live from its list');
  await check(`document.querySelector('#catalog').value === '${ID}' && document.querySelector('#catalog').hasAttribute('data-gist')`, 'the box does not show the gist on offer');
  await check("document.querySelector('#catalog-choice').parentNode.id === 'device-head' && document.querySelector('#catalog').offsetParent !== null", 'connected, the catalog box is not beside the unit\'s name');
  await js("document.querySelector('#catalog-open').click()");
  await check("!document.querySelector('#catalog-list').hidden && [...document.querySelectorAll('#catalog-list li')].map((li) => li.dataset.value).join('|') === 'Live|" + ID + "'", 'the list does not offer Live and the last gist');
  await shot('catalog-list');
  await js("document.querySelector('#catalog-list li[data-value=\"Live\"]').click()");
  await until("document.querySelector('#gist-banner').hidden && document.querySelector('#catalog').value === 'Live' && [...document.querySelectorAll('#release option')].some((o) => o.textContent === 'fpvOS test-new · latest')", 5000, 'back to Live');
  await check("!new URLSearchParams(location.search).has('gist') && !document.querySelector('#catalog').hasAttribute('data-gist')", 'the address still names the gist');

  // still connected: a gist typed in and Enter, its images offered at once
  await js(`{ const b = document.querySelector('#catalog'); b.focus(); b.value = '${ID}'; document.querySelector('#catalog-choice').requestSubmit(); }`);
  await until("document.querySelector('#gist-banner').dataset.state === 'ok' && [...document.querySelectorAll('#release option')].some((o) => o.textContent === 'fpvOS gist-good · test image')", 5000, 'connected: gist loaded from the box');
  await shot('catalog-box-connected');

  console.log('--- a fresh visit: Live, the box by the landing\'s heading; a gist typed in and Enter');
  const reads = asked.filter((u) => u.startsWith('https://api.github.com/')).length;
  await open('');
  await landing();
  await check("document.querySelector('#gist-banner').hidden && document.querySelector('#catalog').value === 'Live'", 'a fresh visit is on a gist');
  await check("document.querySelector('#catalog-choice').parentNode.id === 'landing-head'", 'disconnected, the box is not by the heading');
  // Live with releases published lists no card: index.html's link is its card
  await check("[...document.querySelectorAll('a.vrxpro-card')].every((a) => /\\/releases\\/download\\/.+vrxpro.+\\.img\\.xz$/.test(a.href))", 'Live with releases: the VRX Pro note lost index.html\'s link');
  await check("document.querySelector('#quiet').hidden", 'the log on the landing, with nothing to say');
  if (asked.filter((u) => u.startsWith('https://api.github.com/')).length !== reads) fail.push('a fresh visit read the gist');
  // typed, then left without Enter: nothing read, the box says Live again
  await js(`{ const b = document.querySelector('#catalog'); b.focus(); b.value = '${ID}'; b.blur(); }`);
  await check("document.querySelector('#catalog').value === 'Live' && document.querySelector('#gist-banner').hidden", 'a gist read without Enter');
  // typed as the gist's address, Enter (the form's submit)
  await js(`{ const b = document.querySelector('#catalog'); b.focus(); b.value = 'https://gist.github.com/tester/${ID}'; document.querySelector('#catalog-choice').requestSubmit(); }`);
  await until("document.querySelector('#gist-banner').dataset.state === 'ok'", 5000, 'gist loaded from the box');
  await check("!document.querySelector('#quiet').hidden", 'the landing hides the log the banner points to');
  await check(`new URLSearchParams(location.search).get('gist') === '${ID}' && document.querySelector('#catalog').value === '${ID}'`, 'the address or the box does not name the gist read');
  await shot('catalog-box-gist');
  // reloaded: still on it
  await open(`?gist=${ID}`);
  await until("document.querySelector('#gist-banner').dataset.state === 'ok'", 5000, 'reload on the gist');
  await check(`document.querySelector('#catalog').value === '${ID}'`, 'a reload left the gist');

  console.log('--- a stock P1 on a test catalog, off Linux: the app is offered with no gist in it');
  const hostUa = await js('navigator.userAgent');
  for (const [os, ua] of [['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36'],
    ['macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36']]) {
    await cdp('Emulation.setUserAgentOverride', { userAgent: ua });
    await cdp('Page.navigate', { url: `${base}?gist=${ID}&device=p1stock` });
    await until("document.readyState === 'complete' && document.querySelector('#gist-banner').dataset.state === 'ok' && !document.querySelector('#header-connect').hidden", 10000, `${os}: stock page on the gist`);
    await js("document.querySelector('#header-connect').click()");
    await until("document.querySelector('#unit-choice').open", 5000, `${os}: which stock P1`);
    await js("[...document.querySelectorAll('#unit-choice-options button')].find((b) => b.textContent === 'BETAFPV P1 Air').click()");
    await until("document.querySelector('#recovery-app').open && !document.querySelector('#recovery-app').hidden", 5000, `${os}: app panel`);
    await check("!document.querySelector('#recovery-gist') && !/fpvos-companion:/.test(document.querySelector('#recovery-app').innerHTML)", `${os}: a gist link in the app panel`);
    if (os === 'macOS') await check(`document.querySelector('#recovery-command').textContent.endsWith('open "$D/fpvOS Companion.app"')`, `macOS: the command passes something to the app: ${await text('#recovery-command')}`);
  }
  await cdp('Emulation.setUserAgentOverride', { userAgent: hostUa });

  console.log('--- a ?gist= that is no gist, and one GitHub does not have');
  await open('?gist=oops');
  await until("document.querySelector('#gist-banner').dataset.state === 'error'", 5000, 'bad id banner');
  await check("/not a gist id/.test(document.querySelector('#gist-banner-text').textContent) && document.querySelector('#flash').disabled", 'bad id');
  await open('?gist=aaaaaaaaaaaaaaaaaaaa');
  await until("document.querySelector('#gist-banner').dataset.state === 'error'", 5000, 'missing gist banner');
  await check("/no public gist/.test(document.querySelector('#gist-banner-text').textContent)", 'missing gist');
  await shot('gist-missing');

  console.log('--- Live with no release published: the Flasher says so, and offers nothing to install');
  const livePublished = fs.readFileSync(published);
  fs.writeFileSync(published, JSON.stringify({ releases: [] }));
  try {
    const visible = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).offsetParent !== null`);
    const nothing = "document.querySelector('#firmware').hasAttribute('data-nothing')";
    await open('');
    await until("!document.querySelector('#unpublished').hidden", 5000, 'connected: the no-release notice');
    const notice = await text('#unpublished');
    if (!/No fpvOS release is published here/.test(notice) || /code|catalog|gist/i.test(notice) || await js("!!document.querySelector('#unpublished button')")) fail.push(`no-release notice: ${notice}`);
    await check(nothing, 'connected, nothing published: the card still offers a choice');
    for (const dead of ['#release-button', '#choose', '#flash', '#hint']) if (await visible(dead)) fail.push(`nothing published: ${dead} still shows`);
    if (!await visible('#firmware-none') || !await visible('#none-file')) fail.push('nothing published: no way to a file of one\'s own');
    await check("document.querySelector('#gist-banner').hidden && document.querySelector('#result').hidden && document.querySelector('#catalog').value === 'Live'", 'nothing published: a banner or a result shows');
    await check("/none published right now/.test(document.querySelector('#log').textContent)", 'nothing published: not said in the log');
    // no card image of an old release either, on the landing's note and the VRX Pro's own
    await check("document.querySelectorAll('a.vrxpro-card').length === 2 && [...document.querySelectorAll('a.vrxpro-card')].every((a) => !a.hasAttribute('href') && /none is published right now/.test(a.textContent))", 'nothing published: the VRX Pro note still links a card image');
    // the catalog box stays, beside the unit's name
    await check("document.querySelector('#catalog-choice').parentNode.id === 'device-head' && document.querySelector('#catalog').offsetParent !== null", 'connected, nothing published: the catalog box is not beside the unit\'s name');
    // the unit's other pages need no catalog
    await check("!document.querySelector('#unit-info').hidden && !/Unsupported/.test(document.querySelector('#header-unit-name').textContent)", 'nothing published: the unit is not shown');
    for (const view of ['configure', 'gallery', 'flasher']) {
      await js(`location.hash = '#${view}'`);
      await until(`document.body.dataset.view === '${view}'`, 3000, `nothing published: the ${view} view`);
    }
    await shot('unpublished-connected');
    // a file of the user's own still installs: the usual card comes back for it
    await chooseFile(airFile);
    await until("!document.querySelector('#firmware').hasAttribute('data-nothing') && document.querySelector('#flash').textContent === 'Flash this file' && !document.querySelector('#flash').disabled", 30000, 'nothing published: a file chosen');
    if (!await visible('#flash') || !await visible('#release-button') || await visible('#firmware-none')) fail.push('nothing published, a file chosen: the card is not the usual one');
    await check("!document.querySelector('#unpublished').hidden", 'a file chosen hides the no-release notice');

    console.log('--- nothing published, the landing: the notice, then a code typed in the box');
    await open('');
    await landing();
    await check("!document.querySelector('#unpublished').hidden && document.querySelector('#unpublished').offsetParent !== null", 'the landing does not say that nothing is published');
    await check("document.querySelector('#supported').offsetParent !== null && document.querySelector('#catalog-choice').parentNode.id === 'landing-head'", 'nothing published: the supported units or the catalog box left the landing');
    await check("!document.querySelector('.supported-note a.vrxpro-card').hasAttribute('href')", 'the landing links a card image');
    // the supported units: the P1 AIO and the P1 HD VRX rated as the P1 Air, and no note about older P1 Air units
    const rated = await js("Object.fromEntries([...document.querySelectorAll('#supported tbody tr')].map((tr) => [tr.querySelector('td').textContent, tr.querySelector('.rating').getAttribute('aria-label')]))");
    if (['P1 AIO', 'P1 Air', 'P1 HD VRX / Nano', 'SteadyDigital'].some((unit) => rated[unit] !== '3 of 4, Tested') || rated['VR04 HD / HD Pro'] !== '2 of 4, Boots') fail.push(`supported units: ${JSON.stringify(rated)}`);
    await check("/battery/.test(document.querySelector('#help').textContent) && /restart it/.test(document.querySelector('#help').textContent)", 'My device isn\'t found: no tip about the battery and a restart');
    await check("!/older P1 Air/.test(document.querySelector('#start').textContent) && document.querySelectorAll('.supported-note').length === 2", 'the landing still has the note about older P1 Air units');
    // the one † is the Draco air unit's: listed, not installed from this page
    await check("[...document.querySelectorAll('.supported-note')].filter((p) => p.textContent.includes('†')).map((p) => /Draco A2 Pro Air is not installed from this page/.test(p.textContent)).join() === 'true' && [...document.querySelectorAll('#supported td')].filter((td) => td.textContent.includes('†')).map((td) => td.textContent).join() === 'Draco A2 Pro Air†'", 'the † is not the Draco air unit\'s alone');
    await shot('unpublished-landing');
    await js(`{ const b = document.querySelector('#catalog'); b.focus(); b.value = '${ID}'; document.querySelector('#catalog-choice').requestSubmit(); }`);
    await until("document.querySelector('#gist-banner').dataset.state === 'ok' && document.querySelector('#unpublished').hidden", 5000, 'nothing published: gist loaded from the box');
    // the gist has no card image: none offered, not another release's
    await check("[...document.querySelectorAll('a.vrxpro-card')].every((a) => !a.hasAttribute('href') && /none in this test catalog/.test(a.textContent))", 'a test catalog with no card image links one');

    console.log('--- nothing published, a test code: its images install as ever; back to Live says so again');
    await open(`?gist=${ID}`);
    await until("document.querySelector('#gist-banner').dataset.state === 'ok'", 5000, 'gist banner');
    await check(`document.querySelector('#unpublished').hidden && !${nothing}`, 'on a test catalog the page says nothing is published');
    if (await options() !== listed) fail.push(`nothing published, release list on the gist: ${await options()}`);
    await choose('gist-good');
    if (await text('#flash') !== 'Install the test image gist-good' || !await visible('#flash')) fail.push(`nothing published, install button: ${await text('#flash')}`);
    await js("document.querySelector('#flash').click()");
    await until("document.querySelector('#ask').open", 10000, 'test image warning');
    await js("document.querySelector('#ask-ok').click()");
    await until("!document.querySelector('#result').hidden", 120000, 'install finished');
    const again = await js("({ ok: document.querySelector('#result').dataset.ok, text: document.querySelector('#result').textContent, md5ok: window.__fake.md5ok })");
    console.log(again.text);
    if (again.ok !== 'true' || !again.md5ok) fail.push(`nothing published, install from the gist: ${JSON.stringify(again)}`);
    await js("document.querySelector('#catalog-open').click()");
    await js("document.querySelector('#catalog-list li[data-value=\"Live\"]').click()");
    await until(`document.querySelector('#gist-banner').hidden && document.querySelector('#catalog').value === 'Live' && !document.querySelector('#unpublished').hidden && ${nothing}`, 5000, 'back to Live, nothing published');
    await check("document.querySelector('#result').hidden && [...document.querySelectorAll('#release option')].every((o) => !/gist-/.test(o.textContent))", 'back on Live a test image or its result stays');
    await check("[...document.querySelectorAll('a.vrxpro-card')].every((a) => !a.hasAttribute('href'))", 'back on Live the VRX Pro note links a card image');

    console.log('--- nothing published, a stock P1 off Linux: the app panel under the notice');
    await cdp('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36' });
    await cdp('Page.navigate', { url: `${base}?device=p1stock` });
    await until("document.readyState === 'complete' && !document.querySelector('#unpublished').hidden && !document.querySelector('#header-connect').hidden", 10000, 'stock page, nothing published');
    await js("document.querySelector('#header-connect').click()");
    await until("document.querySelector('#unit-choice').open", 5000, 'which stock P1');
    await js("[...document.querySelectorAll('#unit-choice-options button')].find((b) => b.textContent === 'BETAFPV P1 Air').click()");
    await until("document.querySelector('#recovery-app').open && !document.querySelector('#recovery-app').hidden", 5000, 'app panel');
    await check("!document.querySelector('#unpublished').hidden && document.querySelector('#unpublished').offsetParent !== null", 'the app panel: the no-release notice');
    await cdp('Emulation.setUserAgentOverride', { userAgent: hostUa });
  } finally {
    fs.writeFileSync(published, livePublished);
  }

  console.log('--- the log\'s Clear');
  await open('');
  await check("document.querySelector('#log').children.length > 0", 'nothing in the log to clear');
  await js("document.querySelector('#clear-log').click()");
  await check("document.querySelector('#log').children.length === 0", 'Clear left lines in the log');
  // what Clear keeps for a bug report: the page (a Details line)
  await js("const v = document.querySelector('#verbose'); v.checked = true; v.dispatchEvent(new Event('change'))");
  await check("document.querySelectorAll('#log div').length <= 2 && /^\\S+  page /.test(document.querySelector('#log div').textContent)", 'Clear did not start the log with the page');
} catch (e) {
  fail.push(e.message);
} finally {
  await harness.close();
}
const own = problems.filter((p) => !/Failed to load resource/.test(p));
if (own.length) fail.push(...own.map((p) => `page error: ${p}`));
if (fail.length) {
  console.error(`FAIL\n- ${fail.join('\n- ')}\nScreenshots: ${out}`);
  process.exit(1);
}
console.log(`PASS (screenshots: ${out})`);
