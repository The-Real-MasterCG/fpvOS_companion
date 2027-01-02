// HGLRC Draco Lite Air Unit (AR9311 VTX) running the fpvOS update service
// (USB 1d6b:0104), either installed fpvOS or the clean RAM recovery. Same
// framing and service as the Draco A2 Pro Air's profile; the board reports
// hardware "DRACO_LITE_AIR_SKY" and serial "fpvos-draco-lite-air" to
// FIND_DEVICE (fpvOS's
// br-external/package/fpvos-update/backends/draco-lite-air/profile.json).
//
// A full fpvOS .fwu (board 1145123404) installs on the bank fpvOS's updater
// picks - the one already holding fpvOS, else the one not booted - and the
// other keeps what it holds, so a power cut still boots what it did before.
// Factory calibration, the environment and U-Boot are never written.
//
// A stock unit enumerates as an Artosyn Sirius composite gadget (1d6b:0101,
// the P1's own stock port, at 192.168.3.98, or .99 on the V2.1.0 LITE+), not
// on this service. Connect
// recognises that port and prepares the unit from the browser (the Sirius
// reboot packet into the U-Boot download gadget, then the fpvOS RAM recovery
// over WebHID - the same v2 bootloader the Draco family uses, whose stock
// U-Boot carries the same fingerprint hashes); once it runs fpvOS or the
// clean recovery, this profile installs from there. The desktop app first
// tries fpvOS's installer over stock's USB network and SSH, as on the Draco
// A2 Pro Air (stages/p1-ssh-bootstrap.js). Its stock is the LITE+
// (HGLRC_AirTurbo_V2.0.0B02, HGLRC_AirTurbo_V2.1.0B01) and TURBO
// (HGLRC_TURBO_V2.0.0B01) builds, told apart from the P1 Air's and the Pro
// Air's by the version, not the product (P1_SKY on 2.0.0, A1_SKY on V2.1.0).
import { ASCENT_TRANSPORT, ASCENT_PROTOCOL, deviceModeOf } from '../transports/ascent.js';
import { defineDevice, fpvosVersion } from './common.js';
import { FPVOS_PREPARE, FPVOS_TRANSFER, FPVOS_INSTALL, FPVOS_REBOOT_VERIFY } from '../stages/fpvos.js';
import { SEND_LOCATION } from '../stages/location.js';
import { enterDracoLiteAirBootloader, prepareDracoLiteAirRecovery, loadDracoLiteAirRecovery, P1_STOCK_USB, P1_HID_FILTER } from '../stages/p1-bootstrap.js';
import { loadDracoLiteAirBootstrap, stageP1Installer, DRACO_LITE_AIR_SSH_SECRET } from '../stages/p1-ssh-bootstrap.js';
import { parseFpvosBundle as parseBundle, bundleForBoard } from './fpvos-bundle.js';

export const parseFpvosBundle = (bytes) => parseBundle(bytes, {
  board: 1145123404, boardName: 'fpvOS HGLRC Draco Lite Air', maxSize: 16777216,
  // fpvOS's backends/draco-lite-air/profile.json: kernel, device tree and the
  // squashfs root the unit mounts from flash (UBI in the installed bank), up
  // to 8 MiB.
  names: ['kernel.img', 'hglrc-draco-lite-air.dtb', 'rootfs.squashfs'],
  limits: [6291456, 61440, 8388608],
});

export const matchesFpvosDracoLiteAir = (info) => info.name === 'fpvOS updater'
  && info.hardware === 'DRACO_LITE_AIR_SKY' && info.serial === 'fpvos-draco-lite-air' && info.status === 0;

