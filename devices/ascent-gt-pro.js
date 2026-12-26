// Caddx Ascent GT Pro air unit (G_Sky, board 4, type 4861), from stock to fpvOS.
//
// Bank 0 always keeps stock and fpvOS goes in bank 1. Stock's updater does that
// by itself when started from bank 0: it writes the bank it does not run from,
// skips the sections whose update flag is off, and selects the new bank last.
// Nothing in its protocol says which bank it runs from, so the page asks.
//
// The identities below are what the updater of stock 17.5.16 answers, run
// under emulation (2026-12-23). fpvOS's own (gtpro-serial) answers with the same
// name and hardware, says its device mode, and switches back to stock; it never
// installs, as the bank it would write is stock's.
import { ASCENT_TRANSPORT } from '../transports/ascent.js';
import { defineDevice, aswImage, sameFactoryIdentity, stockFirmware, fpvosVersion } from './common.js';
import { parseSkyImage, skyImageChecks, runsFpvos } from './ascent-air.js';
import { ASCENT_ENTER_UPDATE, VERIFY_UPDATE_MODE, ASCENT_FLASH_STEPS, ASCENT_LEAVES_STOCK } from '../stages/ascent.js';

const LAYOUT = [0, 1, 2, 4, 5];   // boot, env, kernel, rootfs, fpv

export function parseGtImage(bytes, fileName = '') {
  const r = parseSkyImage(bytes, fileName, { board: 4, prefix: 'Ascent_G_Sky', unit: 'a G_Sky air unit' });
  if (!r.sections.length) return r;
  if (r.sections.some((s, i) => s.id !== LAYOUT[i])) {
    r.errors.push('The sections are not the ones a G_Sky image has.');
    return r;
  }
  const [boot, env, , rootfs, app] = r.sections;
  // boot and env are shared by both banks: a write there can stop stock too
  if (boot.upgrade || env.upgrade) {
    r.errors.push('This file also writes boot or env, which stock needs to start. Only an fpvOS file that leaves both alone is installed here; Caddx\'s own firmware goes on with Caddx\'s PC tool.');
  }
  // the updater selects the bank whatever was written to it
  if (!rootfs.upgrade || !app.upgrade) r.errors.push('This file does not write both rootfs and fpv: the unit would start a bank that is half fpvOS.');
  return r;
}

// Each GT has a name of its own (Ascent_GT, Ascent_GT_MAX_HF, ...); one whose
// radio board its updater does not know says "Ascent". Only the GT Pro is taken.
const FIRMWARE = /^Ascent_G_Sky_\d+_\d+_\d+$/;
const matchesGtPro = (info) => info.name === 'Ascent_GT_pro' && FIRMWARE.test(info.firmware ?? '')
  && /^FPV-Ascent-Sky-486-V\d+\.\d+-\d+\.\d+$/.test(info.hardware ?? '');
const normalMatches = (current, before) => matchesGtPro(current) && matchesGtPro(before) && sameFactoryIdentity(current, before);
// In update mode it is started without its board and radio versions; the serial
// number stays. It is read from another file there: a unit that lost one of the
// two copies has a number in one mode only.
const inUpdateMode = (info) => info.name === 'Ascent' && info.hardware === 'FPV-Ascent-Sky-486-V0.0-0.0'
  && FIRMWARE.test(info.firmware ?? '');
const updateMatches = (current, before, phase) => matchesGtPro(before) && phase === 'clean' && inUpdateMode(current)
  && (!current.serial || !before.serial || current.serial === before.serial) && current.firmware === before.firmware && current.status === 0;

export const ASCENT_GT_PRO = defineDevice({
  meta: {
    id: 'ascent-gt-pro', name: 'Ascent GT Pro air unit', models: ['Ascent GT Pro air unit'],
    // stock's port, then fpvOS's
    usb: [{ usbVendorId: 0x1d76, usbProductId: 0x0101 }, { usbVendorId: 0x1d6b, usbProductId: 0x0104 }],
    describe: (info) => ({ model: 'Caddx Ascent GT Pro', fpvos: runsFpvos(info), firmware: runsFpvos(info) ? fpvosVersion(info) : stockFirmware(info) }),
    stockReturn: (info) => (runsFpvos(info) ? 'bank' : null),
    installIssues: (info) => (runsFpvos(info)
      ? [{ level: 'error', action: 'stock', text: 'This unit runs fpvOS, and an install from here would write over the stock kept on its other bank. Switch it to stock below, then install.' }] : []),
    keepsSettings: true,   // an install erases them: kept-settings.js
    leftInUpdateMode: inUpdateMode,
    updateModeModel: 'Caddx Ascent GT',
    identity: { matches: matchesGtPro, normalMatches, updateMatches },
    image: aswImage({ prefix: 'Ascent_G_Sky', board: 4, parse: parseGtImage, checks: skyImageChecks }),
    notices: {
      flash: 'Before the first install, make sure the unit runs stock from bank 0 (fpvbsel=0 in /proc/cmdline): the update writes the other bank, '
        + 'and started from bank 1 it would erase the stock kept in bank 0. This page cannot read the bank. '
        + 'If fpvOS then does not start, going back to stock needs the UART. Keep the unit powered and connected until it restarts.',
      network: 'The air unit leaves serial mode until it reboots, and this page loses it. On fpvOS: SSH at 192.168.2.1 (root); if no computer uses the network, the serial port comes back after 40 seconds.',
    },
    // fpvOS is another USB device than stock: the browser asks for its port anew
    afterFlash: 'fpvOS shows up as another USB serial port, "Ascent GT Pro Air Unit - fpvOS": press Connect and choose it.',
  },
  transport: Object.freeze({ ...ASCENT_TRANSPORT, allowZeroDataAckLength: true,
    timeouts: Object.freeze({ ...ASCENT_TRANSPORT.timeouts, stockBack: 45000 }) }),
  stages: { preflash: [ASCENT_ENTER_UPDATE, VERIFY_UPDATE_MODE], flash: ASCENT_FLASH_STEPS, postflash: [ASCENT_LEAVES_STOCK] },
});
