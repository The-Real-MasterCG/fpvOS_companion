// A P1 unit (air or ground) on fpvOS from before 2026.12 goes back to stock
// before it installs: its own recovery takes the root as rootfs.cpio.gz (the
// root moved to flash in fpvOS 215bf29, 2026-12-08) and refuses these bundles
// (rootfs.squashfs) only after the clean reboot, as "installation failed;
// inspect bank selection". The page stops before that, from the version the
// unit reports (FIND_DEVICE's SDK field, the build's /etc/fpvos-version). Any
// version from 2026.12 on installs, test builds too ("2026.12.alpha11+g2c63c1b5",
// "-dirty", "2026.12.alpha11-hdz100hz"): none was built before 215bf29.
export const P1_ROOT_FROM_FLASH_RELEASE = 202612;
export function releaseCarriesRoot(sdk) {
  const m = /^(\d{4})\.(\d{1,2})(?:[.+-][\w.+-]+)?$/.exec(sdk ?? '');
  return !!m && +m[1] * 100 + +m[2] >= P1_ROOT_FROM_FLASH_RELEASE;
}

// The updater running from RAM ("clean RAM mode") may be the page's own, which
// installs these bundles and is named after 2026.11.beta1: known by its commit
// (the P1 ground's, assets/p1-gnd-updater/bootstrap-v1, 4611b3b; the P1 Air's,
// assets/p1-updater/bootstrap-v1, ea444dd; recoveries from 215bf29 on). Add
// the commit of each new one named after a version before 2026.12.
export const P1_ROOT_FROM_FLASH = Object.freeze(['215bf29', 'e66ce7c', '8f40bc8', 'ee0531f', '4611b3b', 'ea444dd']);

// The commit in "2026.11.beta1+gee0531f0", "2026.11.beta1+g70b18057-hudexpo"
// or git describe's "2026.11-3-g1234abc"; null for "development" and others.
export function fpvosCommit(sdk) {
  const m = /(?:\+|-\d+-)g([0-9a-f]{7,40})(?:-|$)/.exec(sdk ?? '');
  return m ? m[1] : null;
}

export function p1RootIssues(info, { developer = false } = {}) {
  const commit = info?.detail === 'clean RAM mode' ? fpvosCommit(info.sdk) : null;
  if (commit && P1_ROOT_FROM_FLASH.some((c) => commit.startsWith(c) || c.startsWith(commit))) return [];
  if (releaseCarriesRoot(info?.sdk)) return [];
  const running = info?.sdk ? `fpvOS ${info.sdk}` : 'an fpvOS that does not report its version';
  if (developer) {
    return [{ level: 'warn', text: `This unit runs ${running}, from before 2026.12 or with no version (its root is not on flash before fpvOS 215bf29). `
      + 'Installing anyway (?dev): a unit on older fpvOS refuses these bundles once it has restarted into its own recovery.' }];
  }
  // (its recovery refuses these bundles; ?dev installs anyway)
  // (action: the page links to the way back to stock)
  return [{ level: 'error', action: 'stock', text: 'This unit needs to be installed from its stock firmware: switch it back to stock in Configuration, then install fpvOS again.' }];
}
