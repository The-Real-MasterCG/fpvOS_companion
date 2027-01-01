HGLRC Draco GND browser recovery
================================

This recovery, built from the fpvOS commit in manifest.json, has NOT yet run
on a Draco. Builds before it did: fpvOS e38ed09d on one unit on stock
HGLRC_VRXPro_V2.0.0B07 (a contributor, 2026-12-14: the browser preparation,
the install, the reboot verification, HDMI at 1080p and the Open8030 radio
firmware upload), and 2b268a97 on a contributor's (2026-12-31: install from
stock, back to stock, install again). recovery-init refuses a unit whose flash
holds the SteadyDigital's stock.

The files, pinned by manifest.json, which stages/p1-bootstrap.js pins:

  kernel.img          The fpvOS Draco recovery kernel: build.sh draco
                      recovery of the fpvOS commit in manifest.json
                      - the installed kernel's driver set with its embedded
                      recovery initramfs compressed xz, wrapped in the
                      OTRA/uImage format of post-image.sh, for the v2
                      loader's RAM destinations (0x24400000 / 0x22080000 /
                      0x26000000) and bootm.

  hglrc-draco.dtb     The fixed LT9611 device tree of the installed system.

  recovery-init       The browser recovery override: the fpvOS recovery
                      init with its NAND-root branch disabled, so preparing
                      always enters the clean RAM recovery (the bank may
                      hold an installed fpvOS the init must not boot).

  recovery-initrd.img recovery-init packaged as the /init of a uImage-wrapped
                      gzip cpio (the bootloader's ramdisk path expects the
                      uImage wrapper). Built deterministically by
                      tools/package-fpvos-draco-recovery.py, whose --check
                      verifies this directory.

The manifest's v2 bootloader fingerprints are the hashes of the U-Boot's
code windows under the page's read order (a read-only magic check, the
probe frames, a count=8 magic read, then the count=16 fingerprint reads).
A count=16 magic read hashes differently, so the manifest carries the
browser-order values - the same ones the SteadyDigital's v2 manifest
carries: this U-Boot answers the standard v2 layout.

bootstrap-v1/ is the installer for the desktop app's install over stock's USB
network; see its README.txt.
