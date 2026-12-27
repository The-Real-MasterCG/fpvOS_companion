Draco Pro Air Unit installer for the install over stock's USB network (desktop app)

fpvos-update-draco-air.xz and bootstrap.sh are fpvOS's Draco Pro Air Unit updater and
its stock clean-mode launcher, built from the fpvOS commit in manifest.json
(draco-air: fpvos-update-draco-air.xz, fpvos-draco-air-bootstrap.sh).
stages/p1-ssh-bootstrap.js pins manifest.json by SHA-256 and the files by the
manifest, stages them on stock over SSH and sets stock's one-shot clean flag;
the launcher unpacks the updater in RAM, and it then comes up on USB as the
recovery does. The executable embeds BusyBox (GPLv2, ../COPYING); its source is
the pinned fpvOS commit. To update: a new directory, a new manifest, a new pin.

Supported stock: the unit as purchased, SZ_AirPro_V2.0.0B02, and HGLRC's own
upgrade, A1_SKY_DRACO_PRO_V2.0.0_2007 (HGLRC_AirPro_V2.0.0B07). What the checks
expect was read from HGLRC's B07 package and from a bench unit's stock B02:
product A1_SKY, 192.168.3.98, root, and start_clean_system.sh with the
SHA-256 in the manifest - the same script every other Artosyn stock release
carries. A unit where any of it differs is refused before anything is written,
and the page goes on through the bootloader.