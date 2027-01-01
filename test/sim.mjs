// A fake Ascent device behind a fake link, for the Node tests. It plays the
// updater's side as the PC tool expects it; what the real unit does beyond
// that is unknown, so keep this simple.

import { createHash } from 'node:crypto';
import {
  CMD, FrameParser, encodeFrame, sleep,
} from '../transports/ascent.js';
import { firmwareVersion, compareVersions } from '../firmware.js';

const te = new TextEncoder();
const td = new TextDecoder();

function struct(size, fill) {
  const p = new Uint8Array(size);
  const v = new DataView(p.buffer);
  fill({
    i32: (off, n) => v.setInt32(off, n, true),
    str: (off, s) => p.set(te.encode(s), off),
  });
  return p;
}

export class SimUnit {
  constructor(opts = {}) {
    this.opts = {
      firmware: 'Ascent_H_Sky_18_21_10',
      name: 'Ascent_H_Sky',
      hardware: 'HW_V1.0',
      serial: 'SIM0001',
      bootMs: 50,
      installSteps: 5,
      dropReply: new Set(),      // commands whose first reply is lost
      junk: false,               // send noise before replies
      split: 0,                  // deliver replies in pieces of this size
      badMd5: false,
      installFirmware: true,
      ...opts,
    };
    this.mode = 'normal';
    this.present = true;
    this.link = null;
    this.parser = new FrameParser({ maxPayload: 4 << 20 });
    this.file = null;
    this.received = [];          // commands seen
    this.status = 0;
    this.staged = new Map();
    this.starts = [];
  }

  receive(bytes) {
    for (const f of this.parser.push(bytes)) {
      if (!f.crcOk) throw new Error(`sim: bad CRC from host on ${f.cmd}`);
      this.received.push(f.cmd);
      this.handle(f);
    }
  }

  reply(f, payload = new Uint8Array(0)) {
    if (this.opts.dropReply.has(f.cmd)) {
      this.opts.dropReply.delete(f.cmd);
      return;
    }
    let out = encodeFrame({ cmd: f.cmd, seq: f.seq, payload, type: 2 });
    if (this.opts.junk) out = Uint8Array.from([...te.encode('junk\n'), ...out]);
    const link = this.link;
    const n = this.opts.split || out.length;
    // one reply after another, as a serial port sends them
    this.sending = (this.sending ?? Promise.resolve()).then(() => sleep(1)).then(async () => {
      for (let i = 0; i < out.length; i += n) {
        link?.deliver(out.slice(i, i + n));
        await sleep(0);
      }
    });
  }

