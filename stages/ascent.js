// Predefined sequential operations for the shared Ascent updater protocol.
import { CMD, encodeFileStart, parseFileAck, parseUpgradeStatus, sendFileChunks,
  rebootIntoUpdateMode, sleep, withTimeout, LinkLostError, TimeoutError } from '../transports/ascent.js';

export async function ASCENT_ENTER_UPDATE(ctx) {
  ctx.runtime.updateMode = 'clean';
  ctx.runtime.updateInfo = await rebootIntoUpdateMode(ctx.session, {
    timeoutMs: ctx.profile.transport.timeouts.updateBoot, signal: ctx.signal,
    progress: ctx.report.progress, log: ctx.report.log,
  });
}

export function VERIFY_UPDATE_MODE(ctx) {
  const { identity } = ctx.profile.meta;
  const current = ctx.runtime.updateInfo;
  // The update-mode predicate owns the complete identity check: a clean
  // updater can report a different model name from its normal-mode firmware.
  if (!current || !identity.updateMatches(current, ctx.originalDevice, ctx.runtime.updateMode)) {
    throw new Error('The reconnected device does not match the original hardware profile/identity.');
  }
  ctx.runtime.updateVerified = true;
  ctx.runtime.critical = false;
  if (ctx.runtime.updateMode === 'unlock') {
    ctx.report.log(`Verified ${ctx.profile.meta.name} preflash unlock and clean-mode identity.`);
    ctx.step('unlock', 0.05, `Verified unlocked update daemon (version ${current.sdk})`);
  } else if (!identity.normalMatches(current, ctx.originalDevice)) {
    ctx.report.log('Clean updater uses placeholder factory fields; matched the documented profile identity.', 'warn');
  }
  ctx.checkCancelled();
}

export async function ASCENT_START_FIRMWARE(ctx) {
  ctx.step('clean', 0.06, 'Starting the update');
  await ctx.session.request(CMD.REMOTE_UPGRADE, undefined, { timeoutMs: 30000 });
  ctx.checkCancelled();
  const { bytes, md5, parsed } = ctx.image;
  const sendAs = ctx.profile.meta.uploadName?.(ctx.originalDevice, parsed) ?? null;
  const name = ctx.runtime.remoteName = sendAs ?? parsed.remoteName;
  const remotePath = `/tmp/pc/${name}`;
  ctx.step('upload', 0.08, 'Sending the firmware');
  if (sendAs) ctx.report.log(`sending the ${parsed.versionText} image as ${sendAs}, the name the unit's ${ctx.originalDevice.firmware.replace(/^Ascent_H_Sky_/, '').replaceAll('_', '.')} updater takes`);
  ctx.report.log(`file ${remotePath}, ${bytes.length} bytes, md5 ${md5}`);
  await ctx.session.request(CMD.FILE_START, encodeFileStart({ md5hex: md5, length: bytes.length,
    remotePath, localPath: `/fpvos-flasher/${name}` }));
  await sleep(100);
}

export async function ASCENT_SEND_FIRMWARE(ctx) {
  await sendFileChunks(ctx.session, { bytes: ctx.image.bytes, chunkSize: ctx.plan.chunkSize,
    timeoutMs: ctx.options.dataTimeoutMs ?? ctx.profile.transport.timeouts.data, signal: ctx.signal,
    allowZeroLength: ctx.profile.transport.allowZeroDataAckLength === true,
    onChunk: ({ index, sent, ack }) => {
      ctx.report.log(`chunk ${index}: length ${ack.length}, unit has ${ack.cursize}/${ack.totalsize}, status ${ack.status} ${ack.detail}`, 'debug');
      ctx.step('upload', 0.08 + 0.72 * sent / ctx.image.bytes.length,
        `Sending the firmware (${Math.round(100 * sent / ctx.image.bytes.length)}%)`);
    } });
}

