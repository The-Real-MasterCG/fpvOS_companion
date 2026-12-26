// Settings carried over a flash. Stock's updater erases the whole app volume of
// the bank it writes, the pairing with the receiver included, and an install goes
// through stock (devices/ascent-gt-pro.js). So the page reads them before the
// switch to stock, keeps them in this browser, and gives them back to the same
// unit once it runs fpvOS again.
//
// The text is the unit's (fpvOS: gtpro-settings). Only its "unit", "fresh" and
// "end" lines are read here; the unit checks the rest, and that it is its own.
import { CMD } from './transports/ascent.js';

const PREFIX = 'fpvos-kept-settings:';

export function parseKept(text) {
  const lines = String(text ?? '').split('\n');
  const get = (key) => lines.find((l) => l.startsWith(`${key} `))?.slice(key.length + 1) ?? null;
  const unit = get('unit');
  if (lines[0] !== 'gtpro-settings 1' || !/^[0-9a-f]{16}$/.test(unit ?? '') || lines[lines.length - 1] !== '' || lines[lines.length - 2] !== 'end') return null;
  return { unit, fresh: get('fresh') === 'yes', paired: lines.some((l) => l.startsWith('file factory/user_cfg.json ')) };
}

const status = (p) => (p.length >= 4 ? new DataView(p.buffer, p.byteOffset, p.length).getInt32(0, true) : -1);
const text = (p) => new TextDecoder().decode(p.subarray(4)).replace(/\0.*$/s, '');

// The unit's settings as text. Throws when it does not say them whole.
export async function readKept(session) {
  const { payload } = await session.request(CMD.KEEP_SAVE, undefined, { timeoutMs: 8000 });
  const said = text(payload);
  if (status(payload) !== 0) throw new Error(said || 'the unit does not say its settings');
  if (!parseKept(said)) throw new Error('the unit\'s settings did not arrive whole');
  return said;
}

// Before the switch to stock. Returns what was kept, read back from the store.
export async function keepSettings(session, store) {
  const said = await readKept(session), kept = parseKept(said), key = PREFIX + kept.unit;
  // nothing of its own yet, and an earlier copy still to be given back: that one stays
  if (kept.fresh && store.getItem(key)) return parseKept(store.getItem(key));
  store.setItem(key, said);
  if (store.getItem(key) !== said) throw new Error('this browser did not keep them');
  return kept;
}

// On fpvOS: gives a unit without settings the ones kept for it. True when it took
// them, and then it restarts. A unit that has its own makes the copy out of date.
export async function giveBackSettings(session, store) {
  const now = parseKept(await readKept(session)), key = PREFIX + now.unit, kept = store.getItem(key);
  if (!kept) return false;
  if (!now.fresh) { store.removeItem(key); return false; }
  // sent once: the unit restarts as soon as it has answered
  const { payload } = await session.request(CMD.KEEP_RESTORE, new TextEncoder().encode(kept), { timeoutMs: 10000, retryMs: 0 });
  if (status(payload) !== 0) throw new Error(text(payload) || 'the unit did not take them');
  return true;
}
