Draco Lite Air Unit installer for the install over stock's USB network (desktop app)

fpvos-update-draco-lite-air.xz and bootstrap.sh are fpvOS's Draco Lite Air Unit updater and
its stock clean-mode launcher, built from the fpvOS commit in manifest.json
(draco-lite-air: fpvos-update-draco-lite-air.xz, fpvos-draco-lite-air-bootstrap.sh).
stages/p1-ssh-bootstrap.js pins manifest.json by SHA-256 and the files by the
manifest, stages them on stock over SSH and sets stock's one-shot clean flag;
the launcher unpacks the updater in RAM, and it then comes up on USB as the
recovery does. The executable embeds BusyBox (GPLv2, ../COPYING); its source is
the pinned fpvOS commit. To update: a new directory, a new manifest, a new pin.

Supported stock: the Draco Lite Air's builds, HGLRC_AirTurbo_V2.0.0B02 (the
LITE+ package, A1_SKY_DRACO_LITE_PLUS_V2.0.0_2002) and HGLRC_TURBO_V2.0.0B01
(A1_SKY_HGLRC_TURBO_v2.0.0_20260421). What the checks expect was read from the
LITE+ package and from a bench unit's stock: product P1_SKY, 192.168.3.98,
root, and start_clean_system.sh with the SHA-256 in the manifest - the same
script every other Artosyn stock release carries. A unit where any of it
differs is refused before anything is written, and the page goes on through
the bootloader. The version, not the product, tells the Lite Air's stock from
the Draco A2 Pro Air's on the same USB id and address.
