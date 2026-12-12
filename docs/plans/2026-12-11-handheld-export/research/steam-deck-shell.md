# Steam Deck shell options (research, 2026-12-11)

Thread: how OGM could reach a Steam Deck later, either as a browser shell that adds the OGM instance as a
non-Steam game, or as an exported offline game. Deck is not MVP (Miyoo is). This note picks the route for later.

## How to read the evidence

- **[F]** = I fetched the page or source file and read it in this session.
- **[S]** = the claim comes from search result summaries only; the page itself was not reachable from this session.
  Treat [S] as weaker. Where only [S] backs a claim, re-check it before building on it.
- **unverified** = no source I could read confirms it; it is inference or memory and needs a device test.
- Network limits this session: only GitHub (github.com, raw.githubusercontent.com, gist.github.com) was reachable.
  These hosts were refused, so the official pages were read only through search summaries:
  help.steampowered.com, support.microsoft.com (Edge + Xbox Cloud Gaming guide), nvidia.com (GeForce NOW script),
  steamcommunity.com, developer.valvesoftware.com, partner.steamgames.com, gamingonlinux.com, bugs.webkit.org,
  aur.archlinux.org, MDN, web.dev, tauri.app. Allow them in the environment's network settings if this note
  needs a stronger pass.
- No Steam Deck was available. Everything about Game Mode behaviour still needs a device test before it ships.

---

## 1. Adding non-Steam games on SteamOS

**By hand (Desktop Mode).** You install the app in Desktop Mode (Discover / Flathub), then use Steam's
"Add a Non-Steam Game" (the + at the bottom left of the library), or right-click the app in the KDE menu and pick
"Add to Steam". The shortcut then shows under the Non-Steam tab in Game Mode. Guides say you can't add non-Steam apps
from Game Mode itself. [S] (thewindowsclub, androidauthority and yahoo guides in the sources table; also the
GamingOnLinux and Microsoft guides)

**`steamos-add-to-steam` / `steam://addnonsteamgame`.**
- SteamOS ships `/usr/bin/steamos-add-to-steam`. A port of it percent-encodes the whole path
  (`urllib.parse.quote(path, safe="")`), touches `/tmp/addnonsteamgamefile`, then calls
  `xdg-open steam://addnonsteamgame/<encoded>`. [F] (lexiwitch gist, "adapted from SteamOS Holo's
  steamos-add-to-steam.sh")
- Steam has to be running, because the path goes through the running client's URL handler. [S] (summary of a
  project that wraps it). Under a systemd user service, `xdg-open` can fail silently. The rakun project switched to
  `gio open`. [S]