  handle(f) {
    switch (f.cmd) {
      case CMD.FIND_DEVICE:
        const info = this.mode === 'unlocked' ? { ...this.opts, firmware: 'Ascent_G_Gnd_0_0_0', serial: '', hardware: 'FPV-Ascent-Gnd-485-V0.0-0.0', sdk: '0.0.0' }
          : this.mode === 'clean' ? { ...this.opts, ...this.opts.cleanInfo }
          : this.installed && this.opts.afterInstall ? { ...this.opts, ...this.opts.afterInstall } : this.opts;
        return this.reply(f, struct(300, ({ i32, str }) => {
          i32(0, 1 << 20);
          str(4, info.sdk ?? 'v1.0');
          str(36, info.name);
          i32(100, info.cpuTemp ?? 48);
          str(104, info.firmware);
          str(168, info.serial);
          str(200, info.hardware);
          i32(232, info.status ?? 0); str(236, info.detail ?? 'OK');
        }));
      case CMD.REBOOT: {
        this.reply(f);
        const mode = td.decode(f.payload).replace(/\0+$/, '');
        let next = mode === 'clean' ? 'clean' : 'normal';
        if (mode === 'normal' && this.staged.has('/factory/sirius-clean-system-flag')) {
          const flag = td.decode(this.staged.get('/factory/sirius-clean-system-flag'));
          const scriptPath = /^web:(\/usrdata\/fpvos-unlock-[a-f0-9]{32}\.sh)\n$/.exec(flag)?.[1];
          const script = scriptPath && this.staged.get(scriptPath);
          this.staged.delete('/factory/sirius-clean-system-flag');
          if (scriptPath) this.staged.delete(scriptPath);
          next = script && td.decode(script).includes('APP_VERSION=0.0.0') && !this.opts.unlockFails ? 'unlocked' : 'clean';
        }
        return this.reboot(next);
      }
      case CMD.REMOTE_UPGRADE:
        if (this.mode !== 'clean' && this.mode !== 'unlocked' && !this.opts.allowNormalPrepare) return undefined;
        this.file = null;
        return this.reply(f, struct(68, ({ i32, str }) => { i32(0, 0); str(4, 'OK'); }));
      case CMD.FILE_START: {
        const p = f.payload;
        const v = new DataView(p.buffer, p.byteOffset);
        const s = (off, len) => td.decode(p.subarray(off, off + len)).replace(/\0.*$/s, '');
        this.file = { md5: s(0, 64), length: v.getInt32(64, true), path: s(72, 128), local: s(200, 128), chunks: [] };
        this.starts.push(this.file.path);
        return this.reply(f, struct(68, ({ i32, str }) => {
          i32(0, this.opts.rejectStaging && !this.file.path.endsWith('.img') ? -1 : 0); str(4, 'OK');
        }));
      }
      case CMD.FILE_DATA: {
        this.file.chunks.push(f.payload);
        const cur = this.file.chunks.reduce((n, c) => n + c.length, 0);
        if (!this.file.path.endsWith('.img')) this.staged.set(this.file.path, new Uint8Array(Buffer.concat(this.file.chunks)));
        return this.reply(f, struct(80, ({ i32, str }) => {
          i32(0, this.opts.dataAckLength ?? f.payload.length); i32(4, this.opts.badDataCount ? cur + 1 : cur);
          i32(8, this.file.length + (this.opts.badDataTotal ? 1 : 0)); i32(12, this.opts.rejectData ? -1 : 0); str(16, this.opts.rejectData ? 'write failed' : 'OK');
        }));
      }
      case CMD.FILE_END: {
        const data = Buffer.concat(this.file.chunks);
        this.file.data = data;
        const md5 = createHash('md5').update(data).digest('hex');
        const ok = !this.opts.badMd5 && md5 === this.file.md5 && data.length === this.file.length;
        this.rollbackRejected = this.opts.enforceRollback && compareVersions(firmwareVersion(this.file.path.replace(/\.img$/, '')),
          this.mode === 'unlocked' ? [0, 0, 0] : firmwareVersion(this.opts.firmware)) < 0;
        return this.reply(f, struct(80, ({ i32, str }) => {
          i32(8, data.length); i32(12, ok ? 0 : -1); str(16, ok ? 'OK' : 'md5 check fail');
        }));
      }
      case CMD.UPGRADE_STATUS: {
        this.status = Math.min(100, this.status + Math.ceil(100 / this.opts.installSteps));
        this.reply(f, struct(72, ({ i32, str }) => {
          i32(0, this.rollbackRejected ? 0 : this.opts.installPercent ?? this.status); i32(4, this.rollbackRejected ? -6 : this.opts.installStatus ?? 0);
          str(8, this.opts.installDetail ?? (this.status >= 100 ? 'SUCCESS' : 'WRITING'));
        }));
        // goneAt: its cable pulled at that percent, never back
        if (this.opts.goneAt && this.status >= this.opts.goneAt) { this.present = false; setTimeout(() => this.link?.lost(), 5); return undefined; }
        if (this.status >= 100 && !this.rollbackRejected && !(this.opts.installStatus < 0)) {
          if (this.opts.installFirmware) this.opts.firmware = this.file.path.slice(this.file.path.lastIndexOf('/') + 1).replace(/\.img$/, '');
          this.installed = true;   // afterInstall: what it answers from then on
          // leavesUsb: it restarts into a system this protocol does not reach
          setTimeout(() => (this.opts.leavesUsb ? (this.present = false, this.link?.lost()) : this.reboot('normal')), 20);
        }
        return undefined;
      }
      // An fpvOS goggle's settings for the configurator (hud-config.js), as
      // kestrel-gnd keeps them: only when opts.config (its "current") is set.
      case CMD.GET_CONFIG:
        if (this.opts.config == null) return this.reply({ ...f, cmd: CMD.UNKNOWN });
        const shown = te.encode(this.opts.ar?.shown ?? this.opts.courses?.shown ?? this.opts.mods?.shown ?? this.opts.maps?.shown ?? this.opts.config);
        if (shown.length > 4000) return this.reply(f, struct(68, ({ i32, str }) => { i32(0, -1); str(4, 'settings not readable'); }));   // (CONFIG_MAX of its updater)
        return this.reply(f, Uint8Array.from([0, 0, 0, 0, ...shown]));
      case CMD.SET_CONFIG: {
        if (this.opts.config == null) return this.reply({ ...f, cmd: CMD.UNKNOWN });
        this.configSet = td.decode(f.payload);
        // opts.ar: its AR page (ar-goggle.mjs); opts.courses: its AR courses (courses-goggle.mjs); opts.mods: its AR mods (mods-goggle.mjs); opts.maps: its maps for them (maps-goggle.mjs)
        const did = [this.opts.ar, this.opts.courses, this.opts.mods, this.opts.maps].map((p) => p?.set(this.configSet) ?? null).filter((x) => x !== null);
        const said = did.length ? did.find(Boolean) ?? '' : null;
        if (said !== null) return this.reply(f, struct(68, ({ i32, str }) => { i32(0, said ? -1 : 0); str(4, said || 'OK'); }));
        const refuse = this.opts.configRefuse?.(this.configSet);
        if (!refuse) {
          for (const line of this.configSet.split('\n')) {
            const m = /^(canopy_\w+|hud_height|hud_inset|ui_scale): (-?\w+)$/.exec(line);
            if (!m) continue;
            const value = m[2] === 'default' ? this.opts.configDefaults?.[m[1]] ?? m[2] : m[2];
            this.opts.config = this.opts.config.replace(new RegExp(`^${m[1]}: .*$`, 'm'), `${m[1]}: ${value}`);
          }
        }
        return this.reply(f, struct(68, ({ i32, str }) => { i32(0, refuse ? -1 : 0); str(4, refuse || 'OK'); }));
      }
      // The GT Pro's settings over a flash (kept-settings.js): opts.kept is what
      // it says, opts.keptRefuse why it does not take them back.
      // banks.js: opts.banks is what the other bank holds; an updater from before it does not know
      case CMD.BANKS:
        if (this.opts.banks == null) return this.reply({ ...f, cmd: CMD.UNKNOWN });
        return this.reply(f, Uint8Array.from([0, 0, 0, 0, ...te.encode(`keeps-stock 1\nbank 1\nother ${this.opts.banks}\n`)]));
      case CMD.KEEP_SAVE:
        if (this.opts.kept == null) return this.reply({ ...f, cmd: CMD.UNKNOWN });
        return this.reply(f, Uint8Array.from([0, 0, 0, 0, ...te.encode(this.opts.kept)]));
      case CMD.KEEP_RESTORE: {
        const why = this.opts.keptRefuse;
        this.reply(f, struct(68, ({ i32, str }) => { i32(0, why ? -1 : 0); str(4, why || 'OK'); }));
        if (why) return undefined;
        this.opts.kept = td.decode(f.payload).replace('fresh yes', 'fresh no');
        return this.reboot('normal');
      }
      default:
        return this.reply({ ...f, cmd: CMD.UNKNOWN });
    }
  }

