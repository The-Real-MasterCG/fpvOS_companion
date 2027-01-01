// AR's settings on a goggle that has AR (fpvOS on the VRX Pro): the page is
// drawn from what the goggle says of them, so a setting added there needs
// nothing here. kestrel-gnd describes them (hud/ar_settings.hpp has every
// line's meaning), keeps them and checks each change again.
//
// They go the HUD layout's way (hud-config.js), through the same two commands.
// The usual reply only names the page ("pages: ar"): a reply holds 4000
// bytes. "show: ar 1" sent with SET_CONFIG has GET_CONFIG answer the page's first
// part, headed "page: ar 1 3" (part, of how many), and "show: hud" its usual
// reply again. A goggle that does not name the page has none of it, and is
// never asked.
//
// No browser APIs: the page (app.js) and the Node tests share this file.
import { FORMAT, exchangeConfig, endShow } from './hud-config.js';
import { CMD } from './transports/ascent.js';

export const AR_PAGE = 'ar';
export const arSupported = (config) => !!config?.pages?.includes(AR_PAGE);

const KINDS = ['number', 'choice', 'switch', 'action'];
// "0=Auto|1=Camera" as [{ value, label }]
const words = (text) => (text ?? '').split('|').map((s) => {
  const at = s.indexOf('=');
  return at < 0 ? null : { value: s.slice(0, at).trim(), label: s.slice(at + 1).trim() };
}).filter(Boolean);

// The page's text: { groups: [{ id, title, about, badge, facts: [{ value: name, label: what }], items }] },
// each group's items in the goggle's order: { key, kind, label, help, unit, value, def, range, choices,
// special, custom, confirm, restart, fold (the heading it is folded away under, or '') }. What this page does not know (a newer goggle's kind of
// setting), or cannot draw, is left out.
export function parseArPage(text) {
  const said = new Map(), order = [];
  for (const raw of text.split('\n')) {
    const at = raw.indexOf(':');
    if (at < 1 || raw.startsWith('#')) continue;
    const key = raw.slice(0, at).trim();
    if (said.has(key)) continue;
    said.set(key, raw.slice(at + 1).trim());
    order.push(key);
  }
  const groups = [], byId = new Map();
  for (const line of order) {
    if (line.startsWith('group.')) {
      const id = line.slice(6);
      const g = { id, title: said.get(line), about: said.get(`about.${id}`) ?? '', badge: said.get(`badge.${id}`) ?? '',
        facts: words(said.get(`facts.${id}`)), items: [] };
      groups.push(g); byId.set(id, g);
    } else if (line.startsWith('item.')) {
      const key = line.slice(5);
      const [group, kind] = said.get(line).split(/\s+/);
      if (!byId.has(group) || !KINDS.includes(kind) || !said.has(key)) continue;
      const as = said.get(`as.${key}`);   // what is not said of it is as said of that one
      const of = (what) => said.get(`${what}.${key}`) ?? (as ? said.get(`${what}.${as}`) : undefined);
      const item = { key, kind, label: of('label') || key, help: of('help') ?? '', unit: of('unit') ?? '', value: said.get(key), def: of('default'),
        range: null, choices: words(of('choices')), special: words(of('special')), custom: words(of('custom'))[0] ?? null,
        confirm: of('confirm') ?? '', restart: of('when') === 'restart', fold: of('fold') ?? '' };
      if (kind === 'number') {
        const [min, max, step] = (of('range') ?? '').split(',').map(Number);
        if (![min, max, step].every(Number.isInteger) || step <= 0 || min >= max) continue;
        item.range = { min, max, step };
      }
      if (kind === 'choice' && !item.choices.length) continue;
      if (kind !== 'action' && item.def == null) continue;
      byId.get(group).items.push(item);
    }
  }
  return { groups };
}

export const arItems = (page) => page.groups.flatMap((g) => g.items).filter((i) => i.kind !== 'action');
export const arValues = (page) => Object.fromEntries(arItems(page).map((i) => [i.key, i.value]));

const isWord = (item, value) => [...item.special, ...item.choices].some((c) => c.value === value);
const inRange = ({ range }, value) => !!range && /^-?\d{1,4}$/.test(value) && Number(value) >= range.min && Number(value) <= range.max
  && (Number(value) - range.min) % range.step === 0;
// Whether the goggle takes it, by what it said of it.
export const arTakes = (item, value) => (item.kind === 'switch' ? value === 'on' || value === 'off' : isWord(item, value) || inRange(item, value));

// A value in words: "M10 (60 ms)", "120 m", "On".
export function arLabel(item, value) {
  if (item.kind === 'switch') return value === 'on' ? 'On' : 'Off';
  const word = [...item.special, ...item.choices].find((c) => c.value === value);
  if (word) return word.label;
  if (item.unit === 'degrees' && Math.abs(value) === 1) return `${value} degree`;
  return item.unit === '%' ? `${value}%` : `${value}${item.unit ? ` ${item.unit}` : ''}`;
}

// SET_CONFIG's text for what differs in `draft`: one back at its default goes as
// "default", so the goggle keeps only what the pilot chose. Empty: nothing to send.
export function formatArChanges(page, draft) {
  const lines = [];
  for (const item of arItems(page)) {
    const value = draft[item.key];
    if (value == null || value === item.value) continue;
    if (!arTakes(item, value)) throw new Error(`${item.label} does not take ${value}`);
    lines.push(`${item.key}: ${value === item.def ? 'default' : value}`);
  }
  return lines.length ? `format: ${FORMAT}\n${lines.join('\n')}\n` : '';
}

// An air unit's address is not for the log (a report has it).
export const withoutAddress = (text) => text.replace(/quad\.[0-9A-F]+/g, 'quad');

export async function readArPage(session) {
  let text = '';
  try {
    for (let part = 1, of = 1; part <= of; part++) {
      await exchangeConfig(session, CMD.SET_CONFIG, `show: ${AR_PAGE} ${part}\n`);
      const got = await exchangeConfig(session, CMD.GET_CONFIG);
      const head = new RegExp(`^format: (\\d+)\\npage: ${AR_PAGE} (\\d+) (\\d+)\\n`).exec(got);
      if (head && Number(head[1]) !== FORMAT) throw new Error(`This goggle's settings are in a newer format (${head[1]}): update this page.`);
      if (!head || Number(head[2]) !== part || Number(head[3]) > 99) throw new Error('The goggle did not send its AR settings whole: read them again.');
      of = Number(head[3]);
      text += got.slice(head[0].length);
    }
  } finally {
    // (it goes back by itself in a few seconds if this is lost)
    await endShow(session).catch(() => {});
  }
  const page = parseArPage(text);
  if (!page.groups.length) throw new Error('The goggle sent no AR settings.');
  return page;
}

// Sends the changes; resolves with the page as the goggle has it now.
export async function writeArPage(session, page, draft, { log = () => {} } = {}) {
  const text = formatArChanges(page, draft);
  if (text) {
    await exchangeConfig(session, CMD.SET_CONFIG, text);
    log(`AR settings sent: ${withoutAddress(text.trim().split('\n').slice(1).join(', '))}`);
  }
  return readArPage(session);
}
// Does an action ("Learn again"); the same.
export async function doArAction(session, item, { log = () => {} } = {}) {
  await exchangeConfig(session, CMD.SET_CONFIG, `format: ${FORMAT}\n${item.key}: go\n`);
  log(`AR: ${item.label} done`);
  return readArPage(session);
}
