// The Canopy HUD's layout on an fpvOS goggle or receiver: what each of its
// spots shows, or nothing. kestrel-gnd keeps it (ui/canopy_slots.hpp) and
// checks every change; the updater only carries the text between this page
// and it (fpvOS receiver.c): GET_CONFIG reads "key: value" lines, SET_CONFIG
// sends the changed ones, applied whole or refused with the reason.
//
// Besides the spots, where the HUD sits on the screen (kestrel-gnd's
// ui/hud_place.hpp): hud_height moves it up or down, hud_inset brings it in
// from the screen's edges, both in percent and 0 by default, each with the
// range the goggle gives ("range.hud_height: -20,20,2"); and its size,
// ui_scale (DISPLAY > UI Scaling, in percent: 100 is 1.0x). A goggle on an
// older fpvOS lists none of them, or the place without the size: the page
// then leaves alone what it does not list (placeSupported, scaleSupported).
//
// No browser APIs: the page (app.js) and the Node tests share this file.
import { CMD } from './transports/ascent.js';

export const FORMAT = 1;
export const SIDES = Object.freeze(['left', 'right']);
// Each blade's spots, outboard to inboard, top to bottom, and the kind of
// field each takes.
export const SPOTS = Object.freeze([
  { id: 'big', kind: 'figure', name: 'Headline' },
  { id: 'small', kind: 'figure', name: 'Second figure' },
  { id: 'small2', kind: 'figure', name: 'Third figure' },
  { id: 'bar1', kind: 'track', name: 'Upper track' },
  { id: 'bar2', kind: 'track', name: 'Lower track' },
  { id: 'row1', kind: 'row', name: 'Upper row' },
  { id: 'row2', kind: 'row', name: 'Lower row' },
]);
export const spotKey = (side, spot) => `canopy_${side}_${spot}`;

// The fields this page knows, and a reading of each for the preview. A goggle
// lists the ones it takes (fields.<kind>); one this page does not know is
// still offered, by its id.
export const FIELDS = Object.freeze({
  voltage: { kind: 'figure', name: 'Battery voltage', sample: ['3.92', 'V'] },
  current: { kind: 'figure', name: 'Current draw', sample: ['14.2', 'A'] },
  speed: { kind: 'figure', name: 'Ground speed', sample: ['87', 'km/h'] },
  distance: { kind: 'figure', name: 'Distance (link)', sample: ['412', 'm'] },
  snr: { kind: 'figure', name: 'Video link SNR', sample: ['24', 'dB'] },
  altitude: { kind: 'figure', name: 'Altitude', sample: ['36', 'm'] },
  link_quality: { kind: 'figure', name: 'RC link quality', sample: ['99', 'LQ'] },
  rssi: { kind: 'figure', name: 'RC RSSI', sample: ['-71', 'dBm'] },
  battery_percent: { kind: 'figure', name: 'Battery remaining', sample: ['68', '%'] },
  satellites: { kind: 'figure', name: 'GPS satellites', sample: ['12', 'SAT'] },
  flight_timer: { kind: 'figure', name: 'Flight timer', sample: ['2\'41"', ''] },
  cell: { kind: 'track', name: 'CELL: cell voltage', sample: ['CELL', 0.7, 'data'] },
  sag: { kind: 'track', name: 'SAG: voltage sag', sample: ['SAG', 0.2, 'accent'] },
  rc: { kind: 'track', name: 'RC: control link', sample: ['RC', 0.95, 'data'] },
  video: { kind: 'track', name: 'VIDEO: video link range', sample: ['VIDEO', 0.8, 'accent'] },
  battery: { kind: 'track', name: 'BATT: battery remaining', sample: ['BATT', 0.68, 'data'] },
  flight: { kind: 'row', name: 'Flight mode and distance', sample: ['drone', 'ACRO  •  412m'] },
  receiver: { kind: 'row', name: 'Receiver: temperature, TX power, supply', sample: ['goggles', '52C • 25mW   12.1V'] },
  air_unit: { kind: 'row', name: 'Air unit: channel, power, temperature', sample: ['drone', 'VTX 5800@20MHz • 200mW (A) • 48C'] },
  video_link: { kind: 'row', name: 'Video: bitrate, latency, mode', sample: ['goggles', '11.2/44.9Mbps • 23ms • 1080p60'] },
});

// The canopy as it always was (kestrel-gnd's default_layout).
export const DEFAULTS = Object.freeze({
  left: { big: 'voltage', small: 'current', small2: 'none', bar1: 'cell', bar2: 'sag', row1: 'flight', row2: 'receiver' },
  right: { big: 'speed', small: 'distance', small2: 'snr', bar1: 'rc', bar2: 'video', row1: 'air_unit', row2: 'video_link' },
});
export const defaultOf = (key) => {
  const [, side, spot] = key.split('_');
  return DEFAULTS[side]?.[spot];
};
export const kindOf = (key) => SPOTS.find((s) => key === spotKey('left', s.id) || key === spotKey('right', s.id))?.kind;