export async function ASCENT_FINALIZE_FIRMWARE(ctx) {
  ctx.checkCancelled();
  // FileEnd can start programming before its acknowledgment. Disable further
  // cancellation before sending it, not only after the reply arrives.
  ctx.runtime.updateTriggered = true;
  ctx.step('upload', 0.8, 'Unit is checking the file');
  // Single-shot, as on the fpvOS path: a second FileEnd may start a second write
  // while the first is programming the flash. A lost ACK goes to status polling.
  let f;
  try {
    f = await ctx.session.request(CMD.FILE_END, undefined, { timeoutMs: 60000, retryMs: 0 });
  } catch (e) {
    if (!(e instanceof TimeoutError)) throw e;
    ctx.report.log('The file-end reply was lost; querying the install status without resending it.', 'warn');
    return;
  }
  const end = parseFileAck(f.payload);
  ctx.report.log(`file end: status ${end.status}, "${end.detail}"`);
  if (end.status !== 0 || end.detail !== 'OK') throw new Error(`The unit rejected the file: ${end.detail || `status ${end.status}`}`);
}

export async function ASCENT_WAIT_INSTALL(ctx) {
  ctx.step('install', 0.82, 'Writing the firmware to flash');
  const started = Date.now();
  let last = '', percent = -1;
  for (;;) {
    let s;
    try {
      await sleep(ctx.profile.transport.timeouts.poll);
      s = parseUpgradeStatus((await ctx.session.request(CMD.UPGRADE_STATUS)).payload);
    } catch (e) {
      // stock restarts before it reports 100%: taken as the restart, and held to
      // the unit coming back (VERIFY_INSTALLED_FIRMWARE), since a pulled cable looks the same
      if (e instanceof LinkLostError && percent >= 90) { ctx.report.log(`unit went away at ${percent}%`, 'warn'); ctx.runtime.lostAt = percent; break; }
      throw e;
    }
    const now = `${s.percent}% status ${s.status} ${s.detail}`;
    if (now !== last) { ctx.report.log(`install: ${now}`); last = now; }
    if (!Number.isInteger(s.percent) || !Number.isInteger(s.status)) throw new Error('The unit sent a malformed update-status reply.');
    if (s.status < 0) throw new Error(`The unit reports update failure (status ${s.status})${s.detail ? `: ${s.detail}` : '.'}`);
    percent = s.percent;
    if (/fail|error|err\b/i.test(s.detail)) throw new Error(`The unit reports: ${s.detail}`);
    if (s.percent > 99) break;
    if (Date.now() - started > ctx.profile.transport.timeouts.install) throw new TimeoutError('The install did not finish within 10 minutes.');
    ctx.step('install', 0.82 + 0.16 * Math.max(0, Math.min(99, s.percent)) / 100,
      `Writing the firmware to flash (${Math.max(0, s.percent)}%)`);
  }
  ctx.runtime.installComplete = true;
}

export async function ASCENT_RECONNECT(ctx) {
  ctx.step('restart', 0.98, 'Unit is restarting');
  const link = ctx.session.link;
  try {
    await withTimeout(link.closed, ctx.profile.transport.timeouts.reboot, 'The unit did not restart after the update.');
    ctx.session.reset();
    await link.reopen({ timeoutMs: ctx.profile.transport.timeouts.normalBoot });
    ctx.session.attach(link);
    await sleep(500);
    ctx.runtime.finalInfo = await ctx.session.deviceInfo({ timeoutMs: 15000 });
    ctx.report.log(`unit reports firmware "${ctx.runtime.finalInfo.firmware}"`);
  } catch (e) {
    ctx.report.log(`could not read the unit after the update: ${e.message}`, 'warn');
    ctx.runtime.finalInfo = null;
  }
}

export function VERIFY_INSTALLED_FIRMWARE(ctx) {
  const after = ctx.runtime.finalInfo;
  // gone before it reported the end, and not back: nothing says the install
  // finished (91-97% is still writing flash on a Lite), so nothing is claimed
  if (!after && ctx.runtime.lostAt != null) {
    throw new Error(`The unit went away at ${ctx.runtime.lostAt}% and did not come back, so the install could not be checked. `
      + 'It may still be writing: leave it powered for 10 minutes, then unplug it and its power, plug it back in and press Connect to see what it runs.');
  }
  if (after) {
    if (!ctx.profile.meta.identity.matches(after) || !ctx.profile.meta.identity.normalMatches(after, ctx.originalDevice)) {
      const identity = ({ name, hardware, serial }) => JSON.stringify({ name, hardware, serial });
      throw new Error(`The reconnected device does not match the original hardware profile/identity. Before: ${identity(ctx.originalDevice)}; after: ${identity(after)}.`);
    }
    // a renamed image may report either name: stock's updater records the file's
    const names = [ctx.image.parsed.remoteName, ctx.runtime.remoteName].filter(Boolean).map((n) => n.replace(/\.img$/, ''));
    if (!names.includes(after.firmware)) {
      throw new Error(`Installed firmware does not match the requested image: ${after.firmware || 'unknown'}.`);
    }
  }
  ctx.runtime.postflashVerified = true;
}