- **Limits:** it can't set launch options. The DefJam recomp AppImage dropped it for that reason and writes
  `shortcuts.vdf` itself. [F] (DefJamFFNY-recomp PR #168). It also adds no artwork. [S]
- Valve lists `steam://AddNonSteamGame` as opening the add-game dialog. [S] (Valve wiki, Steam browser protocol)

**Writing `shortcuts.vdf` directly (SRM, BoilR, NonSteamLaunchers, SteamTinkerLaunch).**
- Location: `~/.steam/root/userdata/<steamid3>/config/shortcuts.vdf`. It is binary VDF. [F] (SteamTinkerLaunch
  wiki; NonSteamLaunchers script path `${logged_in_home}/.steam/root/userdata/${steamid3}/config/shortcuts.vdf`)
- Fields NonSteamLaunchers writes: `appname`, `exe`, `StartDir`, `icon` (a path), `LaunchOptions`. [F]
  (NSLGameScanner.py line 6401 ff.)
- The shortcut ID is `crc32(exe + appname) | 0x80000000`, stored as a signed int32. The unsigned form names the
  artwork files. [F] (NSLGameScanner.py `get_steam_shortcut_id`). The Steam client itself picks a random ID, while
  SteamTinkerLaunch derives a fixed ID from name and path. [F] (STL wiki)
- **Restart:** Steam must be closed while you write the file, and restarted to see the shortcut. "Ensure that the
  Steam Client is closed before attempting to add any shortcuts", then "you must restart Steam". [F] (STL wiki).
  BoilR also says "Restart Steam to see your new shortcuts". [F]. NonSteamLaunchers runs `killall steam`, waits,
  then `nohup /usr/bin/steam -silent %U &`. [F] (NonSteamLaunchers.sh ~l.530). DefJam uses `steam -shutdown`, then
  restarts it with `systemd-run --user`, and never closes Steam while in Game Mode. [F] (PR #168)
- Back up first: NonSteamLaunchers copies the file to `shortcuts.vdf_backups/` before every write. [F]
- Tools: Steam ROM Manager adds non-Steam entries in bulk with SteamGridDB art and controller templates, and its
  README recommends EmuDeck for Deck users. [F]. BoilR does the same, is on Flathub
  (`io.github.philipk.boilr`), and has a 2.0 beta built for Deck Game Mode with touch. [F]

**Artwork** in `userdata/<id>/config/grid/`, named by the unsigned shortcut ID. [F] (NSLGameScanner.py `get_file_name`)

| Art | File | Size guide |
|---|---|---|
| Portrait capsule | `<id>p.png` | 600x900 |
| Wide capsule | `<id>.png` | 920x430 |
| Hero | `<id>_hero.png` | 3840x1240 |
| Logo | `<id>_logo.png` | 1280x720 (16:9) |
| Icon | the `icon` path in `shortcuts.vdf` (NSL stores `<id>-icon.png` in the grid folder) | — |

Sources: [F] NSLGameScanner.py. Sizes are from the [F] SteamTinkerLaunch Custom-Game-Artwork wiki. Steam shows only
PNG and JPEG. [F] (STL wiki). `<id>_icon.png` is another convention some tools use. [S] (DefJam PR #168 mentions
`_icon` art)

**Launch options** are a free string in the `LaunchOptions` field (or Properties > Launch Options in the UI). For
a Flatpak browser, `exe` is `flatpak` (or `/usr/bin/flatpak`) and the options are `run ... <app-id> <flags> <url>`.
[F] (NonSteamLaunchers.sh `set_browser_launch_options`)

## 2. Browser-shell routes compared

### (a) Chrome / Edge Flatpak as a kiosk-style non-Steam shortcut (the proven route)

- **This is how Microsoft and NVIDIA do it.** Microsoft's official "Xbox Cloud Gaming in Microsoft Edge with Steam
  Deck" guide has you install the Edge Flatpak, add it to Steam, edit the launch options, run a udev override, and
  use their supplied artwork. Microsoft also says it does not maintain the Edge Flatpak or support Edge on SteamOS.
  [S]. NVIDIA's GeForce NOW script (gfn.link/download, run in Desktop Mode) installs Chrome, adjusts the Flatpak
  settings for gamepads, adds a GeForce NOW shortcut, and the app then shows under Non-Steam in Game Mode. It
  launched as a beta in May 2024. [S] (PC Gamer, Tom's Guide, TweakTown)
- **The gamepad needs a manual udev override.** Chromium on Linux finds pads by watching udev for `input` and
  `hidraw` devices. [F] (chromium `gamepad_platform_data_fetcher_linux.cc`: `UdevWatcher::Filter(kInputSubsystem)`,
  `kHidrawSubsystem`). The Flathub Chrome and Edge manifests grant `--device=all` but not `/run/udev`. [F] (flathub
  `com.google.Chrome.yaml`, `com.microsoft.Edge.yaml` finish-args). So you need
  `flatpak --user override --filesystem=/run/udev:ro com.google.Chrome`. NonSteamLaunchers runs exactly this. [F]
  (NonSteamLaunchers.sh l.3785). The Flathub Edge issue asking to bundle it is still open: the maintainer says
  systemd's udev interface is not stable, and the request dates from Oct 2022 with the last comment in Jul 2024. [F]
  (flathub/com.microsoft.Edge#214). The Launchpad Chromium bug calls the override the workaround. [S]
- **Proven flags** (NonSteamLaunchers, Chrome):
  `run --branch=stable --arch=x86_64 --command=/app/bin/chrome --file-forwarding com.google.Chrome @@u @@ --window-size=1280,800 --force-device-scale-factor=1.00 --device-scale-factor=1.00 --start-fullscreen --no-first-run`
  plus the URL. [F]. GamingOnLinux and PC Gamer guides add `--kiosk` to hide the tab bar. [S]. Exact flags for
  Edge in the Microsoft guide: unverified (page refused).
- **Steam Input interaction.** In 2022, Chrome reportedly picked up the Deck controller only with the Steam Input
  template "Gamepad with Mouse Trackpad"; with other templates it saw nothing. [S] (GamingOnLinux 2022). Whether
  this still holds on current SteamOS: unverified.
- **Duplicate pads.** Steam Input makes a virtual copy of each pad, and native apps may see both the original and
  the copy. Valve closed the report as a duplicate, "not planned". [F] (steam-for-linux #10175). Reports say an
  8BitDo dongle shows up as both "Steam Virtual Gamepad" and its own name. [S]. A gist works around Deck browser
  input by overriding `navigator.getGamepads()` and reading `/dev/hidraw` ("Steam Controller (Neptune)") from a
  local Node server. [F] (Plnda gist). That is a hack, not a path for OGM.
  **OGM impact:** `packages/host/src/gamepad.ts` gives a player slot to any pad on its first button press. If Chrome
  sees both the virtual pad and the raw Deck pad, one press could take two player slots. The host should prefer one
  pad per physical device: drop Valve `28de:1205` when a `28de:11ff` virtual pad is present, or the other way round.
  Device test needed.
- **On-screen keyboard.** Steam+X is flaky in non-Steam apps. It sometimes appears only while another overlay is
  open, and Valve beta notes fixed it failing after suspend or a wifi toggle. One thread reports system freezes
  while typing in Chrome. [S]. OGM's voice-first input sidesteps most typing, but sign-in still needs it.
- **Fullscreen / Gamescope.** Steam closed "non-Steam games do not gain focus under gamescope" in Jul 2023 ("no
  longer an issue"). [F] (steam-for-linux #8513). There are reports of Chrome black screens and closing in Game Mode,
  and of "electron and tauri both do not work in game mode". [S]. `--start-fullscreen --window-size=1280,800` is
  what the community tool ships. [F]
- **Suspend/resume.** Open SteamOS issue: controller input is lost after waking (May 2025, still active Jan 2026).
  A commenter says it affects Steam games, not non-Steam ones. [F] (SteamOS #1895). A Bazzite user reports Chrome
  plus Xbox Cloud losing controls after suspend. [S]. The game should pause and re-scan pads on
  `visibilitychange`; this is a normal host duty.
- **Offline.** It depends on the site's service worker. OGM's current `packages/host/src/sw/game-cache.ts` is
  pass-through for every request ("Release and role changes must be checked by the host on every request"). So
  there is no offline play today. Offline needs a deliberate cache-first route for an exported build.
- **Size / updates.** It downloads the Chrome Flatpak once (size unverified, roughly hundreds of MB). The game
  updates whenever the site deploys. Flatpak updates Chrome through Discover.

### (b) Electron app (AppImage or Flatpak)

- Electron embeds Chromium, so it uses the same Linux udev gamepad code and gets the same standard mapping (an
  inference from the Chromium source; unverified on Electron specifically). An AppImage isn't sandboxed, so it
  doesn't need the udev override. A Flatpak would need `--filesystem=/run/udev:ro` in its own manifest (inference).
- A 2024 Electron launcher reports that `getGamepads()` returns Deck button and axis state. [S] (brainhub). One
  user reports an Electron app hanging Steam in Game Mode until launched with `--no-sandbox`. [S]. "Electron apps
  crashed the Deck software when exited." [S]
- An AppImage can register itself in Steam (write `shortcuts.vdf` with five artwork images, restart Steam via
  `systemd-run --user`, restore byte-for-byte on removal). [F] (DefJam PR #168). That is a good model for a
  self-installing export.
- Costs: about 100 MB or more per app (unverified), we own updates, and we own Chromium security patches.

### (c) Tauri (WebKitGTK)

- WebKitGTK's Gamepad API uses libmanette, and `ENABLE_GAMEPAD` defaults ON for the GTK port. [F] (WebKit
  `Source/cmake/OptionsGTK.cmake` l.99: `WEBKIT_OPTION_DEFAULT_PORT_VALUE(ENABLE_GAMEPAD PUBLIC ON)`; libmanette is
  required). It is enabled by default since r268725. [S]
- Known gaps: the PS button isn't reported [S] (WebKit bug 268653); "Gamepad events do not occur in the flatpak
  shell" [S] (bug 212453); a Sept 2025 bug says button and axis events don't fire [S] (bug 298310). The Tauri gamepad
  plugin exists because "By default WebKit does not support all the joysticks and gamepads", and it uses gilrs
  instead. [F]. Whether a distro's webkit2gtk was built with the gamepad option, and how it behaves under Steam
  Input: unverified.
- Verdict: the weakest gamepad path. It is also WebKit, not Chromium, though it is close to OGM's iPhone Safari
  target.

### (d) PWA installed via Chrome

- Chrome installs a PWA as an app ID. A community tip adds a Chrome shortcut with `--app-id="<id>"` (found in
  `chrome://apps`), but the poster hadn't tried it in Game Mode. [S]. It inherits all of route (a)'s udev and
  Steam Input issues, and adds the app-ID lookup step. The only gain is a manifest-driven window and offline
  through the same service worker, and `--kiosk <url>` gives the same result.

### Comparison

| | Chrome/Edge kiosk (a) | Electron (b) | Tauri (c) | PWA (d) |
|---|---|---|---|---|
| Gamepad API | Chromium standard mapping, needs the udev override [F] | Same engine; AppImage needs no override (inference) | libmanette, known gaps [F]/[S] | Same as (a) |
| Steam Input | Use "Gamepad with Mouse Trackpad" [S]; duplicate-pad risk [F] | Same risk | Unknown | Same as (a) |
| Fullscreen | `--start-fullscreen`/`--kiosk` [F]/[S] | App-controlled | App-controlled; Game Mode reports bad [S] | App window |
| OSK | Steam+X, flaky [S] | Same | Same | Same |
| Offline | Needs our service worker (none today) | Bundled build | Bundled build | Needs our service worker |
| Size | Chrome Flatpak once, shared | ~100 MB+ per game (unverified) | Small | Chrome |
| Updates | Automatic with the site | Ours to ship | Ours to ship | Automatic |
| Proven by | Microsoft, NVIDIA, NonSteamLaunchers | DefJam recomp, launchers | — | — |

## 3. Steam Input config for a non-Steam shortcut

- **There is no developer-shipped official layout.** Official layouts belong to Steam app IDs, and a non-Steam
  shortcut shows only Community Layouts and the user's own. Renaming a shortcut to a real game's App ID pulls that
  game's official layout. [S] (Factorio forum) [F] (chiaki4deck docs)
- **Community layouts are matched by shortcut name.** chiaki4deck publishes a community layout, "chiaki4deck+", and
  tells users to rename their shortcut to `chiaki4deck`, pick the layout under COMMUNITY LAYOUTS, save it as a
  Personal Save, then rename the shortcut back. [F]. So OGM can publish a community layout under a fixed shortcut
  name ("Open Game Maker"). If the installer names the shortcut exactly that, the layout appears under Community
  Layouts. Users still have to pick it once.
- **Writing the config file directly.** Per-shortcut configs live in
  `~/.local/share/Steam/steamapps/common/Steam Controller Configs/<steamid>/config/<shortcut name>/`. A community
  script uses the shortcut name exactly as written. [F] (GiovanH gist). `controller_neptune.vdf` is the Deck
  controller type. [S] (RetroDECK docs; Steamworks action manifest docs). An installer could drop a layout there,
  but Valve doesn't document this; whether Steam applies it without the user choosing it is unverified.
- **Templates.** Use "Gamepad with Mouse Trackpad" for Chrome [S]. The "Web Browser" template suits plain browsing.
  [S] (KDE Angelfish post)
- **Back buttons and trackpads.** chiaki4deck maps L4/L5/R4/R5 to keyboard shortcuts (Ctrl+Q quit, Ctrl+Z zoom) and
  the right trackpad to touchpad and mouse. [F]. For OGM: map L4 to push-to-talk (the voice key) and R4 to the host
  menu. The right trackpad stays as a mouse for the editor chrome. Chromium's Deck mapping (`MapperValve2`, Valve
  `28de:1205`) exposes the grips and back buttons as extra buttons 17-23 (quick access, two trackpad clicks, four
  grips). [F] (chromium `gamepad_standard_mappings_linux.cc`). But that only applies when Chrome reads the raw Deck
  device. Under Steam Input it usually sees the virtual Xbox pad, which has no back buttons (unverified on device).
  So the back buttons should send keyboard keys through the layout, which the host already reads.

## 4. Exporting an offline single game

- **Option A: browser kiosk plus a service worker.** Point the shortcut at
  `https://<games-host>/<game>?standalone=1`, then precache the build and assets. It needs a new cache-first
  route, because the host SW is pass-through today ([F] `game-cache.ts`). Cheapest, it updates itself, and it keeps
  one engine (Chromium) for every game. Weak points: the first launch needs a network, and Chrome can evict storage
  (eviction under SteamOS: unverified).
- **Option B: Electron AppImage with the static build** (`file://` or a local server). It works offline from the
  first launch, and the AppImage can add itself to Steam with artwork ([F] DefJam PR #168 is the model). Costs:
  about 100 MB+ per game, we sign and update it, and there are Game Mode stability reports ([S] `--no-sandbox`).
- **Decky Loader as a helper** (optional). You install it with a `decky_installer.desktop` file or a curl
  one-liner. Ports 1337 and 8080 must be free, and it can vanish after SteamOS updates, so you re-run the installer.
  [F] (decky-loader README). NonSteamLaunchers also ships a Decky plugin ("only press this button if you have Decky
  Loader installed already"). [F]. This adds a dependency on a third-party loader. Use it only as an extra.

## 5. Install UX for a non-technical family

Proven paths, from least to most friction:

1. **A downloadable script or `.desktop` file run once in Desktop Mode.** NVIDIA's GeForce NOW (download in Desktop
   Mode, run it, return to Game Mode, find it under Non-Steam) [S]; Decky's `decky_installer.desktop` (drag to the
   desktop, double-click; note that Firefox may add a `.download` suffix) [F]; NonSteamLaunchers' `.desktop`
   download [F]. This is the pattern NVIDIA picked, and it is the one to copy.
2. **A Konsole one-liner** (`curl ... | bash`). Decky [F] and NonSteamLaunchers [F] both offer it. It is fine for
   techy parents and scary for others.
3. **Manual steps** (Microsoft's Edge guide). Microsoft recommends a mouse and keyboard for setup. [S] Too many
   steps for a family.

What an OGM installer would do, in order: `flatpak install --user flathub com.google.Chrome -y`, then the udev
override, then close Steam, then back up and append `shortcuts.vdf` (exe `flatpak`, launch options with
`--start-fullscreen --kiosk <OGM url>`, a stable crc32 ID), then copy the five artwork files into `grid/`, then
optionally drop a controller layout, then restart Steam (`steam -silent` / `systemd-run --user`). Every step has a
working precedent in the [F] NonSteamLaunchers and DefJam sources.

## 6. Chromium Gamepad API on Linux and the Deck

- **ID string:** `"<product name> (STANDARD GAMEPAD Vendor: vvvv Product: pppp)"` when a standard mapper exists;
  without one, the `STANDARD GAMEPAD ` part is left out and `mapping` is `""`. [F] (chromium
  `gamepad_data_fetcher.cc` `UpdateGamepadStrings`)
- **Steam's virtual pad** is Valve `28de:11ff`, listed as `kXInputTypeXbox360`. On Linux it falls through to
  `MapperXInputStyleGamepad`, so it gets `mapping === "standard"`. [F] (`gamepad_id_list.cc` l.603;
  `gamepad_standard_mappings_linux.cc` l.1258-1263). The product name Steam gives it (e.g. "Steam Virtual Gamepad"
  vs "Microsoft X-Box 360 pad") is unverified. Match on the vendor/product, not on the name.
- **The raw Deck controller** is `28de:1205`, mapped by `MapperValve2`: standard buttons 0-16 plus quick access, two
  trackpad buttons and four grips. [F]. Newer Chromium also maps the 2026 Steam Controller `28de:1302-1305`. [F]
- **Rumble:** Linux `vibrationActuator` is `dual-rumble`. It is non-null only when the evdev node reports
  `FF_RUMBLE` (or for DS4/Xbox HID/HID haptics). [F] (`gamepad_platform_data_fetcher_linux.cc`
  `pad.vibration_actuator.type = kDualRumble; not_null = device->SupportsVibration()`; `gamepad_device_linux.cc`
  `HasRumbleCapability`). Chrome says dual-rumble ships on desktop platforms, and trigger-rumble over USB is limited
  by xpad. [S] (blink-dev intents). Whether Steam's virtual pad offers `FF_RUMBLE` and passes it to the Deck haptics
  is unverified, so OGM's haptics must stay optional.
- **Access:** you need udev visibility, which means the Flatpak override (§2a).

---

## Recommendation (MVP-later)

**Route: Chrome Flatpak in kiosk mode, added as a non-Steam shortcut by a one-click installer that OGM ships
(a `.desktop` file wrapping a shell script), pointing at the OGM web app. Add an offline service-worker cache for
exported games when we do the Deck work.** Hold Electron AppImage export in reserve for a single game that must
work offline from the first launch.

Why:
1. **It is the proven path.** Microsoft (Edge) and NVIDIA (Chrome) both chose a Chromium Flatpak in a non-Steam
   shortcut for their own Deck support, and NVIDIA's script plus NonSteamLaunchers automate every step we need
   (§2a, §5).
2. **One engine, the same as our desktop testing.** Chromium's Linux gamepad code gives the Steam virtual pad and
   the raw Deck a standard mapping (§6). The host layer doesn't need a Deck-specific input stack, only
   de-duplication and pad re-scan.
3. **No per-game binaries.** Updates arrive with the site, there is no Chromium patching burden, and Netlify
   deploys stay the single release path. Electron costs about 100 MB per game, and we would have to sign and update
   it ourselves (§2b).
4. **Tauri/WebKitGTK is the weakest gamepad path** (§2c). PWA adds nothing over kiosk mode (§2d).
5. **Family UX:** download one file in Desktop Mode, double-click, return to Game Mode. That matches the GeForce NOW
   flow parents may already know.

Work items when Deck is scheduled (not now):
- Installer script: install Chrome, apply the udev override, back up and write `shortcuts.vdf` (stable crc32 ID,
  `--start-fullscreen --kiosk`), add artwork, restart Steam. Write an uninstaller that restores the backup.
- Host: de-duplicate pads (Valve `28de:11ff` vs `28de:1205`, never claim two slots from one press), re-scan pads on
  `visibilitychange`/resume, treat `vibrationActuator` as optional.
- Steam Input: publish a community layout under the shortcut name "Open Game Maker" using the "Gamepad with Mouse
  Trackpad" base, with L4 as push-to-talk and R4 as the host menu. Test whether dropping a config into
  `Steam Controller Configs/<id>/config/Open Game Maker/` auto-applies.
- Service worker: an opt-in cache-first route for exported game builds (today it is pass-through).
- Device test matrix: Game Mode first launch, Steam+X typing, suspend/resume, the duplicate-pad check, rumble,
  offline after airplane mode.

Risks: the udev override relies on an unstable systemd interface (flathub Edge #214). SteamOS and Chrome updates
have broken Chrome in Game Mode before [S]. The Steam+X keyboard is flaky [S]. Input is lost after suspend
(SteamOS #1895).

---

## Sources

| # | Source | Read | Used for |
|---|---|---|---|
| 1 | https://github.com/flathub/com.google.Chrome/blob/master/com.google.Chrome.yaml | F | Chrome Flatpak finish-args (no /run/udev) |
| 2 | https://github.com/flathub/com.microsoft.Edge/blob/master/com.microsoft.Edge.yaml | F | Edge Flatpak finish-args |
| 3 | https://github.com/flathub/com.microsoft.Edge/issues/214 | F | udev override request, still open |
| 4 | https://github.com/chromium/chromium/blob/main/device/gamepad/gamepad_standard_mappings_linux.cc | F | MapperValve2 (28de:1205), XInput fallback |
| 5 | https://github.com/chromium/chromium/blob/main/device/gamepad/gamepad_id_list.cc | F | 28de:11ff = Xbox360 XInput type |
| 6 | https://github.com/chromium/chromium/blob/main/device/gamepad/gamepad_platform_data_fetcher_linux.cc | F | udev input/hidraw, dual-rumble actuator |
| 7 | https://github.com/chromium/chromium/blob/main/device/gamepad/gamepad_data_fetcher.cc | F | id string format |
| 8 | https://github.com/chromium/chromium/blob/main/device/gamepad/gamepad_device_linux.cc | F | FF_RUMBLE check |
| 9 | https://github.com/WebKit/WebKit/blob/main/Source/cmake/OptionsGTK.cmake | F | ENABLE_GAMEPAD ON, libmanette |
| 10 | https://github.com/DeveloperMindset-com/tauri-plugin-gamepad | F | WebKit gamepad gaps, gilrs |
| 11 | https://github.com/moraroy/NonSteamLaunchers-On-Steam-Deck (README, NonSteamLaunchers.sh, NSLGameScanner.py) | F | browser flags, udev override, vdf fields, crc32 ID, grid names, Steam restart, .desktop/Decky install |
| 12 | https://github.com/sonic2kk/steamtinkerlaunch/wiki/Add-Non-Steam-Game | F | close Steam / restart, binary VDF, fixed ID |
| 13 | https://github.com/sonic2kk/steamtinkerlaunch/wiki/Custom-Game-Artwork | F | artwork sizes |
| 14 | https://github.com/PhilipK/BoilR | F | restart Steam, Flathub, Deck support |
| 15 | https://github.com/SteamGridDB/steam-rom-manager | F | SRM scope, EmuDeck |
| 16 | https://github.com/SteamDeckHomebrew/decky-loader | F | Decky install, ports, update caveat |
| 17 | https://gist.github.com/lexiwitch/486b83c2aee0f97ad19593f8e0494656 | F | steamos-add-to-steam logic |
| 18 | https://github.com/vyanhursky/DefJamFFNY-recomp/pull/168 | F | AppImage adds itself to Steam, steam -shutdown/systemd-run |
| 19 | https://github.com/ValveSoftware/steam-for-linux/issues/10175 | F | Steam Input duplicate pads |
| 20 | https://github.com/ValveSoftware/steam-for-linux/issues/8513 | F | non-Steam focus in gamescope (closed 2023) |
| 21 | https://github.com/ValveSoftware/SteamOS/issues/1895 | F | input lost after resume |
| 22 | https://gist.github.com/Plnda/002dfd9e0055042b6040ad6329e9815f | F | hidraw getGamepads override hack |
| 23 | https://github.com/streetpea/chiaki4deck/blob/f68a3960631592888d1a3f8037302cb1d87f8d46/docs/setup/controlling.md | F | community layout by shortcut name, back buttons |
| 24 | https://gist.github.com/GiovanH/c32d7e411e311de2a5db1f2b27248022 | F | Steam Controller Configs/<id>/config/<shortcut name> |
| 25 | https://support.microsoft.com/en-us/edge/xbox-cloud-gaming-in-microsoft-edge-with-steam-deck | S | Edge Flatpak, non-Steam shortcut, unsupported |
| 26 | https://www.nvidia.com/en-us/geforce-now/download/ ; https://www.pcgamer.com/hardware/handheld-gaming-pcs/hallelujah-nvidia-will-now-take-care-of-the-fiddly-geforce-now-set-up-on-steam-deck-for-you ; https://www.tomsguide.com/gaming/handheld-gaming/how-to-install-geforce-now-on-steam-deck | S | GFN install script |
| 27 | https://www.gamingonlinux.com/2022/03/chrome-on-steam-deck-now-supports-the-deck-controller-with-geforce-now-working/page=1/ | S | "Gamepad with Mouse Trackpad", --kiosk flags |
| 28 | https://bugs.launchpad.net/ubuntu/+source/chromium-browser/+bug/1988660/comments/5 | S | udev enumeration cause |
| 29 | https://developer.valvesoftware.com/wiki/Steam_browser_protocol/en | S | steam://AddNonSteamGame |
| 30 | https://github.com/FranjeGueje/rakun/releases/tag/v0.3.1 | S | xdg-open fails under systemd, gio open |
| 31 | https://bugs.webkit.org/show_bug.cgi?id=268653 ; https://bugs.webkit.org/show_bug.cgi?id=212453 ; https://bugs.webkit.org/show_bug.cgi?id=298310 ; https://trac.webkit.org/r268725 | S | WebKitGTK gamepad gaps / default-on |
| 32 | https://brainhub.eu/library/making-electron-apps-steam-deck-compatible ; https://steamcommunity.com/app/1675200/discussions/1/4826187053916237100 | S | Electron getGamepads on Deck; --no-sandbox |
| 33 | https://github.com/ValveSoftware/steam-for-linux/issues/12195 ; https://steamcommunity.com/app/1675200/discussions/1/5950985868222095729 | S | Steam+X OSK flakiness |
| 34 | https://universal-blue.discourse.group/t/steam-deck-controls-dont-work-on-google-chrome-when-waking-up-from-suspend/10838 | S | Chrome input after suspend |
| 35 | https://steamcommunity.com/app/1675200/discussions/0/4208119548517054500 | S | PWA --app-id tip |
| 36 | https://planet.kde.org/markus-slopianka-2022-08-14-how-to-use-angelfish-as-touch-friendly-web-browser-in-steam-decks-game-mode | S | "Web Browser" template |
| 37 | https://forums.factorio.com/viewtopic.php?p=632094 | S | non-Steam shortcuts lack official layouts |
| 38 | https://retrodeck.readthedocs.io/en/latest/wiki_development/general/steam-input/ ; https://partner.steamgames.com/doc/features/steam_controller/action_manifest_file | S | controller_neptune.vdf |
| 39 | https://groups.google.com/a/chromium.org/g/blink-dev/c/ZdpePHn-UIM | S | Chrome rumble on Linux |
| 40 | https://steamcommunity.com/app/1675200/discussions/1/3186865924600256006 | S | Chrome Flatpak install from Game Mode history |
| 41 | /home/user/open-game-maker/packages/host/src/sw/game-cache.ts ; /home/user/open-game-maker/packages/host/src/gamepad.ts | F (local) | SW pass-through; pad claim on first press |
