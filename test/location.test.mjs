// The location a goggle gets after a flash: this computer's time zone and
// country, and SET_LOCATION's payload (the flash itself: fpvos.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ZONES, LINKS } from '../zones.js';
import { hostLocation, encodeLocation } from '../location.js';

const td = new TextDecoder();
const fields = (p) => [td.decode(p.subarray(0, 64)), td.decode(p.subarray(64, 128)), td.decode(p.subarray(128))]
  .map((s) => s.replace(/\0+$/, ''));

test('every tzdata zone and old name gives a TZ string the unit takes', () => {
  assert.ok(Object.keys(ZONES).length > 400);
  for (const zone of [...Object.keys(ZONES), ...Object.keys(LINKS)]) {
    const where = hostLocation({ zone });
    assert.ok(where.tz && where.zone, zone);
    assert.equal(encodeLocation(where).length, 136, zone);
  }
});

test('zones, old names and countries', () => {
  assert.deepEqual(hostLocation({ zone: 'Europe/Paris' }), { zone: 'Europe/Paris', country: 'FR', tz: 'CET-1CEST,M3.5.0,M10.5.0/3' });
  assert.deepEqual(hostLocation({ zone: 'Asia/Calcutta' }), { zone: 'Asia/Kolkata', country: 'IN', tz: 'IST-5:30' });
  assert.deepEqual(hostLocation({ zone: 'US/Pacific' }), { zone: 'America/Los_Angeles', country: 'US', tz: 'PST8PDT,M3.2.0,M11.1.0' });
  assert.deepEqual(hostLocation({ zone: 'Australia/Sydney' }).country, 'AU');
  assert.deepEqual(hostLocation({ zone: 'UTC' }), { zone: 'Etc/UTC', country: '', tz: 'UTC0' });
  // not in tzdata: the offset now, no country
  const at = (minutesEast) => ({ getTimezoneOffset: () => -minutesEast });
  assert.deepEqual(hostLocation({ zone: 'Mars/Olympus', now: at(330) }), { zone: 'Mars/Olympus', country: '', tz: '<+0530>-5:30' });
  assert.equal(hostLocation({ zone: '', now: at(-180) }).tz, '<-03>3');
  assert.equal(hostLocation({ zone: '', now: at(0) }).tz, 'UTC0');
  assert.equal(hostLocation({ zone: 'bad zone; x', now: at(60) }).zone, '');
});

test('SET_LOCATION payload: fields NUL-padded, nothing a shell would see', () => {
  const p = encodeLocation({ tz: 'CET-1CEST,M3.5.0,M10.5.0/3', zone: 'Europe/Paris', country: 'FR' });
  assert.deepEqual(fields(p), ['CET-1CEST,M3.5.0,M10.5.0/3', 'Europe/Paris', 'FR']);
  assert.throws(() => encodeLocation({ tz: "UTC0'" }));
  assert.throws(() => encodeLocation({ tz: 'UTC0', zone: 'a b' }));
  assert.throws(() => encodeLocation({ tz: 'UTC0', country: 'FRA' }));
  assert.throws(() => encodeLocation({ tz: 'X'.repeat(64) }));
});

test('SET_LOCATION from Sync time: one more byte, the force flag; a flash sends none', () => {
  const where = { tz: 'CET-1CEST,M3.5.0,M10.5.0/3', zone: 'Europe/Paris', country: 'FR' };
  assert.equal(encodeLocation(where).length, 136);
  const p = encodeLocation(where, { force: true });
  assert.equal(p.length, 137);
  assert.equal(p[136], 1);
  assert.deepEqual(fields(p.subarray(0, 136)), ['CET-1CEST,M3.5.0,M10.5.0/3', 'Europe/Paris', 'FR']);
});

test('Sync time: the zone forced; an older fpvOS that refuses the flag gets it unforced', async () => {
  const { syncClock } = await import('../stages/location.js');
  const { CMD } = await import('../transports/ascent.js');
  const where = { tz: 'CET-1CEST,M3.5.0,M10.5.0/3', zone: 'Europe/Paris', country: 'FR' };
  const goggle = (old) => {
    const sent = [];
    return { sent, async request(cmd, payload) {
      sent.push([cmd, payload.length]);
      const p = new Uint8Array(68), v = new DataView(p.buffer);
      const refuse = cmd === CMD.SET_LOCATION && old && payload.length !== 136;
      v.setInt32(0, refuse ? -1 : 0, true);
      p.set(new TextEncoder().encode(refuse ? 'invalid location' : 'OK'), 4);
      return { payload: p };
    } };
  };
  const now = () => 1795000000123;
  const fresh = goggle(false), logs = [];
  const r = await syncClock(fresh, { where, force: true, now, log: (m, l = 'info') => logs.push(`${l} ${m}`) });
  assert.deepEqual(fresh.sent, [[CMD.SET_LOCATION, 137], [CMD.SET_TIME, 8]]);
  assert.ok(r.forced && r.location === where && r.time);
  assert.ok(logs.some((l) => /^info gave .*Europe\/Paris.*in place of its own/.test(l)), logs.join('\n'));
  const old = goggle(true), oldLogs = [];
  const o = await syncClock(old, { where, force: true, now, log: (m, l = 'info') => oldLogs.push(`${l} ${m}`) });
  assert.deepEqual(old.sent, [[CMD.SET_LOCATION, 137], [CMD.SET_LOCATION, 136], [CMD.SET_TIME, 8]]);
  assert.ok(!o.forced && o.location === where && o.time);
  assert.ok(oldLogs.some((l) => /^warn .*next start.*update it/.test(l)), oldLogs.join('\n'));
  // a flash's: unforced, sent once
  const flash = goggle(true);
  assert.ok(!(await syncClock(flash, { where, now })).forced);
  assert.deepEqual(flash.sent, [[CMD.SET_LOCATION, 136], [CMD.SET_TIME, 8]]);
});

test('SET_TIME payload: milliseconds since 1970, little-endian', async () => {
  const { encodeTime } = await import('../stages/location.js');
  const p = encodeTime(1795000000123);
  assert.equal(p.length, 8);
  assert.equal(new DataView(p.buffer).getBigUint64(0, true), 1795000000123n);
});
