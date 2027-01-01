// Course files against the goggles' own code: what the Course Builder writes, load_course reads as
// the same gates, and what the goggles write, the page reads. Needs a kestrel-gnd checkout and a
// C++ compiler, so it is run by hand, not by the deploy:
//   KESTREL_GND=~/kestrel-gnd node test/courses-goggle-check.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { MAX_GATES, bestLap, emptyCourse, formatCourse, formatShape, highest, identityText, lowest, middle, parseCourse, place, transform } from '../courses/course.js';
import { coursesSupported, deleteCourse, readCourse, readList, sendCourse } from '../courses/goggles.js';
import { CMD } from '../transports/ascent.js';

const src = process.env.KESTREL_GND;
if (!src) { console.error('Set KESTREL_GND to a kestrel-gnd checkout.'); process.exit(2); }
const dir = mkdtempSync(join(tmpdir(), 'courses-goggle-')), bin = join(dir, 'goggle'), at = (f) => join(dir, f);
try {
  execFileSync(process.env.CXX ?? 'c++', ['-std=c++17', '-O1', '-I', src, fileURLToPath(new URL('fixtures/courses-goggle.cpp', import.meta.url)),
    ...(process.env.KESTREL_SOURCES ?? 'ar/course.cpp ar/library.cpp').split(' ').map((f) => join(src, f)), '-o', bin], { stdio: 'inherit' });
  const run = (...a) => execFileSync(bin, a, { encoding: 'utf8' });
  const read = (file) => { const [head, ...rest] = run('read', file).trim().split('\n'); return { count: Number(head.split(' ')[0]), markers: Number(head.split(' ')[1]), gates: rest.map((l) => l.split(' ').map(Number)) }; };
  const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} against ${b}`);

  // made-up places all over the world, the date line and the poles' side too
  let seed = 7;
  const rnd = (lo, hi) => { seed = (seed * 48271) % 2147483647; return lo + (hi - lo) * seed / 2147483647; };
  let gates = 0;
  for (let n = 0; n < 400; n++) {
    const from = n === 0 ? { lat: 10, lon: 179.9999 } : { lat: rnd(-75, 75), lon: rnd(-180, 180) };
    const c = { ...emptyCourse(), name: `Test ${n} # 1 2 3 4`, preset: n % 2 ? 'wing' : 'quad', takeoff: from };
    for (let i = 0, k = 1 + Math.floor(rnd(0, MAX_GATES - 0.01)); i < k; i++) {
      const size = Math.round(rnd(2, 30) * 2) / 2, tie = i % 5 === 0;
      c.gates.push({ ...place(from, { x: rnd(-600, 600), y: rnd(-600, 600) }), height: tie ? Math.floor(rnd(20, 90)) + 0.25 : rnd(lowest(size), highest(size)), heading: tie ? 359.96 : rnd(0, 360), size, over: i % 7 === 0 ? rnd(3, 40) : 0 });
    }
    const text = formatCourse(c);
    writeFileSync(at('course-1.txt'), text);
    const got = read(at('course-1.txt'));
    assert.equal(got.count, c.gates.length);
    got.gates.forEach((g, i) => {
      const w = c.gates[i];
      near(g[0], w.lat, 1e-8, 'latitude'); near(g[1], w.lon, 1e-8, 'longitude'); near(g[2], w.height, 0.0501, 'height');
      near(Math.abs(((g[3] - w.heading + 540) % 360) - 180), 0, 0.0501, 'heading'); near(g[4], w.size, 0.0501, 'size'); near(g[5], w.over, 0.00501, 'over the ground');
      gates++;
    });
    // written again by the goggles: gate for gate the same characters, so the same course code
    run('again', at('course-1.txt'), at('again.txt'));
    const lines = (t) => t.split('\n').filter((l) => l && l[0] !== '#');
    assert.deepEqual(lines(readFileSync(at('again.txt'), 'utf8')), lines(text));
    assert.equal(identityText(parseCourse(readFileSync(at('again.txt'), 'utf8')).course.gates), identityText(c.gates));
  }
  console.log(`ok  400 courses, ${gates} gates: load_course reads what was placed; saved again, the same characters`);

  // a lap flown on it: the goggles keep the name and the best, and the page finds the best with those gates
  const c = { ...emptyCourse(), name: 'Meadow loop', takeoff: { lat: 10, lon: 20 }, gates: [0, 1, 2].map((i) => ({ ...place({ lat: 10, lon: 20 }, { x: 40 * i, y: 30 * (i % 2) }), height: 10, heading: 90 * i, size: 6, over: 0 })) };
  writeFileSync(at('course-1.txt'), formatCourse(c));
  const [id, name, count, best] = run('best', dir, 'course-1', '23.456').trim().split('\n').find((l) => l.startsWith('course-1|')).split('|');
  assert.deepEqual([id, name, count, best], ['course-1', 'Meadow loop', '3', '23.456']);
  const back = parseCourse(readFileSync(at('course-1.txt'), 'utf8')).course;
  assert.equal(bestLap(back), 23.456);
  assert.equal(bestLap({ ...back, gates: back.gates.map((g, i) => (i ? g : { ...g, height: 12 })) }), 0);
  console.log('ok  its name and its best lap, both ways');

  // a printed marker's line survives the page
  const marker = '# marker 4 0.4000 10.00000000 20.00000000 0.500 1.000000 0.000000 0.000000 0.000000';
  writeFileSync(at('marked.txt'), `# name X\n${marker}\n10 20 5 0 6\n`);
  writeFileSync(at('marked.txt'), formatCourse(parseCourse(readFileSync(at('marked.txt'), 'utf8')).course));
  assert.equal(read(at('marked.txt')).markers, 1);
  // a shape is a course file too, laid out about 0, 0, and put back it is the course again
  writeFileSync(at('shape.txt'), formatShape(c));
  assert.equal(read(at('shape.txt')).count, 3);
  const s = parseCourse(readFileSync(at('shape.txt'), 'utf8')), put = transform(s.course, { from: { lat: 0, lon: 0 }, to: middle(c.gates), turn: c.gates[0].heading });
  put.gates.forEach((g, i) => { near(g.lat, c.gates[i].lat, 1e-7, 'latitude'); near(g.lon, c.gates[i].lon, 1e-7, 'longitude'); });
  console.log('ok  markers kept; a shape loads, and put back it is the course again');

  // Over USB: the page's own code, against the goggles' own watcher; the updater between them played here,
  // with its limits (fpvOS receiver.c): 4000 bytes, printable ASCII, 63 characters of a refusal.
  if (existsSync(join(src, 'hud/ar_courses_page.cpp'))) {
    const watcher = join(dir, 'watcher');
    // (Linux's two-argument call, for a Mac's compiler)
    writeFileSync(at('mac.h'), '#include <pthread.h>\ninline int pthread_setname_np(pthread_t, const char* n) { return pthread_setname_np(n); }\n');
    execFileSync(process.env.CXX ?? 'c++', ['-std=c++20', '-O1', ...(process.platform === 'darwin' ? ['-include', at('mac.h')] : []), '-I', src, fileURLToPath(new URL('fixtures/courses-watcher.cpp', import.meta.url)),
      ...['ui/remote_config.cpp', 'ui/canopy_slots.cpp', 'base/settings.cpp', 'hud/ar_courses_page.cpp', 'ar/course.cpp', 'ar/library.cpp'].map((f) => join(src, f)), '-o', watcher], { stdio: 'inherit' });
    const over = join(dir, 'usb');
    execFileSync('mkdir', ['-p', over]); writeFileSync(join(over, 'conf'), '');
    const p = spawn(watcher, [over], { stdio: ['pipe', 'ignore', 'pipe'] });
    // answered by a whole line: one can arrive in two pieces
    const lines = createInterface({ input: p.stderr }); let answered = null;
    lines.on('line', (l) => { if (l === 'done') answered?.(); });
    const step = (line) => new Promise((r) => { answered = r; p.stdin.write(`${line}\n`); });
    const rc = (f) => join(over, 'rc', f), bytes = (status, text) => { const b = Buffer.alloc(4 + Buffer.byteLength(text)); b.writeInt32LE(status); b.write(text, 4); return { payload: new Uint8Array(b) }; };
    const sent = [];
    const session = { async request(cmd, payload) {
      if (cmd === CMD.GET_CONFIG) { const t = readFileSync(rc('current'), 'utf8'); assert.ok(t.length <= 4000); return bytes(0, t); }
      assert.equal(cmd, CMD.SET_CONFIG);
      const text = Buffer.from(payload).toString('latin1');
      assert.ok(text.length <= 4000 && /^[\n\t\x20-\x7e]+$/.test(text));
      sent.push(text.length);
      writeFileSync(rc('set.new'), text); renameSync(rc('set.new'), rc('set'));
      await step('look');
      const said = readFileSync(rc('result'), 'utf8').trim();
      return said === 'ok' ? bytes(0, 'OK') : bytes(-1, said.replace(/^error: /, '').slice(0, 63));
    } };
    try {
      await step('look');
      assert.equal(await coursesSupported(session), true);
      assert.deepEqual(await readList(session), { list: [], now: '' });
      for (let n = 0; n < 60; n++) {
        const at0 = { lat: rnd(-75, 75), lon: rnd(-179, 179) };
        const mk = n % 3 ? [] : Array.from({ length: 16 }, (_, i) => `# marker ${i} 0.2000 ${at0.lat.toFixed(8)} ${at0.lon.toFixed(8)} 0.500 0.707107 0.000000 0.707107 0.000000`);
        const big = { ...emptyCourse(), name: `Sent ${n}`, preset: 'wing', takeoff: at0, markers: mk, gates: Array.from({ length: n % 2 ? MAX_GATES : 3 }, (_, i) => ({ ...place(at0, { x: rnd(-600, 600), y: rnd(-600, 600) }), height: rnd(20, 90), heading: i % 5 ? rnd(0, 360) : 359.96, size: Math.round(rnd(4, 60)) / 2, over: i % 2 ? rnd(3, 40) : 0 })) };
        const r = await sendCourse(session, big);   // (reads it back and compares)
        assert.equal(r.id, `course-${n + 1}`);
        const back = (await readCourse(session, r.id)).course;
        assert.deepEqual([back.name, back.preset === 'quad', back.markers.length], [big.name, false, mk.length]);
        near(back.takeoff.lat, at0.lat, 1e-8, 'take-off');
      }
      let { list } = await readList(session);
      assert.equal(list.length, 60);
      console.log(`ok  over USB: 60 courses sent, each read back the same; ${Math.max(...sent)} bytes the largest message, of 4000`);
      // a best lap flown since the list was read: left alone; read again, and replaced
      run('best', join(over, 'courses'), 'course-2', '33.250');
      const c2 = { ...c, name: 'Meadow loop' };
      await assert.rejects(sendCourse(session, c2, list[1]), /changed on the goggles/);
      await assert.rejects(deleteCourse(session, list[1]), /changed on the goggles/);
      ({ list } = await readList(session));
      assert.equal(list[1].best, 33.25);
      const own = (await readCourse(session, 'course-2')).course;
      assert.equal(own.name, 'Sent 1'); assert.ok(own.takeoff); assert.equal(bestLap(own), 33.25);
      ({ list } = await sendCourse(session, { ...own, name: 'Renamed' }, list[1]));
      assert.deepEqual([list[1].name, list[1].best], ['Renamed', 33.25]);
      ({ list } = await sendCourse(session, c2, list[1]));
      assert.deepEqual([list[1].name, list[1].best, list[1].gates], ['Meadow loop', 0, 3]);
      console.log('ok  a best lap stays with its gates, its take-off and class too; what changed since is left alone');
      await step('armed');
      await assert.rejects(sendCourse(session, c2), /armed/); await assert.rejects(deleteCourse(session, list[0]), /armed/);
      assert.equal((await readList(session)).list.length, 60);
      await step('disarmed');
      assert.equal((await deleteCourse(session, list[0])).list.length, 59);
      await assert.rejects(readCourse(session, 'course-1'), /not on the goggles/);
      console.log('ok  armed: read, not changed; deleted once disarmed');
    } finally { p.kill(); }
  } else console.log('--  this kestrel-gnd takes no courses over USB');
} finally { rmSync(dir, { recursive: true, force: true }); }