  reboot(mode) {
    setTimeout(() => {
      this.present = false;
      this.link?.lost();
      setTimeout(() => { this.mode = mode; this.present = true; }, this.opts.bootMs);
    }, 10);
  }
}

export class SimLink {
  constructor(unit) {
    this.unit = unit;
    this.onBytes = null;
    this.onClose = null;
    this.closed = Promise.resolve();
    this.isOpen = false;
  }

  async open() {
    if (!this.unit.present) throw new Error('sim: no device');
    this.isOpen = true;
    this.unit.link = this;
    this.unit.parser.reset();
    this.closed = new Promise((r) => { this.markClosed = r; });
  }

  deliver(bytes) { if (this.isOpen) this.onBytes?.(bytes); }

  lost() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.markClosed();
    this.onClose?.();
  }

  async write(bytes) {
    if (!this.isOpen) throw new Error('sim: port closed');
    this.unit.receive(bytes);
  }

  async close() { this.lost(); }

  async reopen({ timeoutMs = 5000 } = {}) {
    await this.close();
    const deadline = Date.now() + Math.min(timeoutMs, this.unit.opts.reopenCapMs ?? Infinity);
    while (Date.now() < deadline) {
      try { return await this.open(); } catch { await sleep(10); }
    }
    throw new Error('sim: the unit did not come back');
  }
}

