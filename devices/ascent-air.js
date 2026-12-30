// Ascent Lite / Lite+ H_Sky firmware layout, selected by the air profile; the
// GT's G_Sky images have the same layout under another board (ascent-gt-pro.js).
// 128-byte ASW header followed by five components; not the VRX OTRA layout.
import { crc32 } from '../checksum.js';
import { ASCENT_TRANSPORT } from '../transports/ascent.js';
import { aswBoard, compareVersions } from '../firmware.js';
import { defineDevice, aswImage, sameFactoryIdentity, formatHex, stockFirmware, fpvosVersion, parseFpvosVersion } from './common.js';
import { ASCENT_ENTER_UPDATE, VERIFY_UPDATE_MODE, ASCENT_FLASH_STEPS, ASCENT_POSTFLASH_STEPS } from '../stages/ascent.js';

const BOARD_NAMES = { 1: 'Ascent ground unit (L_Gnd)', 3: 'Ascent air unit (H_Sky)', 4: 'Ascent GT air unit (G_Sky)', 5: 'Ascent VRX (G_Gnd)' };
const SECTION_NAMES = { 0: 'boot', 1: 'env', 2: 'kernel', 4: 'rootfs', 5: 'fpv' };
// NAND partitions from stock mtdparts. Descriptor "alloc" is not a limit:
// the stock kernel itself can exceed its declared allocation.
const PART_SIZE = { 2: 4 << 20, 4: 16 << 20, 5: 32 << 20 };

function includesText(bytes, text) {
  const want = new TextEncoder().encode(text);
  for (let i = bytes.indexOf(want[0]); i >= 0 && i + want.length <= bytes.length; i = bytes.indexOf(want[0], i + 1)) {
    let n = 1;
    while (n < want.length && bytes[i + n] === want[n]) n++;
    if (n === want.length) return true;
  }
  return false;
}

