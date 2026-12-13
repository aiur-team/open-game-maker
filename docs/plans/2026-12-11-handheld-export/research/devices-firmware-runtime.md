# Miyoo Mini Flip export: devices, firmware, runtimes, transfer, Wi-Fi

Research thread for the handheld export feature (2026-12-11). Scope: the Miyoo Mini Flip as the MVP target, then the
wider class of Linux retro handhelds.

## How this was researched, and what to trust

- **The sandbox network was restricted.** WebFetch and curl could not reach notebookcheck.net, retrododo.com,
  retroranker.site, retrohandhelds.gg, wikipedia.org, libretro docs, portmaster.games, bellard.org, lexaloffle.com,
  minui.dev or the GitHub Pages doc sites (proxy `connect_rejected`). Only **github.com (git clone) and
  raw.githubusercontent.com** were reachable.
- **So most claims rest on source code and docs that were cloned and read** (the Onion, spruceOS, Allium, MinUI,
  NextUI, TIC-80, WASM-4, quickjs-ng, PortMaster, ROCKNIX, knulli and muOS repos, the spruce wiki, the
  miyoomini-resources datasheets and libretro-super core infos). Their tags are **[code]** below, with a source ID (S#).
  Code facts are often more exact than press specs: for example the real panel mode is `752x560`, not the "750x560"
  that reviews print.
- **Retail facts (price, release date, battery, weight) and specs for other devices** come only from **WebSearch
  result summaries** whose pages could not be opened here. They are tagged **[search]** and should be treated as
  *unverified* until someone opens the page.
- **Anything with no source is marked _unverified_.**
- **Measured here:** a quickjs-ng build for Cortex-A7, run under `qemu-arm` (see Q6), tagged **[measured]**.

---

## 1. Miyoo Mini Flip hardware

| Item | Finding | Source |
|---|---|---|
| Model ID | `MY285` / device ID 285 ("Miyoo Mini Flip"). The Mini is 283 and the Mini Plus is 354 | [code] S3 `device_model.h`, S7 `platform.c` (`exactMatch(model,"MY285")`), S6 Allium `MiyooDeviceModel::Miyoo285` |
| SoC | SigmaStar **SSD202D** (the same as the Mini and Mini Plus): ARM **Cortex-A7 dual-core up to 1.2 GHz**, 32 KB I-cache and 32 KB D-cache, 256 KB L2, **NEON and FPU**, a **2D graphics engine** (line draw, blit, fill), an H.264/H.265 decoder and embedded DDR3 | [code] S12 SSD202D product brief PDF; SoC = SSD202D [search] S30 |
| CPU clocks used by the firmware | spruce's Mini family profile: smart minimum 648 MHz, performance maximum **1344 MHz**, overclock maximum **1600 MHz**, powersave 400 MHz. On the Flip, spruce pins RetroArch at **1400 MHz** ("without the pin RetroArch's menu left 1200 MHz, with it 1400 held", live check 2026-10-21) | [code] S4 `MiyooMini.cfg`, `MIYOO_MINI_FLIP.sh` |
| GPU | **No 3D GPU.** The only "GLES" on the device is **SwiftShader** (`OpenGL ES 3.0 SwiftShader 4.1.0.7`, a 21 MB CPU renderer) shipped with the Miyoo SDL2 port. SDL2 rendering goes through SigmaStar **MI_GFX** (the 2D engine: `MI_GFX_QuickFill` and blits) | [code] strings of `spruce/miyoomini/lib/libGLESv2.so` and `libSDL2-2.0.so.0` (S4); S13 steward-fu SDL2 README ("Utilizes SigmaStar MI GFX for rendering", `make gpu` builds the SwiftShader EGL/GLES) |
| RAM | **128 MB DDR3** (inside the SoC) | [search] S30, S31 ("128MB of DDR3"). The product brief only says "One embedded DDR3 memory" (S12). Onion adds a **128 MB swap file** on the SD card (`create_swap`, S3 `runtime.sh`) |
| Screen | **2.8" IPS** panel whose framebuffer mode is **752x560**. Firmware runs it at **640x480** unless the stock firmware is at least `202310271401` and the panel reports 752x560 | [code] S3 `runtime.sh` (`screen_resolution = "752x560"` and the `miyoo_version` check), S4 `MIYOO_MINI_FLIP.cfg` (`DISPLAY_WIDTH=752 DISPLAY_HEIGHT=560`), S7 MinUI `FIXED_WIDTH (is_560p?752:640)`; 2.8" [search] S30, S32 |
| Display quirk | The Mini family framebuffer is **rotated 180°**: Onion runs ffplay with `-vf "hflip,vflip"` and records the screen with `vflip,hflip` | [code] S3 `App/FFplay/launch.sh`, `screen_recorder.sh` |
| Wi-Fi | **Yes, 2.4 GHz 802.11 b/g/n.** It uses a **Realtek RTL8188FU** USB radio (the driver `8188fu.ko` loads from the SD card and `axp_test wifion` powers it). The module datasheet in the community resources (BL-M8188FU3, RTL8188FTV, Mini Plus) gives 802.11b/g/n 1T1R, 2.4 GHz, channels 1-11 | [code] S4 `MiyooMini.sh` `device_wifi_power_on`, S7 MinUI `ADBD.pak/launch.sh`, S12 `BL-M8188FU3.pdf` |
| Bluetooth | **No evidence of any.** No firmware handles BT on the Mini family, and the RTL8188FU is Wi-Fi only. One search summary claimed "WiFi and Bluetooth"; treat Bluetooth as **absent / unverified** | [code] S4 (no BT path in `platform/miyoomini`); [search] S30 |
| PMIC and lid | AXP223 PMIC (`axp_test`, shared with the Mini Plus). **Hall-effect lid sensor** (`/sys/devices/soc0/soc/soc:hall-mh248/hallvalue`). Lid behaviour is configurable (suspend, shutdown or nothing) | [code] S4 `MIYOO_MINI_FLIP.cfg` (`MINI_HAS_LID`), S3 `runtime.sh` (Flip detection), S6 Allium v0.28.1 note [search S20] |
| Controls | D-pad, A/B/X/Y, **L1, L2, R1, R2**, Start, Select, **Menu**, Power, **Vol+ and Vol-**. **No analog sticks** (`DEVICE_NUM_ANALOG_STICKS=0`). Search summaries are split on whether L2/R2 are analog; *unverified* | [code] S4 `MiyooMini.cfg` button list and sticks=0; [search] S32 (L/L2 and R/R2 on the back edge), S33 (no sticks, unlike the larger Miyoo Flip) |
| Default SDL key mapping (stock/Onion) | A=`SPACE`, B=`LCTRL`, X=`LSHIFT`, Y=`LALT`, L=`e`, R=`t`, L2=`TAB`, R2=`BACKSPACE`, Start=`RETURN`, Select=`RCTRL`, Menu=`ESCAPE` | [code] S3 Onion docs `07-vnc-server.md` |
| Storage | 1x microSD (FAT32), mounted at `/mnt/SDCARD`. System firmware sits in internal flash (`/customer`, `/appconfigs`) | [code] S4 `MiyooMini.cfg` (`SD_DEV=/dev/mmcblk0p1`, `SYSTEM_PATH=/customer/`); [search] S30 (1x microSD) |
| Kernel | Linux **4.9.84** on Mini family kernels, with no zram module | [code] S4 `MiyooMini.sh` comment ("The Mini kernels (4.9.84 #968, #1136, #1313) have no zram module") |
| Stock firmware | `miyoo285_fw.img`; spruce targets **202510011046** | [code] S4 `MIYOO_MINI_FLIP.cfg` |
| Speaker | Mono speaker; *unverified* (not found in the code) | n/a |
| Battery | About **2,500 mAh** (one listing says 2,000) | [search] S30 |
| Price and release | **$52.99** launch price *including a 64 GB microSD*. Launched around **Oct–Nov 2025** (Notebookcheck "released" article; the Surwish Onion build for it is dated 2025-11-21) | [search] S32, S20 |

### Mini family comparison

| | Mini (v1–v3) | Mini v4 | Mini Plus | **Mini Flip** |
|---|---|---|---|---|
| ID | 283 | 283 (752x560 panel) | 354 | **285** |
| Panel mode | 640x480 | 752x560 | 640x480 | **752x560** |
| Wi-Fi radio | no | no | yes (RTL8188FU) | **yes (RTL8188FU)** |
| PMIC (`axp_test`) | no | no | yes | **yes** |
| Lid sensor | no | no | no | **yes** |
| SoC / RAM | SSD202D / 128 MB | same | same | **same** |

Source: [code] S4 `MiyooMini.cfg` model resolution ("axp_test ships only on the Plus and the Mini Flip, and the V4 and
the Mini Flip have the 752x560 panel") and `is_mini_og` ("The OG Mini and the V4: no axp_test PMIC, no radio"). Screen
sizes (Mini and Mini Flip 2.8", Mini Plus 3.5") are [search] S34. A "Mini Plus V2 with a faster processor" appeared in
2026 search results (S34). It is *unverified* and does not affect the Flip.

**Do not confuse it with the "Miyoo Flip"** (MY355): a different, larger clamshell with a **Rockchip RK3566,
1 GB, a Mali-G52 GPU, 640x480 and two sticks**, aarch64. Sources: [code] S4 `tina-stock/Flip.cfg`, [search] S35.

---

## 2. Firmware and OS options for the Mini Flip (as of December 2026)

| OS | Flip status | Latest version seen | Custom app mechanism | Wi-Fi features | Update |
|---|---|---|---|---|---|
| **Stock (Miyoo MainUI)** | Ships on it | fw 202510011046 (S4) | `/mnt/SDCARD/App/<name>/config.json` plus `launch.sh`. The steward-fu SDL2 port is "supported on both Stock OS and Onion" (S13). The C# SDL2 example uses exactly this layout (S14) | Wi-Fi config only (wpa_supplicant `/appconfigs/wpa_supplicant.conf`, used by MinUI's ADBD pak, S7) | `miyoo285_fw.img` on the SD card |
| **spruceOS** | **Stable** ("Miyoo Mini Flip / Stable / Latest Release") | **v4.7.0, 2026-12-05** (git tag) | `/mnt/SDCARD/App/<name>/config.json` (`label`, `icon`, `launch`, `description`, optional `devices` filter, `hideInSimpleMode`) plus `launch.sh`, which sources `/mnt/SDCARD/spruce/scripts/helperFunctions.sh`. Emulator systems: `Emu/<SYS>/config.json` with `extlist`, `default_emulator`, `launch: ../../spruce/scripts/emu/standard_launch.sh`. Users can add custom systems (wiki "Power-User Guide: Creating Custom Systems") | **RetroAchievements**, **RTC/NTP sync**, **SSH/SFTP** (dropbear, `spruce`/`happygaming`), **Syncthing**, **Samba**, **Wi-Fi File Transfer** (SFTPGo: browser on `:8080`, FTP on `:21`), network **ADB** (off by default), **Game Nursery** (on-device downloader for free games from a GitHub release), Theme Garden, boxart scraper | **OTA over Wi-Fi** (`App/-OTA`), plus a stock firmware updater app for the Mini Plus and Mini Flip |
| **OnionOS (official)** | **Not in any official release.** The latest release tag is **v4.3.1-1 (2024-06-24)**, and `main` only knows 283/354. Flip support (`MIYOO285`, `HAS_WIFI()` for 285, lid detection, 752x560) exists on the **`v4.5-dev` branch (last commit 2026-02-07)** | v4.3.1-1 stable; v4.5-dev | `App/<name>/config.json` (`label`, `icon`, `launch`, `description`) plus `launch.sh`. Example: `App/FFplay`. Ports: `Roms/PORTS` plus the separate Ports-Collection repo. RetroArch-core systems: `RApp/`; standalone systems: `Emu/` | **FTP** (bftpd, `onion`/`onion`), **SSH/SFTP** (dropbear), **Telnet**, **HTTP file server** (filebrowser, `admin`/`admin`, browser upload/download, editor, terminal), **Samba**, **Hotspot** (`onionos+`), **VNC**, **NTP** (timeapi.io, then `ntpdate time.google.com`), RetroAchievements (since 4.2.0), netplay, scraper | **OTA app** (`ota_update.sh` reads GitHub releases; stable or beta channel) |
| **"Surwish Onion OS" (vendor fork)** | Claims full Flip compatibility: Wi-Fi, netplay, scraper, OTA, native resolution, lid options (2025-11-21) | *unverified* | Presumably Onion's layout | as stated | *unverified* |
| **Allium** | **Supported** ("Miyoo Mini, Miyoo Mini Plus, and Miyoo Mini Flip … on the same SD card"). Lid switch option since v0.28.1 | **v1.0.3, 2026-11-13** | `Apps/<Name>.pak/` with `config.json` (`label`, `launch`, `description`); `launch` is the executable | Wi-Fi: IP, **NTP**, **Telnet**, **FTP**, **Syncthing**; RetroArch with netplay and achievements | **OTA update** in Settings |
| **MinUI** | Added **MinUI-20251023-0**, status **"Legacy"** ("will be retired in a future update") | v20251127-1 (Nov 2025) | `Tools/miyoomini/<Name>.pak/launch.sh`; emulators are `Emus/<platform>/<SYS>.pak` (minarch plus libretro cores) | Minimal: `IP.pak`, `ADBD.pak` (ADB over Wi-Fi, loads `8188fu.ko`) | Manual SD copy |
| **NextUI** | **Not supported.** Devices: TrimUI Brick/Brick Pro/Smart Pro/Smart Pro S and Anbernic H700. It recommends MinUI for other devices | Nov 2026 commit | Paks plus an on-device Pak Store | native Wi-Fi, NTP | n/a |

Sources: S4 and S5 (spruce code and wiki `Supported-Devices.md`, `13.-Using-Apps.md`), S3 (Onion `v4.5-dev`
`device_model.h` and `runtime.sh`, docs `website/docs/07-apps/03-network-features/*`, tags via `git ls-remote`), S6
(Allium README, `crates/common/src/platform/miyoo/mod.rs`, `static/Apps/*.pak/config.json`), S7 (MinUI README device
table and `skeleton/EXTRAS/Tools/miyoomini/*.pak`), S8 (NextUI README). Surwish and Allium v0.28.1 are [search] S20.

**Practical read:** spruceOS is the most complete, actively maintained Flip firmware with Wi-Fi tooling. It also
supports 30+ other handhelds from one SD layout, which matters for "similar handhelds next". Allium is a solid
Mini-family-only option. Official Onion still has no Flip release, so users on the Flip run a dev build or the vendor
fork. **The app format is nearly identical across stock, Onion and spruce**: a folder under `App/` holding
`config.json` (`label`, `icon`, `launch`, `description`) and `launch.sh`. Allium and MinUI want a `.pak` folder.

Minimal portable app folder (works on stock, Onion and spruce; S3, S4, S14):

```
/mnt/SDCARD/App/OGM/
  config.json   {"label":"Open Game Maker","icon":"icon.png","launch":"launch.sh","description":"OGM games"}
  launch.sh     #!/bin/sh  cd "$(dirname "$0")"; export LD_LIBRARY_PATH="$PWD/lib:$LD_LIBRARY_PATH";
                #          export SDL_VIDEODRIVER=mmiyoo SDL_AUDIODRIVER=mmiyoo; ./ogm-player games/<slug>.ogm
  lib/          libSDL2-2.0.so.0 (Miyoo build with the mmiyoo driver), other dependencies
  icon.png
```

Caveat: the Onion PICO-8 docs warn that **FTP uploads can strip the executable bit**, so `launch.sh` should
`chmod +x` its binaries or run them with `sh` (S3 `09-pico-8-standalone.md`).

---

## 3. Runtimes on the Mini Flip, and routes for an OGM TypeScript/canvas game

### What is on the device

- **RetroArch (armhf)** with a large core set, bundled by Onion and spruce [code S3, S4]. Fantasy and engine cores
  that matter here:
  - **TIC-80** (`lr-tic80`; ROM folder `TIC`, `.tic`). Both Onion's and spruce's armhf `tic80_libretro.so` report
    **version 1.0.x and embed Duktape** (strings `duk_bi_duktape.c`). So JavaScript carts run there as **ES5.1
    (Duktape)**, not modern JS. Upstream TIC-80 has since switched to **QuickJS-ng** (`cmake/quickjs.cmake`). TIC-80's
    limits are a **240x136 display, a 16-colour palette, 256 8x8 sprites and 4 sound channels** [code S9 README].
  - **PICO-8**: the `fake-08` libretro core (compatibility "not perfect but improving"), or **native PICO-8 with
    Splore** if the user owns the Raspberry Pi build (Onion: XK9274's wrapper; spruce: "Native Pico-8 support with
    Splore") [code S3 docs `10-pico-8.md`, `09-pico-8-standalone.md`; S4 README].
  - **MicroW8** (`uw8_libretro.so`, a **wasm3** interpreter inside) is bundled in Onion (`RApp/Game engine - MicroW8`)
    and spruce. WebAssembly carts at **320x240, 256 colours, modules up to 256 KB, 256 KB memory** [code S3, S4 core
    files, strings `m3_*`; specs [search] S36].
  - **WASM-4** has a libretro core (`wasm4_libretro.info`; runtime C on **wasm3**; **160x160, 4 colours, 64 KB RAM, 64
    KB carts**) but is **not bundled** by Onion or spruce [code S10 README and `runtimes/native/CMakeLists.txt`; S11].
  - **Lutro** (a Lua subset of the LÖVE API; Onion marks it ⚠, "compatibility … a short list of Löve games"),
    **ChaiLove**, **LowRes NX** (BASIC), **PuzzleScript**, **EasyRPG**, **OpenBOR**, **ScummVM** [code S3 docs
    `05-miscellaneous`].
  - **No general-purpose JavaScript libretro core exists.** `libretro-super/dist/info` has no core whose info mentions
    JavaScript, QuickJS or Duktape [code S11 grep].
- **Native SDL ports:** SDL 1.2 (stock) and **SDL2 builds for the Miyoo Mini**: steward-fu's port (MI_GFX rendering,
  SwiftShader GLES) and XK9274's `sdl2_miyoo` (the build spruce ships, `MMIYOO` video driver). Apps select it with
  `SDL_VIDEODRIVER=mmiyoo`, `SDL_AUDIODRIVER=mmiyoo` and `EGL_VIDEODRIVER=mmiyoo` [code S13, S14, S4 strings]. Onion
  also ships "parasyte" SDL1/SDL2/Mesa libs [code S3 `lib/parasyte`].
- **Python** is bundled by spruce (its UI, PyUI, is Python) [code S4 `spruce/bin/python`].
- **PortMaster: not on the Mini family.** spruce's PortMaster app `devices` list leaves out every Miyoo Mini (it
  covers Miyoo Flip, TrimUI, Anbernic XX, dArkMoss and others) [code S4 `App/PortMaster/config.json`]. **Native LÖVE
  (love2d) on the Mini Flip: none found, _unverified_.**
- **Browser / WebView: none.** No browser exists in any of the firmwares read, and with 128 MB and no GPU a modern
  engine is not realistic (no source contradicts this; treat it as a strong inference).
- **Video:** `ffplay` and `ffmpeg` ship in Onion and spruce [code S3 `bin/`, S4 `spruce/bin/ffmpeg`]. The SSD202D has
  an H.264/H.265 decoder [code S12].

### Performance evidence

- CPU: 2x Cortex-A7 at 1.2 GHz nominal (S12), run at 1344–1600 MHz by the firmwares (S4). It has NEON but no GPU. 2D
  blit and fill go through MI_GFX (S13, S4).
- **No published QuickJS benchmark on Cortex-A7 was found** [search S37]. The closest public data point is the
  Raspberry Pi 2 (4x Cortex-A7 at 900 MHz): SunSpider 4474 ms and Octane about 327 with a JIT browser engine of the
  time, not QuickJS [search S37]. QuickJS is a pure interpreter, so expect several times slower than a JIT on the same
  core (*unverified* magnitude).
- **[measured] in this sandbox:** quickjs-ng (commit of 2026-12-03) cross-compiled with Ubuntu's
  `arm-linux-gnueabihf-gcc 13 -O2 -static -mcpu=cortex-a7 -mfpu=neon-vfpv4 -mfloat-abi=hard`:
  - The static `qjs` binary is **1.3 MB stripped**.
  - It runs under `qemu-arm`. A toy frame (300 entities, plus a JS per-pixel 320x240 RGB565 clear, plus 300 16x16
    sprite blits written in JS) took 52 ms per frame under *emulation*. That number says nothing about the device. It
    only proves the toolchain and the binary work.
  - Design conclusion: **per-pixel work in JS is the cost driver.** Fills, blits, text and scaling must live in C (or
    MI_GFX / SDL), with JS limited to game logic and draw calls.
- **Memory budget:** 128 MB total, shared with the kernel, MainUI or PyUI (spruce's UI is Python) and RetroArch when
  used. Onion adds a 128 MB SD swap file (S3). A sensible design ceiling is about **32–48 MB per game**: runtime,
  decoded atlases at 16 bpp and audio buffers. This is an *unverified* engineering estimate; measure free RAM on Kevin's
  device first with `free` over SSH.

### Candidate routes, evaluated

| Route | How | Pros | Cons | Verdict |
|---|---|---|---|---|
| **(a) Native SDL2 app embedding QuickJS-ng plus a small canvas-2D-like API** | One C binary: QuickJS-ng runs the game's JS (TS → ES2023 bundle, via esbuild or similar). A C 2D API (`drawImage` from atlases, `fillRect`, text, transforms limited to translate/scale/flip) renders to an RGB565 surface, scaled to 640x480 or 752x560. Input arrives as SDL key events (mapping above). Audio goes through SDL_mixer. Packaged as `App/OGM/` | Modern JS (quickjs-ng tracks the latest ECMAScript, S15). Full control. Direct sockets and HTTPS for score sync. App format is the same on stock, Onion and spruce. Easy desktop dev build (same code on x86 SDL2) | Per-device glue: SDL2 driver quirks (mmiyoo, 180° rotation), packaging per firmware family. On other handhelds it would need PortMaster-style packaging | Strong |
| **(b) TIC-80 JS carts** | Transpile the game into a TIC-80 cart | Already installed everywhere RetroArch is | 240x136 and 16 colours; the bundled cores run **Duktape ES5.1** (S3/S4 strings); the asset model is TIC sprites/maps. OGM games would need full re-authoring | Reject (demake only) |
| **(c) WASM-4 / MicroW8 carts** | Compile the game to wasm | MicroW8 is bundled (Onion, spruce); WASM-4 core exists | TypeScript does not compile to wasm without a rewrite (for example in AssemblyScript). WASM-4 is 160x160 with 4 colours, MicroW8 256 KB memory and a 256 KB module. Interpreted via wasm3 anyway | Reject |
| **(d) Our own libretro core (QuickJS-ng plus a software framebuffer)** | Same engine as (a), but the host is `retro_run` instead of SDL. The "ROM" is an `.ogm` bundle. Launch from an `App/` entry or a custom system folder | RetroArch is the one runtime common to **every** firmware and device class (Onion, spruce, Allium, MinUI's minarch, knulli, muOS, ROCKNIX, Android). We get input mapping, audio, scaling, save states and in-game menus for free. armhf and aarch64 builds cover the whole class | Networking inside a core is non-standard (do it in the launcher instead). RetroArch overhead (memory, a menu UI that users can mis-configure). Pull-model audio and video must be fitted | **Strongest for reach** |
| **(e) Transpile TS → Lua for Lutro / LÖVE** | TypeScriptToLua-like transpile plus a LÖVE-API shim | Lutro bundled on Onion | Lutro compatibility is weak (Onion ⚠); no native LÖVE on the Mini. Two transpilers deep; JS semantics drift | Reject |
| **(f) Pre-rendered / video** | Render gameplay or attract mode to H.264, play with ffplay | Trivial; hardware decoder exists | Not interactive | Use only for trailers or attract loops |

**Three.js / WebGL games are out of scope on the Mini Flip.** There is no GPU (S12), and the only GLES is CPU
SwiftShader (S4 strings, S13). 3D OGM games could at most export a pre-rendered video (f), or wait for aarch64 devices
with Mali or PowerVR GPUs (see Q7).

---

## 4. Getting files onto the SD card

| Method | Firmware | Details | Source |
|---|---|---|---|
| **SD card reader** | all | FAT32 card, drag the `App/` folder on. Universal fallback | S3, S4, S6 install docs |
| **HTTP file server (browser)** | Onion | filebrowser; `http://<ip>`; upload/download, editor, terminal; `admin`/`admin` | S3 `02-http-file-server.md` |
| **Wi-Fi File Transfer (browser plus FTP)** | spruce | SFTPGo; `http://<ip>:8080` and FTP `:21`; `spruce`/`happygaming` | S5 `13.-Using-Apps.md` |
| **FTP** | Onion, Allium, spruce | bftpd (Onion `onion`/`onion`); Allium Settings → Wi-Fi → FTP | S3 `04-ftp.md`, S6 README |
| **SSH/SFTP/SCP** | Onion, spruce | dropbear plus sftp-server; `ssh onion@<ip>` or `spruce@<ip>` | S3 `03-ssh-sftp.md`, S5 |
| **Samba** | Onion, spruce | `\\<ip>`; Onion `onion`/`onion`, spruce `spruce`/`happygaming` | S3 `01-samba-file-sharing.md`, S5 |
| **Syncthing** | spruce, Allium | Continuous folder sync (useful for a "send to handheld" folder) | S5, S6 |
| **ADB over Wi-Fi** | MinUI (`ADBD.pak`), spruce (network ADB setting, off by default) | `adb push` | S7 `ADBD.pak/launch.sh`, S4 `App/adbd`; spruce setting [search] S21 |
| **On-device downloader** | spruce **Game Nursery** | Downloads 7z bundles from a GitHub release (`spruceUI/Ports-and-Free-Games/releases/download/Nursery`) and unpacks them into place | S4 `App/GameNursery/*.sh` |
| Telnet / VNC / hotspot | Onion | Debug, screen share, device-as-access-point for transfers away from a router | S3 docs |

An **OGM in-app "Send to handheld"** flow could therefore target, in order of friction: (1) a ZIP download for the SD
card, (2) upload to the device's own web file server on the LAN (Onion `:80` filebrowser API, spruce SFTPGo `:8080`),
or (3) an on-device OGM updater that pulls from the OGM server (Q5).

---

## 5. Wi-Fi capabilities a custom app can use

- **Tools on the device.** Onion ships `curl`, `wget`, `openssl`, `jq`, `rsync`, `ntpdate`, `sqlite3`, `libcurl.so.4`,
  `libssl.so.3` and mbedTLS. spruce ships a **static `curl`**, `wget`, `jq`, `python`, `darkhttpd`, `dufs` and
  `libssl.so.1.1` [code S3 `.tmp_update/bin` and `lib`; S4 `spruce/bin`, `spruce/miyoomini/lib`; `file
  spruce/bin/curl` = static ARM EABI5].
- **Certificates differ by firmware:**
  - **spruce** ships a CA bundle, `spruce/etc/ca-certificates.crt`, exported as `SSL_CERT_FILE` in
    `helperFunctions.sh` and `appEnv.sh`. Its OTA verifies TLS first and falls back to `-k` only on TLS errors
    (`runtimeHelper.sh` `fetch_release_info`).
  - **Onion** calls `curl -k` everywhere (OTA, scraper, net check), i.e. **no certificate verification**. A custom app
    on Onion must ship its own CA bundle.

  [code S4, S3]
- **Time sync matters for TLS and for score timestamps:**
  - Onion: `update_networking.sh` tries timeapi.io and then `ntpdate -t 3 -u time.google.com`, then `hwclock -w`.
  - spruce: "Sync Time/RTC with network" in Advanced Settings → Network. Its scraper requires a correct RTC.
  - Allium: NTP in Settings.

  The SSD202D has an RTC (32 kHz crystal, S12); whether it keeps time across power-off is battery-backed and
  *unverified* on the Flip. [code S3, S5, S6]
- **Can an app download updates and sync scores? Yes.** Precedents run on the device today: Onion's OTA (GitHub
  releases API plus download), spruce's OTA, Game Nursery and Theme Garden, and native PICO-8 Splore browsing the BBS
  (S3, S4). Recommended pattern:
  1. `launch.sh` checks for Wi-Fi.
  2. `curl --cacert ./ca.pem` fetches `https://<ogm>/handheld/manifest.json`, downloads new or updated `.ogm`
     bundles, and POSTs queued score/save files.
  3. It then starts the player.

  Keep networking out of the render loop and the libretro core. Users must enable Wi-Fi in the firmware first (the
  radio is powered on demand, S4). Wi-Fi costs battery and heat (S5 Wi-Fi page).

---

## 6. Toolchains and running Miyoo binaries on x86

- **Cross toolchain:**
  - **`shauninman/union-miyoomini-toolchain`**: a Docker image (Debian buster) with a buildroot-made
    `arm-linux-gnueabihf` toolchain based on **GNU Arm 8.3-2019.03**. `make shell` puts you in it with `CROSS_COMPILE`
    set (`/opt/miyoomini-toolchain/usr/bin/arm-linux-gnueabihf-`) and `UNION_PLATFORM=miyoomini`. Onion's own build
    uses it (`make with-toolchain`) [code S16 README, `support/setup-*.sh`; S3 `08-guides/03-dev/01-setup.md`].
  - **steward-fu's `mini_toolchain-v1.0`** builds his SDL2 and SwiftShader [code S13].
  - anzz1's toolchain and Vagrant setup [code S12 README].
- **SDL2 on the device:**
  - **spruce ships SDL2** for the Mini in `spruce/miyoomini/lib`: `libSDL2-2.0.so.0` (built from
    `github.com/XK9274/sdl2_miyoo@478ddde`), SDL2_gfx, SDL2_image, SDL2_mixer, SDL2_ttf, and SwiftShader
    `libEGL`/`libGLESv2`.
  - **Onion ships SDL2** inside `lib/parasyte`.
  - **steward-fu/sdl2** is the buildable public source (SDL 2.0 with an MI_GFX backend; SDL2_image, SDL2_mixer,
    SDL2_ttf and SDL2_net in `dependency/`).
  - The **XK9274/sdl2_miyoo** repo was **not clonable** here (needs auth: private or removed).

  For a self-contained app, **bundle our own `libSDL2` in `App/OGM/lib`**, as the C# example does (S14).
  [code S4, S3, S13]
- **Emulation on x86, [measured]:** this sandbox already has `qemu-arm`, `qemu-arm-static` and
  `arm-linux-gnueabihf-gcc 13`. A static armhf `qjs` built for Cortex-A7 ran under `qemu-arm` unchanged. CI can
  unit-test the JS runtime and the C rasteriser (headless, writing PNG frames) on x86 via qemu-user. Caveats:
  - Dynamic linking against the device's libc needs the Miyoo toolchain's sysroot; device glibc version *unverified*.
    Static linking, or building with the union toolchain, sidesteps this.
  - MI_GFX/`mmiyoo` SDL cannot be emulated, so CI needs a desktop SDL2 or a headless backend.
- **Simulators:** Allium includes a desktop simulator for its UI (S6 README). No full-system Miyoo emulator was found
  (*unverified*).

---

## 7. Similar handhelds (brief)

| Device | SoC / CPU | RAM | Screen | Wi-Fi | GPU | OS options (from code) | PortMaster |
|---|---|---|---|---|---|---|---|
| Anbernic RG35XX Plus / H / SP / Pro / 2024, RG28XX, RG34XX(SP), RG40XX H/V, RG CubeXX | Allwinner **H700**, 4x Cortex-A53 1.5 GHz [search S38] | **1 GB** LPDDR4 (RG40XX H) [search S38] | 640x480 (most), 720x480 (RG34XX), **720x720** (CubeXX) [code S4 h700 cfgs] | yes on H/Plus/SP/40XX/CubeXX (BT 4.2 on CubeXX) [search S38] | Mali-G31 (*unverified*) | **knulli** (`knulli-h700`), **muOS** (rg28xx-h, rg34xx-h/sp, rg35xx-2024/h/plus/pro/sp, rg40xx-h/v, rgcubexx-h), **ROCKNIX** (H700 DTS for all of these), spruce (BaseOS), NextUI (H700) [code S17, S18, S19, S4, S8] | yes (knulli, muOS, ROCKNIX, spruce) [code S4 PortMaster `devices`] |
| TrimUI Smart Pro / Smart Pro S / Brick / Brick Pro | **A133 Plus** 4x A53 1.8 GHz (Pro S: A523 per search) | 1 GB | 1280x720 (Smart Pro), 1024x768 (Brick) [code S4 tina-stock cfgs] | yes | PowerVR GE8300 [search S39] | stock, spruce, **NextUI**, MinUI, knulli (`knulli-a133`), muOS (tui-brick, tui-spoon) [code S4, S8, S17, S19] | yes |
| Powkiddy RGB30 | Rockchip **RK3566** 4x A55 | 1 GB | **720x720** [code S4 `RGB30.cfg`] | yes [search S40] | Mali-G52 | **ROCKNIX** (RK3566 panel patch "for RGB30"), knulli (`knulli-rk3566`), spruce (dArkMoss) [code S18, S17, S4] | yes |
| Miyoo Flip (MY355) | RK3566 | 1 GB | 640x480, 2 sticks | yes | Mali-G52 | stock, spruce, MinUI (Legacy) [code S4, S7; specs search S35] | yes (spruce) |
| Miyoo A30 | Allwinner A33, **Cortex-A7 (armhf)** | 512 MB | 640x480, 1 stick | yes (2.4 GHz) | Mali-400 (*unverified*) | stock, spruce, MinUI [code S4 `A30.cfg` armhf; S5 Wi-Fi page; specs search S35] | **no** ("not supported on the Miyoo A30", S5) |
| Retroid Pocket 5 (Android) | Snapdragon 865 | 8 GB | 5.5" 1080p AMOLED | yes | Adreno | **Android 13** (RetroArch for Android; a real browser/WebView). Linux dual-boot (ROCKNIX SM8250 tree) [search S41; code S18 `devices/SM8250`] | via ROCKNIX |

**Common runtimes across the class:**

- **RetroArch / libretro** is present on every one: Onion, spruce, Allium, MinUI minarch, knulli, muOS, ROCKNIX and
  Android.
- **PortMaster** (SDL2 plus GLES on aarch64 Linux CFWs) covers everything above except the Miyoo Mini family and the
  A30.
- Android devices can simply run the **web build** in a browser or WebView.

So: a libretro core built for **armhf plus aarch64** (plus Android) has the widest reach. A native SDL2 build reaches
the aarch64 devices through PortMaster packaging and the Mini family through `App/`.

---

## Recommendation

**MVP route: a small "OGM Player" engine in C, using QuickJS-ng plus a C 2D rasteriser. Ship it first as a native
SDL2 app in `App/OGM/` on the Mini Flip (route a), and structure it so the same engine builds as a libretro core (route
d) for the wider handheld class in phase 2.**

Why this route:

1. **It keeps OGM games in TypeScript.** quickjs-ng runs modern ECMAScript (S15). The export step is a bundle, plus an
   API shim that maps the game's canvas-2D/Phaser calls onto a constrained draw API. It is not a rewrite. TIC-80,
   WASM-4, MicroW8 and Lutro all force a rewrite into tiny palettes and resolutions (Q3 table).
2. **It fits the hardware.** The binary is 1.3 MB [measured]. The heavy pixel paths (atlas blits, fills, text,
   integer scaling into 640x480 or 752x560 RGB565, with 180° rotation handled) stay in C, using MI_GFX/SDL where
   possible. JS only runs logic and issues draw calls. Target a logical resolution of **320x240 drawn at 2x** (or
   native 640x480 for UI-light games), 30–60 fps, and roughly 32–48 MB per game (*unverified* estimate; measure on
   Kevin's device).
3. **The native app first, because the Mini Flip MVP needs Wi-Fi sync and quick iteration.** The `App/` format is
   shared by stock, Onion and spruce (S3, S4, S14). Bundled SDL2 with `SDL_VIDEODRIVER=mmiyoo` is a proven pattern
   (S14). The launcher can fetch updates and post scores with curl and its own CA bundle before the game starts (Q5).
4. **The libretro core second, because it is the only runtime common to every similar handheld** (Q7). The same C
   engine behind a `retro_run` host gives RetroArch's input mapping, audio, save states and scaling on H700, A133,
   RK3566 and Android devices. Networking stays in the launcher script, not in the core.
5. **Recommend spruceOS to creators on the Mini Flip.** It has a stable Flip build, ships a CA bundle, SSH, SFTPGo,
   Syncthing and OTA, and covers 30+ devices with one card layout. Its Game Nursery is a model for an OGM on-device
   catalogue (S4, S5). Still support stock, Onion and Allium through the shared `App/` format.

**Out of scope on the Mini Flip:** Three.js/WebGL (no GPU; SwiftShader only), browsers, and PortMaster/LÖVE. For 3D
games, offer a video export at most.

**First spike:**

1. Measure on Kevin's Flip: free RAM, the `qjs` bench, the `mmiyoo` SDL2 blit rate at 640x480 and 752x560, and the
   firmware version (`/etc/fw_printenv miyoo_version`).
2. Port one 2D OGM game through the shim.
3. Check input via the SDL key mapping above.

---

## Sources

Codes: **[code]** = cloned repo or file read in this session; **[search]** = WebSearch result summary only (page not
openable from this sandbox; treat as unverified); **[measured]** = built and run here.

| ID | Source (URL) | Type | Supports |
|---|---|---|---|
| S3 | https://github.com/OnionUI/Onion (branches `main` @07505ea 2026-01-21 and `v4.5-dev` @2026-02-07; tags via `git ls-remote`). Files: `src/common/system/device_model.h`, `static/build/.tmp_update/runtime.sh`, `.../script/network/update_networking.sh`, `.../script/ota_update.sh`, `.../bin/`, `.../lib/parasyte/`, `static/packages/App/*`, `website/docs/07-apps/03-network-features/*.md`, `website/docs/04-emulators/05-miscellaneous/*.md`, `website/docs/08-guides/03-dev/01-setup.md`, `website/docs/05-ports-collection/index.md` | code | Onion Flip status (dev only), 752x560 logic, 180° rotation, network services, NTP, `curl -k`, curl/openssl present, OTA, app format, fantasy cores, 128 MB swap, toolchain, SDL key map |
| S4 | https://github.com/spruceUI/spruceOS (`Development` @2026-12-10; tag v4.7.0 2026-12-05). Files: `spruce/scripts/platform/miyoomini/{MiyooMini.cfg,MiyooMini.sh,MIYOO_MINI_FLIP.cfg,MIYOO_MINI_FLIP.sh}`, `spruce/scripts/platform/*/*.cfg`, `spruce/miyoomini/{bin,lib,drivers}`, `spruce/bin`, `spruce/etc/ca-certificates.crt`, `spruce/scripts/{helperFunctions.sh,appEnv.sh,runtimeHelper.sh}`, `App/{GameNursery,PortMaster,RandomGame}/*`, `Emu/TIC/config.json`, `RetroArch/.retroarch/cores/*`, README | code | Flip model facts (752x560, AXP, lid, RTL8188FU, no sticks, CPU clocks, kernel 4.9.84), SDL2 (XK9274) and SwiftShader, CA bundle, curl/python, Game Nursery, PortMaster device list, other devices' resolution and arch |
| S5 | https://github.com/spruceUI/spruceOS/wiki (cloned `spruceOS.wiki.git`): `Supported-Devices.md`, `13.-Using-Apps.md`, `14.-WiFi-Configuration.md` | code/docs | spruce Flip "Stable", Wi-Fi File Transfer `:8080` and FTP, SSH, Samba, Syncthing, RTC sync, PortMaster not on A30 |
| S6 | https://github.com/goweiwen/Allium (@2026-11-13; tag v1.0.3): README, `crates/common/src/platform/miyoo/mod.rs`, `static/Apps/*.pak/config.json` | code | Allium Flip support, Wi-Fi features (NTP/Telnet/FTP/Syncthing), OTA, `.pak` app format, simulator |
| S7 | https://github.com/shauninman/MinUI (@2025-11-27): README device table, `workspace/miyoomini/platform/platform.{c,h}`, `skeleton/EXTRAS/Tools/miyoomini/*.pak` | code | MinUI Flip "Legacy" since 20251023, MY285 detection, 752x560, ADBD pak with 8188fu Wi-Fi bring-up |
| S8 | https://github.com/LoveRetro/NextUI (@2026-11-12): README | code | NextUI devices (TrimUI, H700 only; no Miyoo Mini) |
| S9 | https://github.com/nesbox/TIC-80 (@2026-12-09): README, `CMakeLists.txt`, `cmake/quickjs.cmake`, `cmake/libretro.cmake` | code | TIC-80 limits (240x136, 16 colours), JS support, QuickJS-ng in current upstream, libretro build |
| S10 | https://github.com/aduros/wasm4 (@2026-11-17): README, `runtimes/native/CMakeLists.txt` | code | WASM-4 specs (160x160, 4 colours, 64 KB), wasm3 runtime, libretro build |
| S11 | https://github.com/libretro/libretro-super (@2026-12-10): `dist/info/{wasm4,uw8,tic80,lutro,chailove}_libretro.info` | code | Fantasy/engine cores that exist; no JS core |
| S12 | https://github.com/anzz1/miyoomini-resources: `doc/SSD202D_pb_S_v01.pdf`, `doc/BL-M8188FU3.pdf`, README | code/datasheet | SSD202D: 2x Cortex-A7 up to 1.2 GHz, NEON/FPU, caches, 2D engine, H.264/H.265, embedded DDR3, RTC; RTL8188FTV 2.4 GHz b/g/n |
| S13 | https://github.com/steward-fu/sdl2: README | code | Miyoo SDL2 via MI_GFX; SwiftShader EGL/GLES build; toolchain; supported on stock and Onion |
| S14 | https://github.com/LostQuasar/SDL2_MiyooMiniExample: `launch.sh`, `config.json`, readme | code | Self-contained `App/` layout with bundled `libSDL2`, `SDL_VIDEODRIVER=mmiyoo` |
| S15 | https://github.com/quickjs-ng/quickjs (@2026-12-03): README, `docs/` | code | quickjs-ng "small and embeddable", tracks the latest ECMAScript; source used for the [measured] build |
| S16 | https://github.com/shauninman/union-miyoomini-toolchain (@2025-11-11): README, Dockerfile, `support/setup-toolchain.sh`, `support/setup-env.sh` | code | Docker cross toolchain, GNU Arm 8.3, env vars |
| S17 | https://github.com/knulli-cfw/distribution (@2026-06-16): `configs/knulli-*.board` | code | knulli targets: H700, A133, RK3326, RK3566, SM8250 |
| S18 | https://github.com/ROCKNIX/distribution: `projects/ROCKNIX/devices/*`, H700 DTS list, RK3566 RGB30 patch | code | ROCKNIX SoC families and Anbernic H700 device trees, RGB30, SM8250 |
| S19 | https://github.com/MustardOS/internal (@2026-12-11): `device/*` | code | muOS device list (Anbernic H700 family, TrimUI Brick/Spoon) |
| S28 | https://github.com/PortsMaster/PortMaster-GUI (@2026-12-04): `PortMaster/device_info.txt`, `PortMaster/miyoo/*` | code | PortMaster per-CFW layers (muos, trimui, knulli, miyoo, spruce) |
| M1 | quickjs-ng cross-compiled with `arm-linux-gnueabihf-gcc 13 -mcpu=cortex-a7`, run with `qemu-arm` in this sandbox | measured | 1.3 MB static binary; qemu-user runs armhf binaries on x86 |
| S20 | https://www.litnxt.com/blogs/news/%F0%9F%93%8Csurwish-onion-os-update-for-the-miyoo-mini-flip-full-compatibility-new-features-and-huge-improvements ; https://newreleases.io/project/github/goweiwen/Allium/release/v0.28.1 ; https://steamdeckhq.com/news/miyoo-mini-flip-review/ | search | Surwish Onion fork for the Flip (2025-11-21); Allium lid option; "OnionOS does not officially support" (Mar 2026) |
| S21 | https://newreleases.io/project/github/spruceUI/spruceOS/release/v4.6.0 ; …/v4.5.6 | search | spruce network ADB setting; Mini Flip firmware updater |
| S30 | https://retrohandhelds.gg/miyoo-mini-flip-first-impressions/ ; https://www.notebookcheck.net/Miyoo-Mini-Flip-Pocket-friendly-clamshell-gaming-handheld-revealed-as-smaller-alternative-to-Anbernic-RG34XX-SP-and-Powkiddy-V90S.1017209.0.html ; https://retroranker.site/devices/miyoo-mini-flip | search | SSD202D, 128 MB DDR3, 2.8" "750x560", 2.4 GHz Wi-Fi, 2,500 mAh, 1x microSD |
| S31 | https://www.notebookcheck.net/Miyoo-Mini-Flip-New-pocketable-gaming-handheld-released-with-Game-Boy-Advance-SP-looks-improved-hinge-mechanism-and-Onion-OS-support.1142296.0.html | search | Same chipset as the Mini v4, 128 MB |
| S32 | Notebookcheck "available from today … $52.99 … includes a 64 GB microSD" (same article family as S31); https://www.yankodesign.com/2025/12/27/miyoo-mini-flip-shrinks-retro-gaming-into-a-2-8-inch-folding-square/ | search | Price, L/L2/R/R2 placement |
| S33 | https://www.androidauthority.com/miyoo-mini-flip-launch-3608182/ | search | No sticks (unlike the Miyoo Flip); Onion support delayed |
| S34 | https://notebookcheck.net/Miyoo-Mini-Plus-gets-refreshed-with-a-more-powerful-processor.1433664.0.html ; https://gizmodo.com/miyoo-mini-plus-review-bigger-screen-is-not-better-1850167686 | search | Mini Plus 3.5" 640x480; Mini Plus V2 refresh (unverified) |
| S35 | https://handhelds.wiki/Miyoo_Flip ; https://www.notebookcheck.net/Miyoo-A30-Full-specifications-for-new-retro-gaming-handheld-detailed-with-Nintendo-64-emulation-performance-shown.830249.0.html | search | Miyoo Flip RK3566/1 GB/Mali-G52/640x480; A30 A33/512 MB/2.8" 640x480 |
| S36 | https://exoticorn.github.io/microw8/docs ; https://github.com/exoticorn/microw8 | search | MicroW8 320x240, 256 colours, 256 KB |
| S37 | https://bellard.org/quickjs/bench.html ; https://www.finnie.org/2015/02/21/raspberry-pi-2-ubuntu-raspbian-benchmarks/ | search | No Cortex-A7 QuickJS numbers; Pi 2 SunSpider/Octane (JIT engine) |
| S38 | https://www.notebookcheck.net/RG-CubeXX-Anbernic-confirms-full-specs-of-new-1-1-retro-gaming-handheld-before-impending-release.901752.0.html ; https://www.notebookcheck.net/Anbernic-RG40XX-H-New-retro-gaming-handheld-released-as-cheaper-RG-Cube-alternative.863703.0.html ; https://www.notebookcheck.net/Anbernic-RG35XX-H-Launch-date-pricing-and-full-specifications-confirmed-for-new-retro-gaming-handheld.789003.0.html | search | H700 4x A53 1.5 GHz, 1 GB LPDDR4, CubeXX 720x720 and BT 4.2, RG35XX H Wi-Fi/BT/HDMI |
| S39 | https://retrocatalog.com/retro-handhelds/trimui-smart-pro ; https://retrocatalog.com/retro-handhelds/trimui-smart-brick ; https://steamdeckhq.com/news/trimui-smart-pro-s-specs-revealed-with-new-a523-chip-new-home-button-and-more/ | search | TrimUI A133 Plus, 1 GB, PowerVR GE8300; Smart Pro S A523 |
| S40 | https://www.notebookcheck.net/Powkiddy-RGB30-New-compact-gaming-handheld-revealed-with-Rockchip-RK3566-and-a-720p-1-1-display.742419.0.html | search | RGB30 RK3566, 1 GB, 720x720 |
| S41 | https://www.notebookcheck.net/Retroid-Pocket-5-released-packing-high-end-features-for-fans-of-budget-Android-gaming-handhelds.886426.0.html ; https://liliputing.com/retroid-pocket-5-is-a-219-handheld-game-console-with-a-5-5-inch-display-snapdragon-865-and-android-or-linux-support/ | search | Retroid Pocket 5: SD865, 8 GB, Android 13, 1080p, Linux dual-boot |

**Hosts to allow** if someone wants the [search] rows re-checked from a session: notebookcheck.net, retrohandhelds.gg,
retrododo.com, androidauthority.com, handhelds.wiki, bellard.org, docs.libretro.com, portmaster.games, onionui.github.io.