export const FPVOS_DRACO_LITE_AIR = defineDevice({
  meta: {
    // fpvOS and its recovery answer SSH here (root/root): fpvos-diag's report
    diagnostics: Object.freeze({ host: '192.168.2.1' }),
    id: 'fpvos-draco-lite-air', name: 'HGLRC Draco Lite Air · fpvOS',
    models: ['HGLRC Draco Lite Air · Stock', 'HGLRC Draco Lite Air · fpvOS'],
    // fpvOS's serial port, and in bridge mode (fpvOS_usb) the AR8030's boot ROM,
    // then the running chip, the serial port kept with the updater on it
    usb: [{ usbVendorId: 0x1d6b, usbProductId: 0x0104 }, { usbVendorId: 0x4152, usbProductId: 0x8030 },
      { usbVendorId: 0x1d6b, usbProductId: 0x8030 }],
    deviceVersion: () => null,
    // normal and bridge mode where the updater names its mode (fpvOS from
    // 2026.11 with fpvOS_usb); bridge lasts until the unit restarts
    deviceModes: (info) => deviceModeOf(info) !== null,
    // stock stays on the other bank: the updater's "stock" request selects it
    // and restarts (fpvos-update nand stock)
    stockReturn: 'bank',
    // the install picks a bank and leaves the other as it is; the recovery
    // install never writes the stock bank
    preparation: Object.freeze({ enterBootloader: enterDracoLiteAirBootloader, loadRecovery: prepareDracoLiteAirRecovery, loadAssets: loadDracoLiteAirRecovery,
      ssh: Object.freeze({ loadAssets: loadDracoLiteAirBootstrap, stage: stageP1Installer, secret: DRACO_LITE_AIR_SSH_SECRET,
        modules: Object.freeze({ net: 1, ssh: 1 }), passwordLabel: 'Stock\'s root password' }),
      serialFilter: P1_STOCK_USB, hidFilter: P1_HID_FILTER, stockVersions: Object.freeze(['2.1.2']),
      // carried from the Draco family: its stock U-Boot is the same v2 loader
      // (the same fingerprint hashes) - bench-confirm on the Lite Air unit
      stockVersion: '2.1.2',
      // as normalBoot below: its recovery can take minutes to answer
      recoveryWait: 240000,
      // its recovery's short name for it: "Draco Lite", as the whole line has
      // to fit the 59 characters the receiver keeps beside "P1 ground unit"
      // (preparationNamed)
      calledBy: Object.freeze({ label: 'Draco Lite', name: 'HGLRC Draco Lite Air' }),
      ui: Object.freeze({ name: 'HGLRC Draco Lite Air', title: 'Stock HGLRC Draco Lite Air',
        confirm: 'This is an HGLRC Draco Lite Air, on its stock firmware (the LITE+ or TURBO build). fpvOS supports its SC231AI camera and the OS04J10 (A2) module; an IR (A1) camera is not supported yet: do not install it on a unit that has one.',
        ask: 'Prepare this unit in the browser and install fpvOS? Only for a unit with the SC231AI or the OS04J10 (A2) camera: the IR (A1) camera is not supported yet. Keep external power connected throughout. Nothing is written to flash yet; the bootloader is checked first, and stock stays in its bank.',
        restart: '1. Restart stock Draco Lite Air', load: '2. Load Draco Lite Air recovery', serialName: 'Draco Lite Air' }) }),
    describe: (info) => ({ model: 'HGLRC Draco Lite Air', fpvos: true, firmware: fpvosVersion(info) }),
    identity: { matches: matchesFpvosDracoLiteAir, normalMatches: (a, b) => matchesFpvosDracoLiteAir(a) && matchesFpvosDracoLiteAir(b) },
    image: { pattern: /\.fwu$/i, detect: (b) => bundleForBoard(b, 1145123404), parse: parseFpvosBundle,
      columns: ['Component', 'Size', 'Offset', 'Update flag'],
      checks: (p) => [['Bundle SHA-256', p.sha256 ?? ''], ['Operation', 'Install fpvOS']] },
    notices: { flash: 'Only for a unit with the SC231AI or the OS04J10 (A2) camera. A stock unit is prepared from this page first (Connect, then the two steps in the Device panel); an fpvOS or clean-recovery unit installs directly. Keep external power connected throughout. The install writes the bank fpvOS\'s updater picks - the one already holding fpvOS, else the one not booted - and leaves the other as it is, so a power cut still boots what it did before; factory calibration, the environment and U-Boot are never written. Settings and pairing are preserved. Unsigned development firmware; keep a verified backup and a working U-Boot RAM recovery path.' },
  },
  transport: Object.freeze({ ...ASCENT_TRANSPORT, strictReplies: true,
    protocol: Object.freeze({ createSession: ASCENT_PROTOCOL.createSession, deviceMode: ASCENT_PROTOCOL.deviceMode }),
    timeouts: Object.freeze({ ...ASCENT_TRANSPORT.timeouts, connect: 30000, install: 15 * 60000,
      // fpvOS's Draco Lite Air updater can leave the receiver silent for minutes
      // around its clean-mode reboot (tools/fpvos-update/client.py gives it
      // 180 s there); the reconnects after it get the same room here
      normalBoot: 240000 }) }),
  stages: { preflash: [FPVOS_PREPARE], flash: [FPVOS_TRANSFER, FPVOS_INSTALL], postflash: [FPVOS_REBOOT_VERIFY, SEND_LOCATION] },
});