// For an fpvOS that comes back under another USB id (the GT Pro's): a port this
// page was given before, stock's or fpvOS's, may open, and then the unit says
// what it runs. When none does, all went well too: stock would be back on the
// port it had. No port is asked for.
export async function ASCENT_LEAVES_STOCK(ctx) {
  ctx.step('restart', 0.98, 'Unit is restarting into fpvOS');
  const link = ctx.session.link, { reboot, stockBack } = ctx.profile.transport.timeouts;
  await withTimeout(link.closed, reboot, 'The unit did not restart after the update.');
  ctx.session.reset();
  const { onNeedPort } = link, { usb, identity, describe } = ctx.profile.meta;
  const listed = (info, ids) => ids.some((u) => u.usbVendorId === info.usbVendorId && u.usbProductId === info.usbProductId);
  link.onNeedPort = null;
  try {
    await link.reopen({ timeoutMs: stockBack, filters: usb, acceptPort: (info) => listed(info, usb),
      // stock's port is this unit's, whatever it answers (below). fpvOS's is
      // shared with other units on fpvOS: only this one is taken there.
      acceptDevice: async () => {
        if (listed(link.port.getInfo(), usb.slice(0, 1))) return true;
        ctx.session.reset();
        ctx.session.attach(link);
        const now = await ctx.session.deviceInfo({ timeoutMs: 10000 }).catch(() => null);
        return !!now && describe(now).fpvos && identity.normalMatches(now, ctx.originalDevice);
      } });
  } catch (e) {
    if (/did not come back/.test(e.message)) {
      // gone before it said it was done: a pulled cable looks the same
      if (ctx.runtime.lostAt != null) {
        throw new Error(`The unit went away at ${ctx.runtime.lostAt}%, before it said the install was done, and stock did not come back. `
          + `It may run fpvOS or still be writing: leave it powered for 10 minutes. ${ctx.profile.meta.afterFlash ?? ''}`.trim());
      }
      ctx.report.log(`stock did not come back within ${stockBack / 1000} s, as expected`);
      ctx.runtime.postflashVerified = true;
      return;
    }
    throw new Error(`The unit is back on stock's USB port instead of fpvOS's: ${e.message}`);
  } finally {
    link.onNeedPort = onNeedPort;
  }
  ctx.session.attach(link);
  await sleep(500);
  const now = await ctx.session.deviceInfo({ timeoutMs: 15000 }).catch(() => ({})), { firmware } = now;
  if (firmware && ctx.profile.meta.identity.matches(now) && ctx.profile.meta.describe(now).fpvos) {
    ctx.runtime.finalInfo = now;
    ctx.runtime.postflashVerified = true;
    return;
  }
  throw new Error(firmware ? `The unit restarted on stock (${firmware}), not on fpvOS: the update did not take.`
    : 'The unit is back on stock\'s USB port and does not answer: it does not run fpvOS. Unplug it and its power, plug it back in and press Connect.');
}

// Such a unit already on fpvOS comes back on the port it left; from stock it
// does not.
export async function ASCENT_BACK_ON_FPVOS(ctx) {
  if (!ctx.profile.meta.describe(ctx.originalDevice).fpvos) return ASCENT_LEAVES_STOCK(ctx);
  await ASCENT_RECONNECT(ctx);
  return VERIFY_INSTALLED_FIRMWARE(ctx);
}

export const ASCENT_FLASH_STEPS = Object.freeze([ASCENT_START_FIRMWARE, ASCENT_SEND_FIRMWARE, ASCENT_FINALIZE_FIRMWARE, ASCENT_WAIT_INSTALL]);
export const ASCENT_POSTFLASH_STEPS = Object.freeze([ASCENT_RECONNECT, VERIFY_INSTALLED_FIRMWARE]);
