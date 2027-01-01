// Caddx Ascent VRX Pro (RK3568) running fpvOS from its SD card: fpvOS's
// updater on its USB serial port (1d77:a4a2, fpvOS's backends/ascent-vrx-pro).
// Stock stays on the unit's own flash and is never written: without the card,
// the goggles start stock.
//
// The first install is the SD card, written from its image (not from this
// page). From then on fpvOS updates from here: the card holds two copies of
// the system and of its kernel, an update (fpvos-ascent-vrxpro-<version>.fwu,
// board 0x56525850) is written to the copy fpvOS is not running from while
// fpvOS runs, read back, given the settings, and only then made the copy the
// goggles start (the card's partition table says which). The recordings and
// the AR mods are on the card's fourth partition, which no update touches.
//
// An fpvOS from before that (2026.12.beta2 and earlier), or a card it cannot
// update, says so (banks.js, command 211): the page then offers no install,
// and tells how to write the card once more.
//
// The unit's other settings are in Configuration: its device mode (bridge mode
// puts its AR8030 on USB for another device, fpvOS_usb) and Sync time (its
// time zone, and its clock, kept by the battery-backed pcf8563 the updater
// sets through S36rtc).
// The update over USB is not run on hardware.
import { ASCENT_TRANSPORT, ASCENT_PROTOCOL, deviceModeOf } from '../transports/ascent.js';
import { defineDevice, fpvosVersion } from './common.js';
import { FPVOS_PREPARE, FPVOS_TRANSFER, FPVOS_INSTALL, FPVOS_REBOOT_VERIFY } from '../stages/fpvos.js';
import { parseFpvosBundle, bundleForBoard } from './fpvos-bundle.js';

// Whether a release's card image is an fpvOS that updates itself from this
// page: one after 2026.12.beta2. A name that is no release's says nothing: no.
export function cardImageUpdates(release) {
  const m = /^(\d{4})\.(\d{1,2})(?:\.(alpha|beta|rc)(\d+))?(?![\w.])/.exec(release ?? '');
  if (!m) return false;
  const at = [+m[1], +m[2], m[3] ? ['alpha', 'beta', 'rc'].indexOf(m[3]) : 3, +(m[4] ?? 0)], last = [2026, 12, 1, 2];
  const n = at.findIndex((v, i) => v !== last[i]);
  return n >= 0 && at[n] > last[n];
}

const BOARD = 1448237136;   // 0x56525850, fpvOS's backends/ascent-vrx-pro/profile.json
// What the card's spare copies take (fpvOS's card.c, tools/fpvos-update/card_bundle.py)
const BOOT_SLOT = 65536 * 512, ROOT_SLOT = 569344 * 512;

// The update's first part: what its other two put on the card, as fpvOS's
// card.c reads it. { version, bootSize, bootSha256, rootSize, rootSha256 } or null.
export function parseCardManifest(text) {
  const lines = text.split('\n');
  if (lines.pop() !== '' || lines.shift() !== 'fpvos-card-update 1') return null;
  const keys = ['version', 'boot-size', 'boot-sha256', 'root-size', 'root-sha256'];
  if (lines.length !== keys.length) return null;
  const v = lines.map((line, i) => (line.startsWith(`${keys[i]} `) ? line.slice(keys[i].length + 1) : null));
  if (v.some((x) => x == null) || !/^[\x21-\x7e]{1,63}$/.test(v[0]) || ![v[1], v[3]].every((n) => /^[1-9]\d{0,9}$/.test(n))
    || ![v[2], v[4]].every((h) => /^[a-f0-9]{64}$/.test(h))) return null;
  return { version: v[0], bootSize: +v[1], bootSha256: v[2], rootSize: +v[3], rootSha256: v[4] };
}

export async function parseVrxProBundle(bytes) {
  const r = await parseFpvosBundle(bytes, {
    board: BOARD, boardName: 'Caddx Ascent VRX Pro', maxSize: 234885632,
    // fpvOS's backends/ascent-vrx-pro/profile.json: the kernel (a FIT) as it
    // goes on the card, and the root file system packed with xz
    names: ['manifest', 'boot.fit', 'rootfs.xz'],
    limits: [4096, 33554432, 201326592],
  });
  const part = (name) => r.sections.find((s) => s.name === name);
  if (r.errors.length || !part('manifest')) return r;
  const m = part('manifest');
  const card = parseCardManifest(new TextDecoder().decode(bytes.subarray(m.offset, m.offset + m.length)));
  const boot = part('boot.fit');
  // the unit checks all of this again, and the root's hash once unpacked
  if (!card) r.errors.push('This is not an update for the VRX Pro\'s SD card (its manifest is not one).');
  else if (card.bootSize !== boot.length || card.bootSha256 !== boot.sha256) r.errors.push('The update\'s manifest does not match its boot image.');
  else if (card.bootSize > BOOT_SLOT || card.rootSize > ROOT_SLOT || card.rootSize % 512) r.errors.push('The update does not fit the copies fpvOS keeps on the SD card.');
  else r.card = card;
  return r;
}