// Header: ASW magic, board at 4, version at 8/12/16, five 12-byte
// descriptors at 0x14, payload CRC at 0x70 and total file size at 0x74.
export const parseAirImage = (bytes, fileName = '') => parseSkyImage(bytes, fileName, { board: 3, prefix: 'Ascent_H_Sky', unit: 'an H_Sky air unit' });
export function parseSkyImage(bytes, fileName, { board: wanted, prefix, unit }) {
  const errors = [], warnings = [];
  const r = { errors, warnings, sections: [] };
  const board = aswBoard(bytes);
  if (board == null) {
    errors.push('Not a firmware image this profile knows (no ASW header).');
    return r;
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  r.board = board;
  r.boardName = BOARD_NAMES[board] ?? `unknown board ${board}`;
  r.version = [v.getUint32(8, true), v.getUint32(12, true), v.getUint32(16, true)];
  r.versionText = r.version.join('.');
  if (board !== wanted) {
    errors.push(`This image is for the ${r.boardName}, not ${unit}. Use its hardware profile.`);
    return r;
  }
  r.sizeStored = v.getUint32(0x74, true);
  r.crcStored = v.getUint32(0x70, true);
  r.crcCalc = crc32(bytes.subarray(0x80));
  if (r.sizeStored !== bytes.length) {
    errors.push(`The file is ${bytes.length} bytes but its header says ${r.sizeStored}: truncated or damaged.`);
  }
  if (r.crcStored !== r.crcCalc) errors.push('Checksum mismatch: the file is damaged.');

  for (let i = 0; i < 5; i++) {
    const o = 0x14 + 12 * i;
    r.sections.push({
      id: bytes[o],
      name: SECTION_NAMES[bytes[o]] ?? `id${bytes[o]}`,
      upgrade: bytes[o + 1] === 1,
      alloc: v.getUint32(o + 4, true),
      offset: v.getUint32(o + 8, true),
    });
  }
  r.sections.forEach((s, i) => {
    const end = i + 1 < r.sections.length ? r.sections[i + 1].offset : bytes.length;
    s.length = end - s.offset;
    if (s.offset < 0x80 || s.length < 0 || end > bytes.length) {
      errors.push(`Section ${s.name} lies outside the file.`);
    } else if (PART_SIZE[s.id] && s.length > PART_SIZE[s.id]) {
      errors.push(`Section ${s.name} (${s.length} bytes) does not fit its ${PART_SIZE[s.id] >> 20} MiB partition.`);
    }
  });

  // The Nexus X5's radio config, by its name in the app volume (UBIFS keeps
  // names uncompressed): an image without it knows no board type 4722 and
  // runs the Nexus as a Lite, on the wrong radio firmware.
  r.nexus = includesText(bytes, 'bb_config_sky_cx4722.json');

  // The updater takes its version from the filename; use the ASW version.
  r.remoteName = `${prefix}_${r.version.join('_')}.img`;
  const m = /(\d+)_(\d+)_(\d+)\.img$/i.exec(fileName);
  if (fileName && !m) {
    warnings.push(`The file name has no version; it will be sent as ${r.remoteName}.`);
  } else if (m && m.slice(1).join('.') !== r.versionText) {
    warnings.push(`The file name says ${m.slice(1).join('.')} but the image is ${r.versionText}; it will be sent as ${r.remoteName}.`);
  }
  return r;
}

export const skyImageChecks = (p) => [['CRC-32', p.crcStored == null ? '' : p.crcStored === p.crcCalc
  ? `OK · ${formatHex(p.crcCalc)}` : `bad: ${formatHex(p.crcStored)} in header, file is ${formatHex(p.crcCalc)}`,
p.crcStored === p.crcCalc ? 'good' : '']];

// Stock 18.21.x's updater reads an image's version from the file name and
// refuses one older than itself. fpvOS's image is built on 18.21.10, so a unit
// on a later 18.21.x gets it under its own version's name.
const is1821 = (v) => v?.[0] === 18 && v[1] === 21;
// The stock 18.21.x versions an install from is verified: 18.21.10 and 18.21.17
// on hardware; 18.21.18's air image is 18.21.17's file, byte for byte.
export const VERIFIED_STOCK = Object.freeze(['18.21.10', '18.21.17', '18.21.18']);
const airVersion = (info) => /^Ascent_H_Sky_(\d+)_(\d+)_(\d+)$/.exec(info?.firmware ?? '')?.slice(1).map(Number) ?? null;
// The name to send `parsed` under to the unit `info`: its own version's when
// both are 18.21.x and the image is the older one, else null (the image's own
// name).
export function airUploadName(info, parsed) {
  const have = airVersion(info), image = parsed?.version;
  if (!is1821(have) || !is1821(image)) return null;
  return compareVersions(image, have) < 0 ? `Ascent_H_Sky_${have.join('_')}.img` : null;
}
// Stock 18.21.x that no install was verified from: allowed, and said before it starts.
function unverifiedStock(info, { parsed } = {}) {
  const have = airVersion(info);
  if (runsFpvos(info) || !is1821(have) || !is1821(parsed?.version) || VERIFIED_STOCK.includes(have.join('.'))) return [];
  return [{ level: 'warn', confirm: true, text: `Installing from stock ${have.join('.')} has not been verified yet: it may fail. `
    + `Verified stock versions: ${VERIFIED_STOCK.join(', ')}.` }];
}

const matchesAir = (info) => /^(Ascent_H_Sky|Ascent_Lite(?:_?\+|_plus)?|Ascent_Lite_Plus|Ascent_Nexus_X5)$/i.test(info.name ?? '')
  && (!info.firmware || /^Ascent_H_Sky(?:_\d+_\d+_\d+)?$/i.test(info.firmware));
function airNormalMatches(current, before) {
  if (!matchesAir(current) || !matchesAir(before)) return false;
  if (sameFactoryIdentity(current, before)) return true;
  // Newer Lite firmware changes the presentation of the same factory data.
  // Limit compatibility to the observed H_Sky/Lite transition, serial prefix,
  // and trailing 1.0 -> 1.1 report; board and main hardware revision stay exact.
  const legacy = /^Ascent_H_Sky$/i.test(before.name ?? '') ? before : current;
  const lite = legacy === before ? current : before;
  return /^Ascent_H_Sky$/i.test(legacy.name ?? '') && /^Ascent_Lite$/i.test(lite.name ?? '')
    && !!legacy.serial && (lite.serial === legacy.serial || lite.serial === `1_${legacy.serial}`)
    && /^FPV-Ascent-Sky-\d+-V\d+\.\d+-\d+\.\d+$/.test(legacy.hardware ?? '')
    && (lite.hardware === legacy.hardware || legacy.hardware.endsWith('-1.0')
      && lite.hardware === legacy.hardware.slice(0, -1) + '1');
}
// Some air clean updaters replace the model and factory fields with these
// placeholders. Accept them only after identifying the original air unit. The
// serial number is either cleared or kept (a Lite+ on stock 18.21.10 keeps it).
const airUpdateMatches = (current, before, phase) => matchesAir(before) && (airNormalMatches(current, before)
  || phase === 'clean' && current.name === 'Ascent' && current.hardware === 'FPV-Edu-Sky-V0.0-0.0'
    && (current.serial === '' || current.serial === before.serial) && current.firmware === before.firmware && /^Ascent_H_Sky_\d+_\d+_\d+$/.test(current.firmware ?? '')
    && current.status === 0 && (current.detail === 'OK' || current.detail === ''));

// fpvOS's updater says which device mode the unit is in; the stock one says OK.
// Its firmware field keeps stock's name for the PC tool; its own version is in
// the SDK field (from fpvOS 97a7383's updater on; earlier ones leave it empty).
export const runsFpvos = (info) => /^(normal|bridge|clean RAM) mode$/.test(info.detail ?? '');
// Bridge mode kept across reboots came with fpvOS 2026.10.beta4-45 (46cc204):
// the device mode switch is offered from there, beta5 and every later release.
// The version as parseFpvosVersion reads it (common.js).
export function keepsBridgeMode(info) {
  const v = parseFpvosVersion(info.sdk);
  if (!v) return false;
  const { year, month, beta, ahead } = v;
  if (year * 12 + month !== 2026 * 12 + 10) return year * 12 + month > 2026 * 12 + 10;
  return v.alpha == null && (beta == null || beta > 4 || beta === 4 && ahead >= 45);
}
// The updater's "stock" (the other bank, when it holds stock) came with fpvOS
// 2026.11.beta1: no 2026.10 build has it.
export function switchesToStockBank(info) {
  const v = parseFpvosVersion(info.sdk);
  return !!v && v.year * 12 + v.month > 2026 * 12 + 10;
}
// The Nexus X5 and X5S AIO flight controllers' video side: one name and one
// board type (4722) for both on stock 18.21.17.
const isNexus = (info) => /^Ascent_Nexus_X5$/i.test(info?.name ?? '');
const nexusIssues = (info, { parsed } = {}) => (isNexus(info) && parsed && !parsed.nexus
  ? [{ level: 'error', text: 'This image has no Nexus X5 support: it would run the unit as an Ascent Lite, with the wrong radio setup.' }] : []);
const airModel = (info) => isNexus(info) ? 'Caddx Ascent Nexus X5 / X5S' : /-472-/.test(info.hardware ?? '') || /plus|\+/i.test(info.name ?? '')
  ? 'Caddx Ascent Lite+' : 'Caddx Ascent Lite';

export const ASCENT_AIR = defineDevice({
  meta: {
    id: 'ascent-air', name: 'Ascent Lite / Lite+ air unit', models: ['Ascent Lite air unit', 'Ascent Lite+ air unit', 'Ascent Nexus X5 / X5S'],
    // a catalog's image this unit can run (app.js offers no other): a Nexus only
    // one listed with its radio setup (tools/make-catalog.mjs, from parsed.nexus)
    takesImage: (info, image) => !isNexus(info) || image.nexus === true,
    // Stock's serial port, and fpvOS's bridge mode: the AR8030's boot ROM, then
    // the running chip (the serial port stays, with the updater on it).
    usb: [{ usbVendorId: 0x1d76, usbProductId: 0x0101 }, { usbVendorId: 0x4152, usbProductId: 0x8030 },
      { usbVendorId: 0x1d6b, usbProductId: 0x8030 }],
    deviceModes: keepsBridgeMode,
    readsBanks: runsFpvos,
    // fpvOS installed over stock leaves stock on the other bank, which the
    // updater switches back to from fpvOS 2026.11.beta1 on, and keeps over
    // updates when it says so (banks.js: an earlier one writes over it, and
    // refuses the switch then); else Caddx's own update, flashed here
    stockReturn: (info) => (info.banks?.keepsStock ? info.banks.other === 'stock' ? 'bank' : 'flash'
      : switchesToStockBank(info) ? 'bank-if-kept' : 'flash'),
    // an image a Nexus cannot run; a stock version not verified; an updater that would write over stock: through stock, unless it has none
    installIssues: (info, { parsed } = {}) => {
      const issues = [...nexusIssues(info, { parsed }), ...unverifiedStock(info, { parsed })];
      if (!runsFpvos(info) || !info.banks || info.banks.keepsStock || info.banks.stockGone) return issues;
      if (!switchesToStockBank(info)) {
        return [...issues, { level: 'warn', text: 'This unit\'s fpvOS is too old to keep the stock firmware on its other bank: this install writes over it. '
          + 'Caddx\'s own update, installed here, brings stock back.' }];
      }
      return [...issues, { level: 'error', action: 'stock', text: 'This unit\'s fpvOS would write over the stock firmware kept on its other bank. Switch it to stock below, then install: '
        + 'stock then stays on its bank. A unit that has no stock left says so, and the install goes on from here.' }];
    },
    // Whether a unit on this fpvOS release says it runs fpvOS (its updater's
    // device mode). Releases before fpvOS's own updater for the Lite (all up
    // to beta4) keep stock's, which answers as stock does: no telling then.
    releaseAnswers: (release) => keepsBridgeMode({ sdk: release }),
    describe: (info) => ({ model: airModel(info), fpvos: runsFpvos(info), firmware: runsFpvos(info) ? fpvosVersion(info) : stockFirmware(info) }),
    // Stock's updater (and fpvOS's up to 2026.10.beta4) in update mode, as an
    // earlier attempt left it: a power cycle starts it normally again.
    leftInUpdateMode: (info) => info.name === 'Ascent' && info.hardware === 'FPV-Edu-Sky-V0.0-0.0'
      && /^Ascent_H_Sky_\d+_\d+_\d+$/.test(info.firmware ?? ''),
    updateModeModel: 'Caddx Ascent Lite, Lite+ or Nexus X5',
    uploadName: airUploadName,
    identity: { matches: matchesAir, normalMatches: airNormalMatches, updateMatches: airUpdateMatches },
    image: aswImage({ prefix: 'Ascent_H_Sky', board: 3, parse: parseAirImage, checks: skyImageChecks }),
    notices: {
      flash: 'The air unit updates banked kernel/root/application components; boot and environment can be written in place. Keep it powered and connected until it restarts.',
      network: 'The air unit leaves serial mode until it reboots, and this page loses it.',
    },
  },
  transport: Object.freeze({ ...ASCENT_TRANSPORT, allowZeroDataAckLength: true }),
  stages: { preflash: [ASCENT_ENTER_UPDATE, VERIFY_UPDATE_MODE], flash: ASCENT_FLASH_STEPS, postflash: ASCENT_POSTFLASH_STEPS },
});
