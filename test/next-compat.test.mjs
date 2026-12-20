// What kestrel-gnd `next` (dc793f67, fpvOS 2026.12.alpha8) says and records,
// kept as it said it: the page reads these, so a change on either side that
// breaks the other fails here.
//   fixtures/next/get-config.txt       ui/remote_config.cpp snapshot(), built
//                                      from next's sources: what GET_CONFIG answers
//   fixtures/next/recording-header.json the meta track's header of a P1 Nano
//                                      VRX recording (its settings text left out)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SIDES, SPOTS, FIELDS, DEFAULTS, spotKey, parseConfig, formatChanges, choicesFor } from '../hud-config.js';
import { headerFacts } from '../export/meta.js';
import { softStart, REFRESH_S, KEY_NEAR_S, frameRate } from '../export/pipeline.js';

const fixture = (name) => readFile(new URL(`./fixtures/next/${name}`, import.meta.url), 'utf8');

test('next\'s GET_CONFIG answer: every spot, every field and every default is the page\'s', async () => {
  const text = await fixture('get-config.txt');
  assert.ok(text.length <= 4000, 'the updater reads 4000 bytes of it at most (receiver.c)');
  const c = parseConfig(text);
  const keys = SIDES.flatMap((side) => SPOTS.map((s) => spotKey(side, s.id)));
  assert.deepEqual(Object.keys(c.values).sort(), [...keys].sort());
  for (const side of SIDES) for (const s of SPOTS) assert.equal(c.values[spotKey(side, s.id)], DEFAULTS[side][s.id], spotKey(side, s.id));
  // the receiver's fields, by kind, are the ones the page has names for, and no others
  for (const kind of ['figure', 'track', 'row']) {
    const ours = Object.entries(FIELDS).filter(([, f]) => f.kind === kind).map(([id]) => id).sort();
    assert.deepEqual([...c.fields[kind]].sort(), ours, kind);
    assert.ok(choicesFor(kind, c.fields).every((o) => o.label && !/^[a-z_0-9]+$/.test(o.label) || o.id === 'none' || FIELDS[o.id]), kind);
  }
  // a change is sent as next's Watcher takes it: format first, key: value, a line each
  assert.equal(formatChanges(c.values, { ...c.values, canopy_left_small2: 'altitude' }), 'format: 1\ncanopy_left_small2: altitude\n');
});

test('a next recording\'s header reads as facts, none of them an object', async () => {
  const h = JSON.parse(await fixture('recording-header.json'));
  assert.equal(h.format, 'fpvos.recording');
  const facts = headerFacts(h);
  for (const [k, v] of facts) assert.ok(typeof v === 'string' && !/\[object|\d\.\d{4,}/.test(v), `${k}: ${v}`);
  const of = (k) => facts.find(([name]) => name === k)?.[1];
  assert.match(of('HUD'), /style canopy/);
  assert.match(of('HUD layout'), /left big voltage/);
  assert.doesNotMatch(of('HUD layout'), /none/);
  assert.equal(of('IMU'), 'camera · 993.9 Hz');
  assert.match(of('Receiver'), /AR9311/);
});

// The index a receiver's recording has: `count` pictures at 60 a second, a key picture every `gop`.
const recording = (count, gop) => ({
  count, timescale: 90000, durationUs: count * 1e6 / 60,
  samples: Array.from({ length: count }, (_, i) => ({ dts: i * 1500, duration: 1500, key: gop ? i % gop === 0 : i === 0 })),
});

test('the software decoder starts at the key picture when the recording has them along it', () => {
  // an AR9311 receiver (one a second) and a VRX Pro (every two): a start
  // between two key pictures is never healed, whatever the preview's refresh
  for (const gop of [60, 120]) {
    const rec = recording(1200, gop);
    for (const target of [1, 59, 61, 119, 121, 179, 600, 1199]) {
      for (const seconds of [1, REFRESH_S]) assert.equal(softStart(rec, target, seconds), target - target % gop, `gop ${gop}, picture ${target}`);
    }
  }
  // one key picture, then intra refresh: not from minutes earlier
  const refresh = recording(36000, 0), fps = frameRate(refresh);
  assert.equal(softStart(refresh, 20000), 20000 - Math.ceil(REFRESH_S * fps));
  assert.equal(softStart(refresh, 20000, 1), 20000 - Math.ceil(fps));
  assert.equal(softStart(refresh, Math.ceil(KEY_NEAR_S * fps)), 0);
});