// A Caddx Ascent VRX Pro running fpvOS from its SD card, as fpvOS's own updater
// answers (fpvos-update's receiver.c with the ascent-vrx-pro backend, card.c):
// not stock's dialect. It takes an update of the card while fpvOS runs, on the
// copy it is not running from, and starts that copy at its next restart.
//   cardUpdate: false   an fpvOS from before updates over USB (2026.12.beta2)
//   cardRefuses: TEXT   a card it cannot update, and why
//   installFails: TEXT  the write fails with that reason (nothing is switched)
//   staysOld: true      it restarts into the copy it ran before
//   goneAt: N           its cable pulled at that percent of the write
const CARD_BOARD = 1448237136, CARD_NAMES = ['manifest', 'boot.fit', 'rootfs.xz'], CARD_LIMITS = [4096, 33554432, 201326592];
const CARD_PHASES = [[3, 'checking the update'], [8, 'writing the boot image'], [40, 'writing the system'],
  [75, 'checking what the card holds'], [88, 'copying the settings'], [95, 'switching to the new system']];
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

// What card.c makes of an update: null, or why it does not take it.
export function cardUpdateProblem(data) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 512 || td.decode(data.subarray(0, 8)) !== 'FPVOSUP1' || v.getUint32(8, true) !== 1
    || v.getUint32(12, true) !== CARD_BOARD || v.getUint32(16, true) !== data.length || v.getUint32(20, true) !== 3
    || v.getUint32(88, true) !== 0) return 'not an update for this unit';
  const parts = [];
  for (let i = 0, at = 512; i < 3; i++) {
    const o = 96 + 104 * i, size = v.getUint32(o + 32, true);
    const name = td.decode(data.subarray(o, o + 32)).replace(/\0.*$/s, '');
    if (name !== CARD_NAMES[i] || !size || size > CARD_LIMITS[i] || at + size > data.length) return 'not an update for this unit';
    const part = data.subarray(at, at + size);
    if (sha256(part) !== td.decode(data.subarray(o + 36, o + 100))) return `the update is damaged (${name})`;
    parts.push(part); at += size;
  }
  const text = td.decode(parts[0]);
  const get = (key) => new RegExp(`^${key} (\\S+)$`, 'm').exec(text)?.[1];
  if (!text.startsWith('fpvos-card-update 1\n') || get('boot-size') !== String(parts[1].length)
    || get('boot-sha256') !== sha256(parts[1]) || !/^\d+$/.test(get('root-size') ?? '')
    || !/^[a-f0-9]{64}$/.test(get('root-sha256') ?? '')) return 'the update\'s manifest does not match its parts';
  // an xz stream: the root is unpacked onto the card, and its hash checked there
  if (parts[2].length < 12 || !parts[2].subarray(0, 6).every((n, i) => n === [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0][i])) return 'the system in the update did not unpack';
  return null;
}

