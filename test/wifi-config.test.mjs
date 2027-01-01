// The Wi-Fi page's two kinds of text (ar-config.js), against what kestrel-gnd's
// own test printed (fixtures/wifi-page.txt). Names and passwords here are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseArPage, arItems, arTakes, arLabel, encodeText, decodeText, textProblem, formatArChanges, writeArPage, pageSupported } from '../ar-config.js';
import { parseConfig } from '../hud-config.js';
import { ArGoggle } from './ar-goggle.mjs';
import { openSimulatedDevice } from './sim.mjs';
import { getProfile } from '../devices/index.js';

const TEXT = fs.readFileSync(new URL('./fixtures/wifi-page.txt', import.meta.url), 'utf8');
const page = parseArPage(TEXT);
const find = (key) => arItems(page).find((i) => i.key === key);

test('what the goggle describes', () => {
  assert.ok(pageSupported(parseConfig('format: 1\npages: ar,wifi\n'), 'wifi'));
  assert.deepEqual(arItems(page).map((i) => i.kind), ['choice', 'text', 'secret', 'switch', 'text', 'secret', 'switch', 'text']);
  assert.equal(page.again, 0);
  assert.equal(parseArPage(`${TEXT}again: 2\n`).again, 2);
  assert.equal(arLabel(find('wifi_join_name'), find('wifi_join_name').value), 'Field');
});

test('any text, there and back', () => {
  for (const t of ['Field', ' a: b=c|d#% ', 'Gögglé 🛩', 'default', '']) {
    assert.equal(decodeText(encodeText(t)), t);
    assert.match(encodeText(t), /^=[A-Za-z0-9._%-]*$/);
  }
  assert.equal(decodeText('=%zz'), '');
});

test('what a network can be called, and a password be', () => {
  const name = find('wifi_join_name'), pass = find('wifi_join_pass');
  for (const [item, text, ok] of [[name, 'x'.repeat(32), true], [name, 'x'.repeat(33), false], [name, 'é'.repeat(17), false], [name, '', true], [name, 'a\tb', false],
    [pass, '1234567', false], [pass, '12345678', true], [pass, 'x'.repeat(63), true], [pass, 'x'.repeat(64), false], [pass, 'pässwörd', false]]) {
    assert.equal(arTakes(item, encodeText(text)), ok, text);
    assert.equal(textProblem(item, encodeText(text)) === '', ok, text);
  }
  assert.throws(() => formatArChanges(page, { wifi_join_pass: encodeText('hunter2') }), (e) => !e.message.includes('hunter2'));
});

test('a private key is not sent, nor said', () => {
  const key = find('wifi_ssh_key');
  assert.equal(arTakes(key, encodeText(`ssh-ed25519 ${'A'.repeat(68)} someone`)), true);
  const wrong = encodeText('-----BEGIN OPENSSH PRIVATE KEY----- madeup');
  assert.equal(arTakes(key, wrong), false);
  assert.throws(() => formatArChanges(page, { wifi_ssh_key: wrong }), (e) => /private key/.test(e.message) && !e.message.includes('madeup'));
});

test('sent, and the log says which settings, not what is in them', async () => {
  const wifi = new ArGoggle(TEXT, { id: 'wifi' });
  const { session } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'),
    { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO', config: 'format: 1\ncanopy_left_big: voltage\npages: wifi\n', configDefaults: {}, ar: wifi });
  const said = [];
  const after = await writeArPage(session, page, { wifi_mode: '2', wifi_join_name: encodeText('Made up'), wifi_join_pass: encodeText('made up one') },
    { log: (t) => said.push(t), id: 'wifi', name: 'Wi-Fi' });
  assert.deepEqual(wifi.sets, ['format: 1\nwifi_mode: 2\nwifi_join_name: =Made%20up\nwifi_join_pass: =made%20up%20one\n']);
  assert.deepEqual(said, ['Wi-Fi settings sent: wifi_mode: 2, wifi_join_name, wifi_join_pass']);
  assert.equal(after.again, 1);
  assert.equal(arItems(after).find((i) => i.key === 'wifi_join_pass').value, 'set');
});
