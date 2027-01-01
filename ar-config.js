// The settings a goggle describes itself, a page of them each: AR's (fpvOS on the VRX Pro) and
// Wi-Fi's (hud/wifi_page.hpp there, which has the two kinds of text). The page is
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
export const WIFI_PAGE = 'wifi';
export const pageSupported = (config, id) => !!config?.pages?.includes(id);
export const arSupported = (config) => pageSupported(config, AR_PAGE);

const KINDS = ['number', 'choice', 'switch', 'action', 'text', 'secret'];
// "0=Auto|1=Camera" as [{ value, label }]
const words = (text) => (text ?? '').split('|').map((s) => {
  const at = s.indexOf('=');
  return at < 0 ? null : { value: s.slice(0, at).trim(), label: s.slice(at + 1).trim() };
}).filter(Boolean);

// "game.worlds.world=2,3": of use only while that item has one of these values. null: always.
const shownWhen = (text) => {
  const at = (text ?? '').indexOf('=');
  return at < 1 ? null : { key: text.slice(0, at).trim(), values: text.slice(at + 1).split(',').map((v) => v.trim()) };
};
// Whether an item is to be shown, with the values as they are chosen now. One that goes by an item the page does not have is.
export const arShown = (item, values) => !item.shown || values[item.shown.key] == null || item.shown.values.includes(values[item.shown.key]);

// The page's text: { groups: [{ id, title, part, about, badge, facts: [{ value: name, label: what }], items }] },
// (part: the heading the group is shown under with the others that say the same - AR's "AR engine", "Each game" - or ''),
// each group's items in the goggle's order: { key, kind, label, help, unit, value, def, range, choices,
// special, custom, confirm, restart, fold (the heading it is folded away under, or ''),
// shown (the item and the values of it that this one is shown for, or null) }. What this page does not know (a newer goggle's kind of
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
      const g = { id, title: said.get(line), part: said.get(`part.${id}`) ?? '', about: said.get(`about.${id}`) ?? '', badge: said.get(`badge.${id}`) ?? '',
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
        confirm: of('confirm') ?? '', restart: of('when') === 'restart', fold: of('fold') ?? '', shown: shownWhen(of('shown')) };
      if (kind === 'number') {
        const [min, max, step] = (of('range') ?? '').split(',').map(Number);
        if (![min, max, step].every(Number.isInteger) || step <= 0 || min >= max) continue;
        item.range = { min, max, step };
      }
      if (kind === 'choice' && !item.choices.length) continue;
      if (kind === 'text' || kind === 'secret') {
        const [min, max] = (of('length') ?? '').split(',').map(Number);
        if (![min, max].every(Number.isInteger) || max < 1 || min > max) continue;
        item.length = { min, max };
      }
      if (kind !== 'action' && item.def == null) continue;
      byId.get(group).items.push(item);
    }
  }
  const again = Number(said.get('again'));   // something is under way there: worth reading again in so many seconds
  return { groups, again: again >= 1 && again <= 60 ? again : 0 };
}

// The groups in the goggle's order, those of one part together under its heading: [{ part, groups }]
// ('' for the ones that name none). A part named again later is shown where it was first.
export function arParts(page) {
  const parts = [];
  for (const g of page.groups) {
    let p = parts.find((x) => x.part === g.part);
    if (!p) parts.push(p = { part: g.part, groups: [] });
    p.groups.push(g);
  }
  return parts;
}
// A game's own options ("game.<mod id>"): the goggle makes them from the game's mod, the pilot's mods too.
export const isGameGroup = (g) => g.id.startsWith('game.');

export const arItems = (page) => page.groups.flatMap((g) => g.items).filter((i) => i.kind !== 'action');
export const arValues = (page) => Object.fromEntries(arItems(page).map((i) => [i.key, i.value]));

const isWord = (item, value) => [...item.special, ...item.choices].some((c) => c.value === value);
const inRange = ({ range }, value) => !!range && /^-?\d{1,4}$/.test(value) && Number(value) >= range.min && Number(value) <= range.max
  && (Number(value) - range.min) % range.step === 0;