export class SimCardUnit {
  constructor(opts = {}) {
    this.opts = { version: '2026.12.beta2', installed: 'a'.repeat(64), cardUpdate: true, root: 'A', boot: 'X', bootMs: 50, ...opts };
    this.mode = 'normal';        // or 'clean': kestrel stopped, an update may come
    this.present = true;
    this.link = null;
    this.parser = new FrameParser({ maxPayload: 4 << 20 });
    this.received = [];
    this.file = null;
    this.install = null;         // { step } while it writes, { done } or { failed } after
    this.pending = null;         // the copy the next restart starts: { installed, root, boot }
    this.restarts = 0;
  }

  receive(bytes) {
    for (const f of this.parser.push(bytes)) {
      if (!f.crcOk) throw new Error(`sim: bad CRC from host on ${f.cmd}`);
      this.received.push(f.cmd);
      this.handle(f);
    }
  }

  reply(f, payload = new Uint8Array(0)) {
    const out = encodeFrame({ cmd: f.cmd, seq: f.seq, payload, type: 2 });
    const link = this.link;
    this.sending = (this.sending ?? Promise.resolve()).then(() => sleep(1)).then(() => link?.deliver(out));
  }

  ack(f, status, text) { this.reply(f, struct(68, ({ i32, str }) => { i32(0, status); str(4, text); })); }

