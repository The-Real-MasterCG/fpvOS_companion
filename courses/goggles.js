// The courses kept on a goggle (fpvOS on the Ascent VRX Pro), over the HUD layout's two commands
// (hud-config.js). kestrel-gnd keeps them and checks each one again (hud/ar_courses_page.hpp has what
// it says and takes). A goggle that does not name the page "courses" has none of it, and is not asked.
//
// Its list says nothing of where a course is; a course's file does, and is read only when asked for.
// Nothing here goes to the page's log but names of what was done: no place, no course's text.
//
// No browser APIs: the page and the Node tests share this file.
import { exchangeConfig, endShow, readHudConfig } from '../hud-config.js';
import { CMD } from '../transports/ascent.js';
import { formatCourse, identityText, parseCourse } from './course.js';

export const PAGE = 'courses';
export const MAX_REQUEST = 4000;   // what the updater takes (fpvOS receiver.c)
const ID = /^[A-Za-z0-9_-]{1,48}$/, MARK = /^[0-9a-f]{8}$/;

export const coursesSupported = async (session) => (await readHudConfig(session)).pages.includes(PAGE);

// A page of the goggle's, whole: its parts one after another.
export async function readPage(session, id) {
  let text = '';
  try {
    for (let part = 1, of = 1; part <= of; part++) {
      await exchangeConfig(session, CMD.SET_CONFIG, `show: ${id} ${part}\n`);
      const got = await exchangeConfig(session, CMD.GET_CONFIG);
      const [format, head, ...rest] = got.split('\n');
      const m = /^page: (\S+) (\d+) (\d+)$/.exec(head ?? '');
      if (format !== 'format: 1' || !m || m[1] !== id || Number(m[2]) !== part || Number(m[3]) > 99) throw new Error('The goggles did not send it whole: try again.');
      of = Number(m[3]);
      text += rest.join('\n');
    }
  } finally {
    await endShow(session).catch(() => {});   // (it goes back by itself in a few seconds if this is lost)
  }
  return text;
}

// { list: [{ id, name, gates, recorded, best, mark }], now: the id of the one chosen to race, or '' }
export function parseList(text) {
  const byId = new Map();
  let now = '';
  for (const line of text.split('\n')) {
    const m = /^(course|name)\.(\S+): ?(.*)$/.exec(line), n = /^now: (\S+)$/.exec(line);
    if (n) now = n[1];
    if (!m || !ID.test(m[2])) continue;
    if (m[1] === 'course') {
      const [gates, recorded, best, mark] = m[3].split(' ');
      if (!(Number(gates) > 0) || !MARK.test(mark ?? '')) continue;
      byId.set(m[2], { id: m[2], name: m[2], gates: Number(gates), recorded: Number(recorded) || 0, best: Number(best) || 0, mark });
    } else if (byId.has(m[2]) && m[3].trim()) byId.get(m[2]).name = m[3].trim().slice(0, 40);
  }
  return { list: [...byId.values()], now: byId.has(now) ? now : '' };
}

export const readList = async (session) => parseList(await readPage(session, PAGE));
// parseCourse()'s answer: the file came from the goggles, but may have come to them from anyone.
export const readCourse = async (session, id) => parseCourse(await readPage(session, `${PAGE}/${id}`));

const change = (session, text) => exchangeConfig(session, CMD.SET_CONFIG, text);

// Sends a course: over `over` (one of the list's), or as a new one. Read back, and compared gate by
// gate. Resolves with { list, now, id }.
export async function sendCourse(session, course, over = null) {
  const text = `${PAGE}: save ${over ? `${over.id} ${over.mark}` : 'new'}\n${formatCourse(course)}`;
  if (text.length > MAX_REQUEST) throw new Error('This course is too large to send: it has more printed markers than fit.');
  const before = over ? null : new Set((await readList(session)).list.map((c) => c.id));
  await change(session, text);
  const after = await readList(session);
  const id = over ? over.id : after.list.find((c) => !before.has(c.id))?.id;
  if (!id) throw new Error('The goggles took it, but do not list it: read the list again.');
  const kept = await readCourse(session, id);
  if (identityText(kept.course.gates) !== identityText(course.gates)) throw new Error('What the goggles kept is not what was sent: read the list again.');
  return { ...after, id };
}

export async function deleteCourse(session, { id, mark }) {
  await change(session, `${PAGE}: delete ${id} ${mark}\n`);
  return readList(session);
}
