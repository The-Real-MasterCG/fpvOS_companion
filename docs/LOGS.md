# Logs for a bug report

A report is worth its logs, and the logs are on the unit. The Companion
collects them into **one `.zip`, saved on the tester's computer**, to attach
to a GitHub issue or a message. Nothing is sent anywhere by the page.

**Diagnostics** (`#diagnostics`, a card on the home page, open with or
without a unit connected) is where it is done. It shows the three sources and
where each stands, then **Save logs (.zip)**:

1. **Flight logs**: a receiver's, from its card over USB or from the card's
   folder on this computer; a session per line, the newest three chosen.
2. **The unit's own logs**: the connected unit's, from its memory.
3. **Screenshots**: the receiver's screen, taken here (below).
4. **This page's log**.

After the save it lists what the report lacks and why, as its manifest does.
The view only reads: it deletes nothing on the card or the unit, and the
Gallery has no part in it.

**Save a report**, under the page's log and beside "Copy the log for a bug
report" after a failed install, saves the same without the card's logs: this
page's log and the connected unit's own report.

## What is in the archive

```text
fpvOS-logs-<unit>-<UTC date>-<time>Z.zip
  manifest.json                 what is in it, what is not and why
  companion.log                 this page's log
  card/fpvOS_<date>_<time>.log  a session's log, from the receiver's card
  card/fpvOS_<…>.frames.csv     its radio frames
  unit/kestrel-gnd.log          the unit's app log, in its memory (.previous: the run before)
  unit/kestrel-air.log          an air unit's
  unit/radio-boot.log, radio-chip.log   the VRX Pro's radio
  unit/diag.txt                 fpvos-diag's report
  unit/dmesg.txt                the kernel's log
  unit/settings.txt             the goggle's settings this page reads (the HUD layout, its place)
  screen/screen-<UTC>.jpg       a screenshot of the receiver's screen, as taken
```

`manifest.json` (`format: 1`) names the page (its address, its commit, the
browser, the desktop app's version), the unit as the updater describes it, the
card's sessions and which were taken, each file's size and CRC-32, and
`missing`: everything a report would have had and why it has not (no card,
Debug off, an fpvOS too old for it, a read that failed). A report with what
there is beats none: a file that cannot be read never stops the save.

## A receiver's flight logs

kestrel-gnd keeps a log of each session on the card, beside the recordings,
**only while SYSTEM › Debug is on** (the newest 30). Diagnostics lists them
over the receiver's USB network (`GET /api/logs`, `GET /logs/<name>`:
kestrel-gnd `httpd/server.cpp`, read-only), the newest first by their number
on the card, and takes the newest three unless others are chosen; 50 MB at
most, the radio frames left out first. A log still being written is put on the
card before it is read.

With the card in the computer, **Open a folder…** on it (the card, or its
recordings folder) and the same files are read from there.

When there is nothing to take the page says which it is, and what to do: no
card in the receiver, Debug off, or an fpvOS from before the logs' list. Turn
**SYSTEM › Debug** on, fly until the problem shows, then save again.

Each session taken is listed in the manifest with the recordings made in it
(name, size, length) and, for the newest ones, the recording's own header: the
build, the receiver, the air unit, the HUD. The recordings themselves stay out.

## A unit's own report

Every fpvOS unit keeps its app's log in memory, **gone at power-off**; an air
unit keeps nothing else. Connected at the top of the page, the unit gives them
over its updater's serial port (fpvOS `fpvos-update` `receiver.c`:
`REPORT_LIST` 207 makes `fpvos-diag`'s report and the kernel's log anew and
lists the files, `REPORT_READ` 208 reads one by pieces of 60 KiB; names from a
fixed table, never a path). So save the report **before the unit is switched
off**.

In the desktop app, a unit whose fpvOS is older than that is read over fpvOS's
SSH on its USB network instead (`192.168.2.1` an air unit, `192.168.3.1` a
receiver; the app's `policy::SYSTEM_SSH`), by a fixed list of commands
(`report/sources.js` `SSH_REPORT`), after the unit there has said it is fpvOS.

## Screenshots

**Take a screenshot** asks the receiver, over its USB network, for a picture
of its screen as it is now: the video with the HUD and the menus over it, as
a JPEG the screen's size (kestrel-gnd `GET /api/screenshot?t=<id>`,
`dvr/screenshot.hpp`). The first request with a new id makes it (`202`: the
page asks again a second later), then the picture comes (`200`); one at a
time (`503` while another is made). The receiver keeps it in memory for 30 s
and writes nothing, on the card or in its RAM filesystem.

- **AR9311 units** (Ascent VRX, P1 Nano VRX, SteadyDigital): the UI's last
  frame, then the next decoded picture under it; with no video, the HUD over
  black. With Picture Size under 100%, the picture's area only. Short of
  memory (under 48 MB available), half the size each way.
- **VRX Pro**: the screen as its screen recorder rebuilds it (RGA, the
  decoded picture and the OSD), its encoder started for the moment it takes.

Each one is shown in the page, five at most, and goes in the report unless
unticked; **Save image** saves one on its own. A receiver whose fpvOS is older
than the screenshot is told to update. An air unit has no screen.

## What is taken out

- **Serial numbers** (the connected unit's wherever it appears, and whatever
  follows `serial=`, `sn "…"`, `"serial": "…"`) are replaced by a short hash,
  `sn-1a2b3c4d5e`: the same for the same number, so two reports of one unit
  can be matched. fpvOS's own board names there (`fpvos-ar9311`) stay.
- **Network hardware (MAC) addresses** are replaced the same way (`mac-…`).
- **Settings**: only the keys the page reads from a goggle, never its settings file.
- **Recordings** and their telemetry are never included.
- **Screenshots** go in as taken: a picture shows whatever the screen showed
  (a position on the HUD, a pilot's name), and nothing in it can be replaced.
  The manifest says so (`privacy.screenshots`).

`manifest.json` counts what was replaced (`privacy.replaced`) and marks each
file that was changed. The logs are otherwise as the unit wrote them: read
them before posting them somewhere public.

## Code

`report/zip.js` (the archive), `report/bundle.js` (sessions, privacy, manifest),
`report/sources.js` (the card over HTTP or from a folder, the unit over serial
or SSH, `screenshotHttp`), `report/report-view.js` and `report/report.css` (the Diagnostics
view), `app.js` (`reportParts`, Save a report). Tests: `test/report.test.mjs`, and `saveLogs` in
`test/browser-check.mjs`.