  handle(f) {
    const o = this.opts;
    switch (f.cmd) {
      case CMD.FIND_DEVICE:
        return this.reply(f, struct(300, ({ i32, str }) => {
          i32(0, 1 << 20); str(4, o.version); str(36, 'fpvOS updater'); str(68, 'caddx,ascent-vrx-pro');
          str(104, o.installed ?? 'fpvOS unsigned development updates'); str(168, 'fpvos-ascent-vrx-pro'); str(200, 'ASCENT_VRX_PRO');
          // (while its installer writes, and once it is done, the receiver says the installer's last word in place of its mode: receiver.c)
          str(236, this.install?.step != null ? CARD_PHASES[Math.max(0, this.install.step - 1)][1] : this.install?.done ? 'installed: restart to run it'
            : this.mode === 'clean' ? 'clean RAM mode' : 'normal mode');
        }));
      case CMD.REBOOT: {
        const request = td.decode(f.payload).replace(/\0.*$/s, '');
        if (this.install?.step != null) return this.ack(f, -1, 'Update operation active; query status');
        if (request === 'clean' || request === 'update') {
          // the helper's clean: the card is looked at before anything is stopped
          if (!o.cardUpdate) return this.ack(f, -1, 'fpvos-update: no update over USB on this board');
          if (o.cardRefuses) return this.ack(f, -1, o.cardRefuses);
          if (this.pending) return this.ack(f, -1, 'an update is already installed: restart the goggles first');
          this.mode = 'clean';
          return this.ack(f, 0, 'OK');
        }
        if (request === 'reboot' || request === '' || request === 'normal' && this.mode === 'clean') {
          this.ack(f, 0, request === 'normal' ? 'rebooting into normal mode' : 'rebooting');
          return this.reboot();
        }
        return this.ack(f, 0, 'OK');   // bridge, normal: fpvOS_usb's modes, no restart here
      }
      case CMD.BANKS:
        // an fpvOS without the card backend has no such command
        if (!o.cardUpdate) return this.ack(f, -1, 'enter clean mode first');
        // not answered while the installer writes, nor once the table is switched and the kernel still runs the copy from before (card.c layout_read)
        if (this.install?.step != null) return this.ack(f, -1, 'Update operation active; query status');
        if (o.cardRefuses || this.pending) return this.ack(f, -1, 'the booted bank is unknown');
        return this.reply(f, Uint8Array.from([0, 0, 0, 0, ...te.encode(`keeps-stock 1\ncard-update 1\nroot ${o.root}\nboot ${o.boot}\n`)]));
      case CMD.REMOTE_UPGRADE:
        if (this.mode !== 'clean') return this.ack(f, -1, 'enter clean mode first');
        this.file = null; this.install = null;
        return this.ack(f, 0, 'OK');
      case CMD.FILE_START: {
        if (this.mode !== 'clean') return this.ack(f, -1, 'enter clean mode first');
        const p = f.payload, v = new DataView(p.buffer, p.byteOffset);
        const s = (off, len) => td.decode(p.subarray(off, off + len)).replace(/\0.*$/s, '');
        this.file = { md5: s(0, 64), length: v.getInt32(64, true), path: s(72, 128), chunks: [], got: 0 };
        if (!['/tmp/pc/fpvos.fwu', '/tmp/pc/fpvos.verify'].includes(this.file.path) || this.file.length < 512
          || this.file.length > 234885632 + 512) { this.file = null; return this.ack(f, -1, 'invalid size or destination'); }
        return this.ack(f, 0, 'OK');
      }
      case CMD.FILE_DATA: {
        if (!this.file) return this.ack(f, -1, 'enter clean mode first');
        this.file.chunks.push(f.payload); this.file.got += f.payload.length;
        return this.reply(f, struct(80, ({ i32, str }) => { i32(0, f.payload.length); i32(4, this.file.got); i32(8, this.file.length); str(16, 'OK'); }));
      }
      case CMD.FILE_END: {
        const data = new Uint8Array(Buffer.concat(this.file.chunks));
        const ok = data.length === this.file.length && createHash('md5').update(data).digest('hex') === this.file.md5;
        this.install = ok ? { step: 0, data } : { failed: 'MD5 mismatch' };
        return this.reply(f, struct(80, ({ i32, str }) => {
          i32(4, data.length); i32(8, this.file.length); i32(12, ok ? 0 : -1); str(16, ok ? 'transfer verified; query status' : 'MD5 mismatch');
        }));
      }
      case CMD.UPGRADE_STATUS: {
        const i = this.install;
        const say = (percent, status, text) => this.reply(f, struct(72, ({ i32, str }) => { i32(0, percent); i32(4, status); str(8, text); }));
        if (!i) return say(0, 0, this.mode === 'clean' ? 'clean RAM mode' : 'normal mode');
        if (i.failed) return say(0, -1, i.failed);
        if (i.done) return say(100, 4, 'installed: restart to run it');
        const [percent, text] = CARD_PHASES[i.step];
        // the update is checked first, and a bad one writes nothing
        const why = i.step === 0 ? cardUpdateProblem(i.data) : i.step === 2 ? o.installFails : null;
        if (why) { this.install = { failed: why }; return say(0, -1, why); }
        if (o.goneAt && percent >= o.goneAt) { this.present = false; setTimeout(() => this.link?.lost(), 5); return undefined; }
        if (++i.step === CARD_PHASES.length) {
          // the table is switched: the next restart starts the other copy
          this.pending = { installed: sha256(i.data), root: o.root === 'A' ? 'B' : 'A', boot: o.boot === 'X' ? 'Y' : 'X',
            version: /^version (\S+)$/m.exec(td.decode(i.data.subarray(512, 512 + 4096)))?.[1] ?? o.version };
          this.install = { done: true };
        }
        return say(percent, 3, text);
      }
      default:
        return this.reply({ ...f, cmd: CMD.UNKNOWN });
    }
  }

  reboot() {
    setTimeout(() => {
      this.present = false;
      this.link?.lost();
      setTimeout(() => {
        if (this.pending && !this.opts.staysOld) Object.assign(this.opts, this.pending);
        this.pending = null; this.install = null; this.file = null;
        this.mode = 'normal'; this.restarts++; this.present = true;
      }, this.opts.bootMs);
    }, 10);
  }
}

export async function openSimulatedDevice(profile, opts = {}, log, Unit = SimUnit) {
  const unit = new Unit(opts), link = new SimLink(unit);
  await link.open();
  const session = profile.transport.protocol.createSession(link, log, profile.transport);
  return { unit, link, session, info: await session.deviceInfo() };
}
