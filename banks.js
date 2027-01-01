// The Caddx air units have two banks, and stock stays on one of them: fpvOS's
// updater rewrites the bank it runs from (command 211 says so). An fpvOS from
// before that writes the other bank, over the stock there: it does not know the
// command, and the profile then asks for a switch to stock first.
import { CMD, LinkLostError } from './transports/ascent.js';

//
// The VRX Pro runs fpvOS from its SD card, stock staying on its own flash. An
// fpvOS that updates that card over USB says "card-update 1" to the same
// command, and which of the card's two copies it runs from ("root A|B",
// "boot X|Y": fpvOS's backends/ascent-vrx-pro/card.c); one from before that,
// or on a card it cannot update, does not.
export function parseBanks(text) {
  const get = (key) => new RegExp(`^${key} (\\w+)$`, 'm').exec(text)?.[1] ?? null;
  const banks = { keepsStock: get('keeps-stock') === '1', other: get('other') };
  return get('card-update') === '1' ? { ...banks, cardUpdate: true, root: get('root'), boot: get('boot') } : banks;
}

// { keepsStock, other: 'stock' | 'fpvos' | 'none' | null }, and on a card that
// updates over USB { cardUpdate: true, root, boot }. Whatever is not a
// clear yes counts as an updater that does not keep it.
export async function readBanks(session) {
  try {
    const { payload } = await session.request(CMD.BANKS, undefined, { timeoutMs: 30000, retryMs: 0 });
    const status = payload.length >= 4 ? new DataView(payload.buffer, payload.byteOffset, payload.length).getInt32(0, true) : -1;
    if (status === 0) return parseBanks(new TextDecoder().decode(payload.subarray(4)));
  } catch (e) {
    if (e instanceof LinkLostError) throw e;
  }
  return { keepsStock: false, other: null };
}