// Whether the goggle takes it, by what it said of it.
// A text's value, as it goes over the wire: "=" and the text, all but letters, digits and -._ as %XX.
// A secret's is only "set" or "none" when the goggle says it: what it is stays there.
export const encodeText = (text) => `=${[...new TextEncoder().encode(text)].map((b) => {
  const c = String.fromCharCode(b);
  return /[A-Za-z0-9._-]/.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
}).join('')}`;
export function decodeText(value) {
  try { return value.startsWith('=') ? decodeURIComponent(value.slice(1)) : ''; } catch { return ''; }
}
const isText = (item) => item.kind === 'text' || item.kind === 'secret';
// What is wrong with it, in words that do not say it ('': nothing).
export function textProblem(item, value) {
  if (!isText(item) || !value.startsWith('=') || value === '=') return '';
  const text = decodeText(value), bytes = new TextEncoder().encode(text).length;
  // (pasted where a public key goes: it must not leave this page)
  if (/PRIVATE KEY/.test(text)) return 'That is a private key. Paste the line from the .pub file';
  if (item.kind === 'secret' && !/^[ -~]*$/.test(text)) return 'Plain letters, digits and signs only';
  if (/[\u0000-\u001f\u007f]/.test(text)) return 'It holds a character that cannot be in it';
  if (bytes < item.length.min) return `${item.length.min} characters or more`;
  return bytes > item.length.max ? `Too long: ${item.length.max} characters at most, fewer with accents` : '';
}
export const arTakes = (item, value) => (isText(item) ? (value.startsWith('=') || value === item.value || value === item.def) && !textProblem(item, value) : item.kind === 'switch' ? value === 'on' || value === 'off' : isWord(item, value) || inRange(item, value));

// A value in words: "M10 (60 ms)", "120 m", "On".
export function arLabel(item, value) {
  if (item.kind === 'text') return decodeText(value);
  if (item.kind === 'secret') return value === 'none' || value === '=' ? 'none' : 'set';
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
    if (isText(item) && !arTakes(item, value)) throw new Error(`${item.label}: ${textProblem(item, value) || 'not understood'}`);
    if (!arTakes(item, value)) throw new Error(`${item.label} does not take ${value}`);
    lines.push(`${item.key}: ${value === item.def ? 'default' : value}`);
  }
  return lines.length ? `format: ${FORMAT}\n${lines.join('\n')}\n` : '';
}

// An air unit's address is not for the log (a report has it).
export const withoutAddress = (text) => text.replace(/quad\.[0-9A-F]+/g, 'quad');

export async function readArPage(session, id = AR_PAGE, name = 'AR') {
  let text = '';
  try {
    for (let part = 1, of = 1; part <= of; part++) {
      await exchangeConfig(session, CMD.SET_CONFIG, `show: ${id} ${part}\n`);
      const got = await exchangeConfig(session, CMD.GET_CONFIG);
      const head = new RegExp(`^format: (\\d+)\\npage: ${id} (\\d+) (\\d+)\\n`).exec(got);
      if (head && Number(head[1]) !== FORMAT) throw new Error(`This goggle's settings are in a newer format (${head[1]}): update this page.`);
      if (!head || Number(head[2]) !== part || Number(head[3]) > 99) throw new Error(`The goggle did not send its ${name} settings whole: read them again.`);
      of = Number(head[3]);
      text += got.slice(head[0].length);
    }
  } finally {
    // (it goes back by itself in a few seconds if this is lost)
    await endShow(session).catch(() => {});
  }
  const page = parseArPage(text);
  if (!page.groups.length) throw new Error(`The goggle sent no ${name} settings.`);
  return page;
}

// Sends the changes; resolves with the page as the goggle has it now.
export async function writeArPage(session, page, draft, { log = () => {}, id = AR_PAGE, name = 'AR' } = {}) {
  const text = formatArChanges(page, draft);
  if (text) {
    await exchangeConfig(session, CMD.SET_CONFIG, text);
    // (a network's name and password are not for the log: which ones went, not what they are)
    const lines = text.trim().split('\n').slice(1), texts = new Set(arItems(page).filter(isText).map((i) => i.key));
    log(`${name} settings sent: ${withoutAddress(lines.map((l) => (texts.has(l.split(': ')[0]) ? l.split(': ')[0] : l)).join(', '))}`);
  }
  return readArPage(session, id, name);
}
// Does an action ("Learn again"); the same.
export async function doArAction(session, item, { log = () => {} } = {}) {
  await exchangeConfig(session, CMD.SET_CONFIG, `format: ${FORMAT}\n${item.key}: go\n`);
  log(`AR: ${item.label} done`);
  return readArPage(session);
}