// Where the HUD sits: its keys, their names, and the ranges this page offers
// when the goggle gives none (kestrel-gnd's: percent, in steps of 2).
export const PLACE = Object.freeze({
  hud_height: { name: 'Height', min: -20, max: 20, step: 2, def: 0 },
  hud_inset: { name: 'Inset', min: 0, max: 20, step: 2, def: 0 },
});
// Its size: UI Scaling, in percent (0.5x .. 2.0x, in steps of 0.1x).
export const SCALE = Object.freeze({
  ui_scale: { name: 'UI Scaling', min: 50, max: 200, step: 10, def: 100 },
});
// Every number setting: the place and the size, each sent as a whole number.
const NUMBERS = Object.freeze({ ...PLACE, ...SCALE });
export const isPlaceKey = (key) => Object.hasOwn(NUMBERS, key);
const isSettingKey = (key) => !!kindOf(key) || isPlaceKey(key);
// Whether the goggle can move the HUD (a newer kestrel-gnd lists both keys).
export const placeSupported = (config) => !!config && Object.keys(PLACE).every((k) => k in config.values);
// Whether the goggle can size it from here (a newer kestrel-gnd lists ui_scale).
export const scaleSupported = (config) => !!config && 'ui_scale' in config.values;
// A key's range: the goggle's, else this page's.
export const placeRange = (config, key) => config?.ranges?.[key] ?? NUMBERS[key];
// The words for a value, as the goggle's menu writes them.
export function placeLabel(key, value) {
  const v = Number(value) || 0;
  if (key === 'hud_height') return v === 0 ? 'Centre (0%)' : `${v > 0 ? 'Up' : 'Down'} ${Math.abs(v)}%`;
  if (key === 'ui_scale') return `${((Number(value) || 100) / 100).toFixed(1)}x`;
  return v === 0 ? 'Off' : `${v}%`;
}

// GET_CONFIG's text: { format, values: { key: id }, fields: { kind: [ids] },
// ranges: { key: { min, max, step } }, pages: [ids] (ar-config.js) }. Lines this page does not know are
// kept out, not refused: a newer goggle may have more to say.
export function parseConfig(text) {
  const out = { format: 0, values: {}, fields: { figure: [], track: [], row: [] }, ranges: {}, pages: [] };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const at = line.indexOf(':');
    if (at < 0) continue;
    const key = line.slice(0, at).trim(), value = line.slice(at + 1).trim();
    if (key === 'format') out.format = Number(value);
    else if (key === 'pages') out.pages = value.split(/[\s,]+/).filter(Boolean);
    else if (key.startsWith('fields.') && key.slice(7) in out.fields) out.fields[key.slice(7)] = value ? value.split(',').map((s) => s.trim()).filter(Boolean) : [];
    else if (key.startsWith('range.') && isPlaceKey(key.slice(6))) {
      const [min, max, step] = value.split(',').map((s) => Number(s.trim()));
      if ([min, max, step].every(Number.isInteger) && step > 0 && min < max) out.ranges[key.slice(6)] = { ...NUMBERS[key.slice(6)], min, max, step };
    } else if (isPlaceKey(key)) out.values[key] = String(Number(value) || NUMBERS[key].def);
    else if (kindOf(key)) out.values[key] = value;
  }
  if (out.format !== FORMAT) throw new Error(out.format ? `This goggle's settings are in a newer format (${out.format}): update this page.` : 'Not a settings reply.');
  return out;
}

// SET_CONFIG's text for the spots (and the HUD's place) in `draft` that
// differ from `current`: one back at its default is sent as "default", so the
// goggle's file keeps only what the pilot chose. A place the goggle did not
// list (an older fpvOS) is never sent. Empty: nothing to send.
export function formatChanges(current, draft) {
  const lines = [];
  for (const [key, id] of Object.entries(draft)) {
    if (!isSettingKey(key) || current[key] === id) continue;
    if (isPlaceKey(key)) {
      if (!(key in current)) continue;
      if (!/^-?\d{1,3}$/.test(String(id))) throw new Error(`Not a number: ${id}`);
      lines.push(`${key}: ${Number(id) === NUMBERS[key].def ? 'default' : Number(id)}`);
      continue;
    }
    if (!/^[a-z0-9_]+$/.test(id)) throw new Error(`Not a field: ${id}`);
    lines.push(`${key}: ${id === defaultOf(key) ? 'default' : id}`);
  }
  return lines.length ? `format: ${FORMAT}\n${lines.join('\n')}\n` : '';
}

// The choices of one spot: the goggle's fields of its kind (else this page's),
// then none.
export function choicesFor(kind, fields) {
  const ids = fields?.[kind]?.length ? fields[kind] : Object.keys(FIELDS).filter((id) => FIELDS[id].kind === kind);
  return [...ids.map((id) => ({ id, name: FIELDS[id]?.name ?? id })), { id: 'none', name: 'Hidden' }];
}

const decoder = new TextDecoder();
export async function exchangeConfig(session, cmd, said) {
  const f = await session.request(cmd, said == null ? undefined : new TextEncoder().encode(said), { timeoutMs: 6000, retryMs: 0 });
  const v = new DataView(f.payload.buffer, f.payload.byteOffset, f.payload.byteLength);
  const status = f.payload.length >= 4 ? v.getInt32(0, true) : -1;
  const text = decoder.decode(f.payload.subarray(4));
  if (status !== 0) throw new Error(text.replace(/\0.*$/s, '') || `status ${status}`);
  return text;
}

export async function readHudConfig(session) {
  let text = await exchangeConfig(session, CMD.GET_CONFIG);
  // A page (ar-config.js) read a moment ago and not put back: these settings again.
  if (/^page: /m.test(text)) {
    await endShow(session);
    text = await exchangeConfig(session, CMD.GET_CONFIG);
  }
  return parseConfig(text);
}
// GET_CONFIG answers these settings again, after a page's.
export const endShow = (session) => exchangeConfig(session, CMD.SET_CONFIG, 'show: hud\n');
// Sends the changes; resolves with the goggle's settings as it has them now.
export async function writeHudConfig(session, current, draft, { log = () => {} } = {}) {
  const text = formatChanges(current, draft);
  if (!text) return readHudConfig(session);
  await exchangeConfig(session, CMD.SET_CONFIG, text);
  log(`HUD layout sent: ${text.trim().split('\n').slice(1).join(', ')}`);
  return readHudConfig(session);
}
