// The courses on a goggle (courses/goggles.js), against the simulated unit's updater and courses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_REQUEST, coursesSupported, deleteCourse, parseList, readCourse, readList, sendCourse } from '../courses/goggles.js';
import { bestLap, emptyCourse, formatCourse } from '../courses/course.js';
import { CoursesGoggle } from './courses-goggle.mjs';
import { openSimulatedDevice } from './sim.mjs';
import { getProfile } from '../devices/index.js';

const course = (name, n = 3) => ({ ...emptyCourse(), name, takeoff: { lat: 10, lon: 20 }, gates: Array.from({ length: n }, (_, i) => ({ lat: 10 + i / 10000, lon: 20, height: 10, heading: 0, size: 6, over: 0 })) });
const file = (name, best) => formatCourse(course(name), { now: 1796441912000 }).replace(/^(# recorded .*\n)/m, `$1${best ? `# best ${best}\n` : ''}`);
// a goggle with these courses; null: with none to give
async function goggle(files, opts = {}) {
  const courses = files && new CoursesGoggle(files, opts);
  const { session } = await openSimulatedDevice(getProfile('fpvos-vrx-pro'), { name: 'fpvOS updater', hardware: 'ASCENT_VRX_PRO',
    config: `format: 1\ncanopy_left_big: voltage\n${files ? 'pages: ar,courses\n' : ''}`, courses });
  return { session, courses };
}

test('an fpvOS with no courses to give is not asked for them', async () => {
  const { session } = await goggle(null);
  assert.equal(await coursesSupported(session), false);
});

test('the list, in parts, and one course of it', async () => {
  const files = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`course-${i + 1}`, file(`Loop ${i + 1}`, i === 4 && '41.200')]));
  const { session, courses } = await goggle(files, { now: 'course-5' });
  assert.equal(await coursesSupported(session), true);
  const { list, now } = await readList(session);
  assert.equal(list.length, 90); assert.equal(now, 'course-5');
  assert.deepEqual({ ...list[4], mark: '' }, { id: 'course-5', name: 'Loop 5', gates: 3, recorded: 1796441912, best: 41.2, mark: '' });
  assert.ok(courses.asked.includes('show: courses 2') && courses.asked.at(-1) === 'show: hud');
  const { course: c } = await readCourse(session, 'course-5');
  assert.equal(c.name, 'Loop 5'); assert.equal(bestLap(c), 41.2); assert.deepEqual(c.takeoff, { lat: 10, lon: 20 });
  await assert.rejects(readCourse(session, 'course-99'), /not on the goggles/);
});

test('what is no course in a list is left out', () => {
  assert.deepEqual(parseList('course.a: 3 5 0.000 0123abcd\nname.a: \ncourse.../b: 3 5 0 0123abcd\ncourse.c: 0 5 0 0123abcd\ncourse.d: 3 5 0 <b>\nname.e: E\nnow: zz\nx\n'),
    { list: [{ id: 'a', name: 'a', gates: 3, recorded: 5, best: 0, mark: '0123abcd' }], now: '' });
});

test('sent as a new one, over another, and deleted', async () => {
  const { session, courses } = await goggle({ 'course-3': file('Loop', '41.200') });
  let r = await sendCourse(session, course('Second', 4));
  assert.deepEqual([r.id, r.list.map((c) => c.name)], ['course-4', ['Loop', 'Second']]);
  r = await sendCourse(session, course('Loop two'), r.list[0]);
  assert.deepEqual([r.id, r.list[0].name, r.list[0].best], ['course-3', 'Loop two', 41.2]);
  const stale = r.list[0];
  r = await sendCourse(session, course('Loop two', 5), r.list[0]);
  assert.deepEqual([r.list[0].gates, r.list[0].best], [5, 0]);
  await assert.rejects(sendCourse(session, course('Loop two'), stale), /changed on the goggles/);
  await assert.rejects(deleteCourse(session, stale), /changed on the goggles/);
  assert.equal((await deleteCourse(session, r.list[0])).list.length, 1);
  courses.armed = true;
  await assert.rejects(sendCourse(session, course('Third')), /while the aircraft is armed/);
  assert.equal(Object.keys(courses.files).length, 1);
});

test('one too large is not sent; one kept wrongly is said', async () => {
  const { session, courses } = await goggle({});
  await assert.rejects(sendCourse(session, { ...course('Big', 32), markers: Array(16).fill(`# marker ${'1'.repeat(230)}`) }), /too large/);
  assert.deepEqual(courses.files, {}); assert.equal(MAX_REQUEST, 4000);
  const set = courses.set.bind(courses);
  courses.set = (t) => { const said = set(t); if (/save/.test(t)) courses.files['course-1'] = courses.files['course-1'].replace(' 10.0 ', ' 11.0 '); return said; };
  await assert.rejects(sendCourse(session, course('Odd')), /not what was sent/);
});