export const matchesFpvosVrxPro = (info) => info.name === 'fpvOS updater'
  && info.hardware === 'ASCENT_VRX_PRO' && info.status === 0;

// Found while its installer writes, or once that is done and the goggles are not yet restarted: it says
// the installer's last word where its mode would be ("writing the system", "installed: restart to run it").
// It answers no question about its card then, which says nothing of the card: it is not asked, and its
// word is shown. Only an fpvOS that updates its card has an installer to speak of.
const atItsUpdate = (info) => !!info?.detail && deviceModeOf(info) === null;

// Whether this page installs on the connected unit: its fpvOS said its card
// updates over USB. One the page found in update mode took that request, which
// only such an fpvOS does (banks are not asked there). Not known yet: no.
const updatesItsCard = (info) => (info?.banks ? !!info.banks.cardUpdate : deviceModeOf(info) === 'update' || atItsUpdate(info));

export const FPVOS_VRX_PRO = defineDevice({
  meta: {
    id: 'fpvos-vrx-pro', name: 'Ascent VRX Pro · fpvOS', models: ['Caddx Ascent VRX Pro · fpvOS'],
    ground: true,   // a receiver or goggles: Configuration and the Gallery are for it
    // fpvOS's serial port, and in bridge mode (fpvOS_usb) the AR8030's boot ROM,
    // then the running chip, the serial port kept with the updater on it
    usb: [{ usbVendorId: 0x1d77, usbProductId: 0xa4a2 }, { usbVendorId: 0x4152, usbProductId: 0x8030 },
      { usbVendorId: 0x1d6b, usbProductId: 0x8030 }],
    deviceVersion: () => null,
    describe: (info) => ({ model: 'Caddx Ascent VRX Pro', fpvos: true, firmware: fpvosVersion(info) }),
    deviceModes: (info) => deviceModeOf(info) !== null,
    // no saved mode on the VRX Pro (fpvOS_usb boards/ascent-vrx-pro): it
    // starts in normal mode again
    bridgeKept: false,
    // stock stays on the unit's flash: without the card, it starts stock
    stockReturn: 'card',
    // its clock and time zone, from Configuration (an update keeps them)
    clock: true,
    // whether its fpvOS updates the card it runs from (command 211, banks.js)
    readsBanks: (info) => !atItsUpdate(info),
    // installed from an SD card; updated from this page by an fpvOS that can
    installs: updatesItsCard,
    // a unit that said no: it would refuse the update too
    installIssues: (info) => (info?.banks && !info.banks.cardUpdate ? [{ level: 'error',
      text: 'This fpvOS does not update its SD card over USB: write the VRX Pro\'s microSD image to the card once more, of a release after 2026.12.beta2. From then on it updates from this page.' }]
      : !info?.banks && atItsUpdate(info) ? [{ level: 'warn', text: `The goggles say: ${info.detail}.` }] : []),
    prepareText: 'Checking the SD card and stopping the picture',
    identity: { matches: matchesFpvosVrxPro, normalMatches: (a, b) => matchesFpvosVrxPro(a) && matchesFpvosVrxPro(b) },
    image: { pattern: /\.fwu$/i, detect: (b) => bundleForBoard(b, BOARD), parse: parseVrxProBundle,
      columns: ['Component', 'Size', 'Offset', 'Update flag'],
      checks: (p) => [['Bundle SHA-256', p.sha256 ?? ''],
        ['Operation', 'Update fpvOS on its SD card (on the copy not in use; settings, recordings and AR mods kept)']] },
    notices: { flash: 'Keep the goggles powered and the SD card in until they have restarted: the picture goes off while it updates. '
      + 'The update goes on the card\'s second copy, so the fpvOS that runs now still starts if it fails. Settings, recordings and AR mods are kept; '
      + 'stock, on the goggles\' own flash, is not touched. Unsigned development firmware, not yet run on hardware.' },
  },
  transport: Object.freeze({ ...ASCENT_TRANSPORT, strictReplies: true,
    protocol: Object.freeze({ createSession: ASCENT_PROTOCOL.createSession, deviceMode: ASCENT_PROTOCOL.deviceMode }),
    // the card is written, then read back whole: minutes on a slow card
    timeouts: Object.freeze({ ...ASCENT_TRANSPORT.timeouts, connect: 30000, install: 15 * 60000 }) }),
  stages: { preflash: [FPVOS_PREPARE], flash: [FPVOS_TRANSFER, FPVOS_INSTALL], postflash: [FPVOS_REBOOT_VERIFY] },
});
