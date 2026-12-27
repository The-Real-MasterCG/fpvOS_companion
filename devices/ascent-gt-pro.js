// Caddx Ascent GT Pro air unit (G_Sky, board 4, type 4861), from stock to fpvOS.
//
// fpvOS goes on the bank stock is not on, whichever that is, and stock stays.
// Stock's updater does that by itself: it writes the bank it does not run from,
// skips the sections whose update flag is off, and selects the new bank last.
// fpvOS's own rewrites the bank it runs from, from RAM.
//
// The identities below are what the updater of stock 17.5.16 answers, run
// under emulation (2026-12-23). fpvOS's own (gtpro-serial) answers with the same
// name and hardware, in update mode too, says its device mode, and switches back
// to stock. One from before it kept stock's bank (banks.js) does not install.
import { ASCENT_TRANSPORT } from '../transports/ascent.js';
import { defineDevice, aswImage, sameFactoryIdentity, stockFirmware, fpvosVersion, parseFpvosVersion } from './common.js';
import { parseSkyImage, skyImageChecks, runsFpvos } from './ascent-air.js';
import { ASCENT_ENTER_UPDATE, VERIFY_UPDATE_MODE, ASCENT_FLASH_STEPS, ASCENT_BACK_ON_FPVOS } from '../stages/ascent.js';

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
// fpvOS reads the serial number from the app volume: it is empty behind its
// prefix ("1_") in the RAM system, and after an install until it is given back.
const noNumber = (info) => runsFpvos(info) && /^\d*_?$/.test(info.serial ?? '');
const normalMatches = (current, before) => matchesGtPro(current) && matchesGtPro(before)
  && (sameFactoryIdentity(current, before) || current.hardware === before.hardware && (noNumber(current) || noNumber(before)));
// In update mode it is started without its board and radio versions; the serial
// number stays. It is read from another file there: a unit that lost one of the
// two copies has a number in one mode only.
const inUpdateMode = (info) => info.name === 'Ascent' && info.hardware === 'FPV-Ascent-Sky-486-V0.0-0.0'
  && FIRMWARE.test(info.firmware ?? '');
const inFpvosUpdateMode = (info) => matchesGtPro(info) && info.detail === 'clean RAM mode';
const updateMatches = (current, before, phase) => matchesGtPro(before) && phase === 'clean' && (inFpvosUpdateMode(current)
  ? runsFpvos(before) && normalMatches(current, before) && current.status === 0 : inUpdateMode(current)
  && (!current.serial || !before.serial || current.serial === before.serial) && current.firmware === before.firmware && current.status === 0);

// Bridge mode (fpvOS_usb, board ascent-gt-pro) came to the GT Pro after fpvOS
// 2026.12.beta1: the device mode switch is offered on every later release, and
// on a build past that tag (2026.12.beta1+gHASH), which may still be from
// before it: such a unit refuses the switch and says so.
export function gtProBridge(info) {
  const v = runsFpvos(info) ? parseFpvosVersion(info.sdk) : null;
  if (!v) return false;
  const rank = [v.year, v.month, v.alpha != null ? 0 : v.beta != null ? 1 : 2, v.alpha ?? v.beta ?? 0, v.point];
  const beta1 = [2026, 12, 1, 1, 0];
  for (let i = 0; i < rank.length; i++) if (rank[i] !== beta1[i]) return rank[i] > beta1[i];
  return /\+g[0-9a-f]+(-dirty)?$/.test(info.sdk);
}

export const ASCENT_GT_PRO = defineDevice({
  meta: {
    id: 'ascent-gt-pro', name: 'Ascent GT Pro air unit', models: ['Ascent GT Pro air unit'],
    // stock's port, then fpvOS's, then fpvOS's bridge mode: the AR8030's boot
    // ROM and the running chip (the serial port stays, with the updater on it)
    usb: [{ usbVendorId: 0x1d76, usbProductId: 0x0101 }, { usbVendorId: 0x1d6b, usbProductId: 0x0104 },
      { usbVendorId: 0x4152, usbProductId: 0x8030 }, { usbVendorId: 0x1d6b, usbProductId: 0x8030 }],
    // kept across power cycles (fpvOS_usb SAVED_MODE): bridgeKept at its default
    deviceModes: gtProBridge,
    // what this unit adds to the question before bridge mode
    bridgeNote: 'It needs a battery: this unit\'s radio does not start on USB power alone. The radio\'s power is then the other device\'s to set, '
      + 'up to 4 W, without this unit\'s power limit: fit the antennas and give it air. At 100 °C it goes back to normal mode by itself.',
    describe: (info) => ({ model: 'Caddx Ascent GT Pro', fpvos: runsFpvos(info), firmware: runsFpvos(info) ? fpvosVersion(info) : stockFirmware(info) }),
    readsBanks: runsFpvos,
    stockReturn: (info) => (runsFpvos(info) && ['stock', null].includes(info.banks?.other ?? null) ? 'bank' : null),
    installIssues: (info) => (runsFpvos(info) && !info.banks?.keepsStock
      ? [{ level: 'error', action: 'stock', text: 'This unit\'s fpvOS is from before updates over fpvOS. Switch it to stock below, then install.' }] : []),
    keepsSettings: true,   // an install erases them: kept-settings.js
    leftInUpdateMode: (info) => inUpdateMode(info) || inFpvosUpdateMode(info),
    updateModeModel: 'Caddx Ascent GT',
    identity: { matches: matchesGtPro, normalMatches, updateMatches },
    image: aswImage({ prefix: 'Ascent_G_Sky', board: 4, parse: parseGtImage, checks: skyImageChecks }),
    notices: {
      flash: 'fpvOS goes on the bank stock is not on, and stock stays on the other. If fpvOS then does not start, going back to stock needs the UART. Keep the unit powered and connected until it restarts.',
      network: 'The air unit leaves serial mode until it reboots, and this page loses it. On fpvOS: SSH at 192.168.2.1 (root); if no computer uses the network, the serial port comes back after 40 seconds.',
    },
    // fpvOS is another USB device than stock: the browser asks for its port anew
    afterFlash: 'fpvOS shows up as another USB serial port, "Ascent GT Pro Air Unit - fpvOS": press Connect and choose it.',
  },
  transport: Object.freeze({ ...ASCENT_TRANSPORT, allowZeroDataAckLength: true,
    timeouts: Object.freeze({ ...ASCENT_TRANSPORT.timeouts, stockBack: 45000 }) }),
  stages: { preflash: [ASCENT_ENTER_UPDATE, VERIFY_UPDATE_MODE], flash: ASCENT_FLASH_STEPS, postflash: [ASCENT_BACK_ON_FPVOS] },
});
