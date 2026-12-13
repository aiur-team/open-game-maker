# Handheld export: architecture

**2026-12-11 · Research only, nothing built · MVP: Kevin plays Blobs VS Blocks on his Miyoo Mini Flip · Later:
other games, Steam Deck, Anbernic/TrimUI-class handhelds, Android handhelds.**

> "blobs on flip is my MVP" (Kevin, 2026-12-11). This doc was revised the same day to make that the MVP; the change
> is decisions D19–D26 and the design is [blobs-flip.md](blobs-flip.md).

Pack: [requirements](requirements.md) · [decisions](decisions.md) · [Blobs on the Flip](blobs-flip.md) · [build order](build-order.md)
([JSON](build-order.json)) · [ticket deep dives](tickets/) (pre-D19 ones yield to D19–D26 and [blobs-flip.md](blobs-flip.md)) · [research notes](research/) (incl. the [Blobs runtime spike](research/blobs-flip-spike.md)) · companion
[portable game standard](portable-game-standard.md) ([its build order](standard-build-order.md)).

Labels: **Now** = exists in the repo today, **Extend** = existing code changes, **New** = new code.
*Provisional* = rests on evidence still to be measured on hardware.

---

## 1. Problem

*Kevin wants to play OGM games on his new Miyoo Mini Flip and on a Steam Deck, keep high scores, and update them with
no fuss. Today an OGM game can only run inside the hosted web app.*

| Pain | Who | Evidence |
|---|---|---|
| **No way out of the browser.** A game boots only when the hosted OGM host answers its `hello`; `createGameFrame` refuses any non-http origin | Players with handhelds | `packages/host/src/frame.ts:111-114`, `packages/sdk/src/core/boot.ts:42-44` ([code read §4](research/ogm-code-read.md)) |
| **The Mini cannot run a web game.** 2× Cortex-A7, 128 MB, no 3D GPU, no browser; all five games today are three.js, Phaser, Kaboom (WebGL) or an emulator in WASM | Kevin's Flip | [devices note Q1/Q3](research/devices-firmware-runtime.md), [code read §2](research/ogm-code-read.md) |
| **Controls assume phones.** On-screen controls show only on coarse pointers and come back 2 s after a pad press; no user setting; Start/Select unbound; confirm hard-coded to the bottom button in three places | Every pad player | `packages/host/src/overlay.ts:724-733`, `gamepad.ts:38` ([controller note §0](research/controller-onscreen-controls.md)) |
| **Nothing to sync.** No high-score API, no device pairing, no offline cache (service worker is pass-through) | Families who play offline | [code read §5/§6](research/ogm-code-read.md), `packages/host/src/sw/game-cache.ts:8-12` |

What already helps: relocatable builds (`base: './'`), a release model with build ids (`packages/contracts/src/releases.ts`),
replay files and fake-gamepad QA steps (`packages/host/src/replay.ts`, `packages/gm-verify/src/qa/player.ts:252-280`),
save revisions with device ids and client sequence numbers (`packages/db/src/schema/saves.ts`), and the earlier export
research (#1482) with a rights gate design.

## 2. Solution

*Ship a small native "OGM Player" to the Mini that runs mini-profile games from `.ogmpak` files, keeps scores in
signed local files, and updates itself and its games over Wi-Fi after a one-time pairing. **The first and MVP game is
Blobs VS Blocks**: a second entry over its unchanged rules and CPU, drawn on the mini Canvas2D subset at the Flip's
native 752×560 with art baked from the existing Blobs render, so Kevin plays solo Endless and Versus-CPU on his Flip
and his score syncs back to OGM. Make the host's controller
layer device-aware with an Auto/Show/Hide on-screen controls setting. Reach the Steam Deck later with a Chrome kiosk
shortcut, and every other handheld with a libretro build of the same Player.*

**MVP acceptance (D19):** Kevin plays Blobs VS Blocks on his Miyoo Mini Flip — solo Endless and Versus-CPU (CPU
levels 1–3) — installed from the zip and updated with one "Update all" over Wi-Fi, on the Flip's buttons, with his
score synced back to the Blobs tile in OGM, after approving harness stills of the Flip build (HX-56).

**In scope (MVP):** the Player (runtime with native `structuredClone` and a CPU worker on the second core, presenter,
library screen, updater), the export UX and API, `.ogmpak` packing and SD layouts for spruceOS/Onion/MinUI/Allium,
pairing, the library/update API, scores and save sync over Wi-Fi, device input profiles, the device-free test harness,
and **Blobs on the Flip** (E10: mini entry, renderer, baked art, audio tier, input map, scores, review card).

**Later:** other games on the Mini (portable-2d template, House of Loki ROM, RestoreBound), Blobs online play and
CPU levels 4–5 on the Flip, the web on-screen controls setting (HX-06), "Write to SD card" (HX-26), SD-drop score
import (HX-31), Steam Deck installer and input fixes, offline cache, libretro core for Anbernic/TrimUI-class devices,
an offline web zip for Android handhelds, QR score claims, saves "copy from device" UI, flagged-score review UI.

**Out:** WebGL rendering on the Mini (Blobs reaches it through a Canvas2D-subset entry, not WebGL), public leaderboards, multiplayer on handhelds.

**Division of labour with the companion standard.** The [portable game standard](portable-game-standard.md) says
what a *game* declares (`portable` manifest block, capability profiles, the mini Canvas2D subset, local saves,
`host.textEntry`, `gm export --profile`, `gm verify profile`, the `portable-2d` template, House of Loki as a GBA ROM).
This doc owns everything after the game is built: runtime, packaging, install, updates, sync, controllers on device,
the Deck shell and the harness. Shared tickets are reconciled in the build order (decision D17).

### Key decisions

<details open><summary><b>D19–D22 · MVP = Blobs on the Flip; runtime verdict; native resolution; baked art</b></summary>

Kevin: "blobs on flip is my MVP". A spike ran Blobs' unchanged rules and CPU in QuickJS-ng (V8-identical digests,
14 MB RSS). Rules fit easily (≈1–2 ms/tick on the A7, estimated); CPU searches (16–84 ms on x86 at levels 1–3) would
freeze the frame thread on the A7, so the CPU runs on the second core and the Flip offers levels 1–3. QuickJS-ng lacks
`structuredClone`, which Blobs uses; the Player provides it natively. Node/V8 is a reserve, rejected for memory.
Blobs draws at native 752×560 with sprites baked from its own three.js render and anime HUD, never new art, and Kevin
approves harness stills before hardware. [research/blobs-flip-spike.md](research/blobs-flip-spike.md),
[blobs-flip.md](blobs-flip.md).
</details>

<details><summary><b>D1 · Mini runtime = native "OGM Player" (QuickJS-ng + own 2D framebuffer)</b></summary>

Games stay TypeScript on the same SDK. The game's JS runs in QuickJS-ng; every pixel operation is C. A spike in this
session produced identical frames and game state on x86, on qemu-armhf with the real Miyoo toolchain (GCC 8.3) and in
a 128 MB armv7 container ([harness note §4](research/local-emulation-harness.md)). Rejected: TIC-80 (ES5.1 Duktape,
240×136, 16 colours), WASM-4/MicroW8, Lua transpile, video, software WebGL. *Provisional:* frame rate on the device
(HX-14 measures it).
</details>

<details><summary><b>D3 · Native App first, libretro core second</b></summary>

`App/OGM/{config.json,launch.sh}` works on stock, Onion and spruce and lets the launcher run curl for updates. RetroArch
is the only runtime on every other handheld, so the same core is built as `ogm_libretro.so` in phase 2.
</details>

<details><summary><b>D8 · On-screen controls: Auto / Show / Hide, default Auto</b></summary>

Auto uses a sticky input modality: a pad press or key hides the controls until the player touches the screen; a
device profile with physical controls starts hidden; touch-only devices show them; the last pad disconnecting shows
them and opens the host pause. Show and Hide override everything. Saved per device in `ogm.settings`. On the Mini the
row is hidden (no touchscreen).
</details>

<details><summary><b>D10/D11 · Upgrades: pair once, then "Update all"; offline zip or "Write to SD card"</b></summary>

With Wi-Fi the Player fetches the library list, downloads changed `.ogmpak`s and its own new version, verifies
sha256, swaps a `current` pointer, keeps one previous version and rolls back after two failed starts. Without Wi-Fi
the app gives one zip, or writes the changes straight to the card in Chromium.
</details>

<details><summary><b>D12–D14 · Pairing, scores, anti-tamper</b></summary>

A personal export carries a single-use claim token (`pair.json`). The Player trades it for a revocable device
credential. Scores are append-only signed lines merged by `deviceId:seq`; saves keep both copies on conflict; the
server flags odd scores for the game owner instead of rejecting them. Household-only boards (standard S5).
</details>

<details><summary><b>D15 · Steam Deck = Chrome Flatpak kiosk shortcut (later)</b></summary>

One `.desktop` file installs Chrome, grants `/run/udev` so pads appear, writes the Steam shortcut with artwork and
`--kiosk`, and restarts Steam. The OGM web app is the shell, so updates are the site's. Electron is held in reserve.
</details>

Full list with rejected alternatives: [decisions.md](decisions.md).

## 3. Design

*Parts and connections, then the four request flows end to end.*

### 3.1 Parts

```mermaid
flowchart LR
  subgraph Cloud["OGM (existing services)"]
    WEB["apps/web<br/>Export sheet · Import sheet · Settings→Devices<br/>(New)"]
    API["services/api<br/>exports/ devices/ scores/ (New)<br/>saves/ builds/ (Now)"]
    GH["services/games-host<br/>/g/ builds + .ogmpak (Extend)"]
    DB[("packages/db<br/>devices, game_scores,<br/>save_imports (New)")]
  end
  subgraph Build["gm CLI (Extend)"]
    PUB["gm publish<br/>+ PGS-12 export bundle<br/>+ HX-19 .ogmpak"]
  end
  subgraph Mini["Miyoo Mini Flip SD card"]
    APP["App/OGM/<br/>launch.sh · update.sh · cacert.pem"]
    RT["ogmrt (C)<br/>QuickJS-ng · ogm2d · audio · evdev · SDL2 mmiyoo"]
    HOSTJS["host.js<br/>@gm/host pure modules<br/>+ @gm/device-sync"]
    GAMES["OGM/games/&lt;slug&gt;/&lt;buildId&gt;/<br/>current → buildId"]
    DATA["OGM/data/&lt;gameId&gt;/<br/>scores.jsonl · saves/"]
  end
  subgraph Deck["Steam Deck (later)"]
    CHROME["Chrome Flatpak --kiosk<br/>non-Steam shortcut"]
  end
  PUB -->|build tar| API --> GH
  API --- DB
  WEB -->|POST exports| API
  WEB -->|zip / Write to SD card| GAMES
  APP --> RT --> HOSTJS
  HOSTJS --> GAMES
  HOSTJS --> DATA
  APP -->|Wi-Fi: library, paks, sync| API
  CHROME -->|same web app| WEB
```

| Part | Status | Owner tickets |
|---|---|---|
| `@gm/host` gamepad, overlay, settings, frame | **Extend** | HX-02–HX-06, HX-41 |
| Input profiles (`packages/host/src/profiles/*.json`) | **New** | HX-03 |
| `packages/handheld-runtime` (`ogmrt`, `ogm2d`, audio, presenters, `host.js`, Player UI, updater) | **New** | HX-08–HX-13, HX-25 |
| Export bundle (`gm export --profile mini`) | **New** (standard) | PGS-12 |
| `.ogmpak` packer and SD layouts | **New** | HX-19, HX-21 |
| `services/api` exports, devices, scores | **New** | HX-20, HX-23, HX-24, HX-27–HX-31 |
| `packages/device-sync` (file format, signing, merge) | **New** | HX-29 |
| Export and import sheets in `apps/web` | **New** | HX-22, HX-26, HX-31 |
| Harness (`gm verify profile`, fake pads, ARM lane, perf gate, fake API, parity) | **New** | PGS-09, HX-35–HX-39 |
| Deck installer, Deck input fixes, offline cache | **New**, later | HX-41–HX-44 |
| [Mini Canvas2D subset and browser shim](../../../packages/sdk/src/mini/SUBSET.md) | **New** | PGS-10, HX-09 |
| Runtime additions for Blobs: native `structuredClone`, CPU worker on core 2 | **New** | HX-57 |
| Blobs mini entry, renderer, baked art, audio tier, input map, scores (`games/blobs/src/main.mini.ts`, `src/mini/**`, `tools/mini-bake.mjs`) | **New** (open-games) | HX-50–HX-55 |
| Blobs perf budget; review card of Flip stills | **New** | HX-58, HX-56 |

### 3.2 On the card

```
/mnt/SDCARD/
  App/OGM/                         (spruce, Onion, stock; MinUI/Allium use Tools/miyoomini/OGM.pak)
    config.json  launch.sh  update.sh  cacert.pem  icon.png
    bin/ogmrt  bin/ogmrt.prev      lib/libSDL2-2.0.so.0 …   host.js  player.js
  OGM/
    pair.json                      single-use claim token (personal exports only; deleted after pairing)
    device.json  device.key        device id, Ed25519 key (key never leaves the card)
    games/<slug>/<buildId>/        unpacked .ogmpak: portable.json, game/, credits.json
    games/<slug>/current           text file holding the active buildId
    data/<gameId>/scores.jsonl     append-only, signed, chained
    data/<gameId>/saves/<profile>/<slot>.json (+ .bak)
  Roms/GBA/HouseOfLoki.gba         ROM-kind games (PGS-20) go to the firmware's own emulator
```

### 3.3 Controller flow on the device

The Player reads `/dev/input/event0`. `evdev.c` turns key codes into a 16-bit pad mask through the Miyoo profile
(A=57 Space, B=29 LeftCtrl, X=42 LeftShift, Y=56 LeftAlt, L1=18, R1=20, L2=15, R2=14, Select=97, Start=28, Menu=1 —
from Onion `keymap_hw.h` and MinUI `platform.h`, [controller note §1.4](research/controller-onscreen-controls.md)).
`host.js` runs the same `bindControlSet` code as the browser host and hands the game an `ActionFrame` every tick.
Menu opens the host pause; Start is reserved for pause (standard S4); Select is host Back. Stick actions fall back to
the d-pad because the Mini has no sticks.

### 3.4 Flow A — export and first install (MVP)

```mermaid
sequenceDiagram
  actor P as Player (parent)
  participant W as apps/web Export sheet
  participant A as services/api /exports
  participant S as SD card
  participant M as Mini: launch.sh + ogmrt
  P->>W: Game menu → Download → "Miyoo Mini Flip"
  W->>A: POST /api/v1/games/:id/exports {target:"miyoo-mini-flip", mode:"personal"}
  A->>A: exportBlockers(lock) · find .ogmpak for released build · mint ogp1 claim
  A-->>W: 200 {downloadUrl, sizeBytes, blockers:[]}  (409 {blockers} if rights fail)
  W-->>P: OGM-MiniFlip.zip + 3-step guide (unzip to card root · insert · open Apps → OGM)
  P->>S: unzip (or "Write to SD card" in Chromium)
  P->>M: Apps → OGM
  M->>A: (Wi-Fi up) POST /devices/pair/claim {claim, deviceId, publicKey}
  A-->>M: {deviceToken: "ogd1…"}  then pair.json deleted
  M-->>P: Library screen → Play
```

### 3.5 Flow B — upgrade over Wi-Fi (prioritised)

```mermaid
sequenceDiagram
  participant M as Mini Player
  participant A as services/api
  participant G as games-host
  M->>A: GET /api/v1/devices/me/library (Bearer ogd1)
  A-->>M: {runtime:{version,url,sha256}, games:[{slug,buildId,url,sha256,sizeBytes}]}
  M->>M: diff with games/*/current and bin/ogmrt version
  Note over M: Library shows "2 updates" — one press: Update all (auto at launch if enabled)
  M->>G: GET pak (Range resume) → games/<slug>/<newBuild>.part
  M->>M: sha256 ok → unpack → write current (atomic rename) → keep previous build
  M->>M: runtime update → bin/ogmrt.new; launch.sh swaps; two failed starts → restore ogmrt.prev
```

### 3.6 Flow C — scores back into OGM

```mermaid
sequenceDiagram
  participant G as Game (SDK scores.submit)
  participant H as host.js
  participant F as OGM/data/<gameId>/scores.jsonl
  participant A as services/api ingestDeviceRecords
  G->>H: score.submit {board:"main", value:4200}
  H->>F: append {id:"dev42:118", prev, sig, ...}
  alt Wi-Fi
    H->>A: POST /api/v1/devices/me/sync {records[], syncedThrough}
  else no Wi-Fi
    Note over F: user drops OGM/ folder on the Import sheet,<br/>or "Write to SD card" pulls data back
  end
  A->>A: verify sig + chain · flag odd values · merge by id (duplicates ignored)
  A-->>H: {accepted, duplicate, flagged, syncedThrough}
```

Saves follow the same path. A device save that descends from the server's head revision fast-forwards through the
existing `putSaveRevision`; otherwise both copies are kept and the player picks one later (HX-32).

### 3.7 Flow D — Steam Deck (later)

The family downloads `ogm-deck-install.desktop` from the Export sheet in Desktop Mode and opens it. The script installs
Chrome (Flatpak), runs `flatpak --user override --filesystem=/run/udev:ro com.google.Chrome` so pads are visible,
backs up and writes `shortcuts.vdf` with artwork and `--kiosk --start-fullscreen <OGM URL>`, then restarts Steam. In
Game Mode "Open Game Maker" opens the normal web app; the host treats Steam's virtual pad (28de:11ff) and the raw Deck
pad (28de:1205) as one device, and Auto hides the on-screen controls after the first pad press
([Deck note](research/steam-deck-shell.md)).

### 3.8 Budgets per device

| Device class | Bundle (`.ogmpak`) | Peak memory | Textures | Audio | Screen | Source |
|---|---|---|---|---|---|---|
| Miyoo Mini Flip (MVP) | ≤ 24 MB (Blobs est. 13–15 MB) | ≤ 48 MB *provisional* (Blobs est. ≈ 40 MB) | ≤ 512 px, software | MP3 mono 22.05 kHz; ≤ 4 MB decoded SFX; music streamed | Pixel-art games 320×240 → 640×480 / 752×560 (D5); **Blobs native 752×560 / 640×480 (D21)** | standard §1.3, D5, D21, [blobs-flip.md §5](blobs-flip.md#5-audio-tier-and-size-budget-hx-53) |
| Linux handhelds (later, libretro) | ≤ 150 MB | ≤ 256 MB | ≤ 1024 px | 16 MB | 640×480 typical | standard §1.3 |
| Android handhelds (later, web zip) | ≤ 300 MB | ≤ 512 MB | ≤ 2048 px | 32 MB | 4:3 / 16:9 | standard §1.3 |
| Steam Deck (later, web) | hosted; offline pin ≤ 1 GB | ≤ 2 GB | ≤ 2048 px | 64 MB | 1280×800 | standard §1.3 |

Budgets warn first and become gates after HX-14 measures the device (standard S7).

### 3.9 Test and emulation harness (agents, no device)

| Layer | What it proves | How | Ticket |
|---|---|---|---|
| L1 browser lane | layout, input, journeys at 640×480 / 752×560 / 1280×800; mini-subset conformance | Playwright, `gm verify profile`, profile-driven fake pads | PGS-09, HX-36 |
| L2 native x86 | the real runtime on the same JS bundle | `ogmrt game.js --replay r.bin --dump 299:out.png` with SDL dummy driver | HX-08 |
| L3 ARM fidelity | the device binary | Miyoo toolchain + `qemu-arm-static`; 128 MB heap cap | HX-37 |
| Perf | regressions | deterministic QuickJS work units per 60 ticks; callgrind Ir delta | HX-38 |
| L4 libretro | the phase-2 core | RetroArch null drivers, screenshot at frame 300 | HX-45 |
| L5 SD card | the install layout | builder + validator (CRLF, exec bit, ELF arch, budgets) | HX-21 |
| L6 sync | updates and score sync under faults | fake API with 500/slow/drop injection | HX-35 |
| Parity | all layers agree | same replay → same frame hash and state fingerprint everywhere | HX-39 |
| Blobs look | the Flip build reads as Blobs | `ogmrt --dump` stills at 752×560 from scripted replays, beside the phone build's stills, posted as a review card | HX-56 |
| Blobs perf | Blobs fits the Flip | three Blobs replays in the work-unit gate; peak memory in the 128 MB armv7 container | HX-58 |

Kevin is needed three times: approving the HX-56 review card (stills, no hardware), HX-14 (bring-up and calibration,
about 15 minutes; it also runs the Blobs spike bundle), and the HX-40 sign-off, which is him playing Blobs.

## 4. API

*Every endpoint and message the MVP needs. JSON over HTTPS under `/api/v1`; device calls use
`Authorization: Bearer ogd1…`. Full request/response bodies are in the ticket deep dives.*

| Tag | Method and path | Why | Request → response | Errors |
|---|---|---|---|---|
| New | `POST /games/:gameId/exports` | Make an export zip for a device | `{target:"miyoo-mini-flip", mode:"personal"\|"shareable"}` → `{exportId, downloadUrl, sizeBytes, playerVersion}` | 409 `{blockers:[{asset, pack, reason}]}`; 422 game lacks `mini` target |
| New | `GET /games/:gameId/exports/:exportId` | Download (cached by buildId + playerVersion + mode) | → `application/zip` | 404, 410 expired |
| New | `POST /devices/pair/claim` | Trade the card's claim for a device credential | `{claim:"ogp1…", deviceId, publicKey, name:"Miyoo Mini Flip"}` → `{deviceToken:"ogd1…", account:{displayName}}` | 409 used, 410 expired |
| New | `GET /me/devices`, `DELETE /me/devices/:id` | Settings → Devices list and revoke | → `[{id, name, lastSeenAt, platform}]` | 404 |
| New | `GET /devices/me/library` | What to install or update | → `HandheldLibrary {runtime:{version,url,sha256}, games:[{gameId,slug,buildId,version,url,sha256,sizeBytes}]}` | 401 |
| Extend | `GET /g/:game/:build/handheld/:slug.ogmpak` (games-host) | Pak download with Range | → 200/206 | 404 |
| New | `POST /devices/me/sync` | Upload score and save records | `{records:[…], syncedThrough}` → `{accepted, duplicate, flagged, conflicts, syncedThrough}` | 400 bad batch, 401 |
| New | `GET /devices/me/state` | Server heads and bests for the device's games | → `{games:[{gameId, saveHeads, bests}]}` | 401 |
| New | `POST /me/device-imports` | Import from a dropped `OGM/` folder or `.ogmsync` | multipart `.ogmsync` → `{preview}`; `?commit=1` → same shape as sync | 400, 409 device linked elsewhere |
| New | `POST /games/:gameId/scores`, `GET /games/:gameId/scores?board=` | Browser high scores (useful before handhelds) | `{board, value, id}` → `{status:"accepted"\|"duplicate"}`; → `{best, top:[…]}` | 404 board |
| Now | `PUT /games/:gameId/saves/:slotId` | Fast-forward a device save | existing contract (`services/api/src/saves/routes.ts`) | 409, 423 |

Bridge and host messages (game ↔ host, same on web and device):

| Tag | Message | Why |
|---|---|---|
| New | `score.submit` / `score.best` / `score.top` | `HostApi.scores` (HX-27/HX-28) |
| New | `input.modality {kind:"touch"}` (game → host) | Auto mode sees taps inside the cross-origin frame (HX-06) |
| New | `host.input {confirm:"east"\|"south", profile}` | One confirm/back source for SDK menus (HX-05) |
| Extend | `settings` adds `onScreenControls`, `confirmButton` | D8 |
| New (standard) | `lifecycle.suspend`, `host.textEntry`, `host.quit` | PGS-01 |

Types (all in `packages/contracts/src/handheld.ts` or `input-profile.ts`, HX-01):

| Type | Fields |
|---|---|
| `ExportTarget` | `"miyoo-mini-flip" \| "steam-deck" \| "android-zip" \| "libretro"` |
| `OgmPakManifest` | standard §6 `portable.json` + `{pak:1, files:{path: sha256}, sizeBytes}` |
| `HandheldLibrary` | `runtime {version, url, sha256}`, `games[]` |
| `InputProfile` | `id, match {ids[], platform}, source "evdev"\|"sdl-joystick"\|"w3c", buttons {native→HostButton}, sticks 0\|1\|2, controls "physical"\|"touch"\|"both", confirm "east"\|"south", labels` |
| `HostButton` | `south east west north l1 r1 l2 r2 l3 r3 select start menu dpadUp dpadDown dpadLeft dpadRight` |
| `PlayerSettings.onScreenControls` | `"auto" \| "show" \| "hide"` (default `"auto"`) |
| `ScoreRecord` | `{v:1, id:"<deviceId>:<seq>", gameId, buildId, board, value, profile, at, atTrusted, prev, sig}` |

## 5. Build order

*54 HX tickets in 11 epics (39 MVP) plus the companion's PGS tickets (9 MVP since D25). The capstone HX-40 is "Kevin
plays Blobs VS Blocks on his Mini Flip". MVP critical path: **8 tickets**, after the per-ticket deep dives were merged
(HX-01 now imports HX-02's button names). Full contracts, each ticket's deep dive in [tickets/](tickets/), waves and
validation output are in [build-order.md](build-order.md), regenerated by `level.py`.*

| Milestone | Epics | Ready when |
|---|---|---|
| M0 Contracts | E0 (HX-01) + PGS-01 | schemas and fixtures merged |
| M1 Controllers on the Flip | E1 HX-02–HX-05, HX-36 | Miyoo profile binds Blobs' actions in fake-pad journeys |
| M2 Player runs Blobs headless | E2 HX-08–HX-10, HX-57, E7 HX-37/38, E10 HX-50 | Blobs Endless and Versus-CPU replays identical in shim, x86 and ARM `ogmrt` |
| M3 Blobs looks like Blobs | E10 HX-51–HX-54, HX-56 | Kevin approves the Flip stills (gate `kevin-review`) |
| M4 MVP: Kevin plays Blobs on his Flip | E2 HX-11–HX-14, E4, E5 MVP, E6 MVP, HX-55, HX-58, HX-39 | HX-40 scripted run passes and Kevin plays on his Flip |
| M5 Deck *(later, locked)* | E8 HX-41–HX-44 | Deck owner run |
| M6 Wider handhelds and other games *(later, locked)* | E9 HX-45–HX-47, HX-06, HX-07, HX-26, HX-31–HX-34; PGS-14, PGS-20, PGS-25 | HX-49 and PGS-30 capstones |

MVP waves (HX graph alone; bold = critical path, *italic* = Blobs epic E10 and its runtime/perf tickets):

| Wave | Tickets |
|---|---|
| 1 | **HX-02**, HX-08, HX-18 |
| 2 | **HX-01**, HX-10, HX-37, *HX-51*, *HX-57* |
| 3 | HX-03, HX-09, HX-19, HX-21, **HX-23**, HX-35, HX-38, *HX-50*, *HX-53* |
| 4 | HX-04, HX-12, HX-20, **HX-27**, HX-36, *HX-52* |
| 5 | HX-05, HX-22, HX-24, HX-25, HX-28, **HX-29** |
| 6 | **HX-11**, HX-14 (gate: Kevin), HX-30, *HX-54*, *HX-55* |
| 7 | **HX-13**, HX-39, *HX-56* (gate: Kevin review), *HX-58* |
| 8 | **HX-40** Kevin plays Blobs on his Flip |

**Critical path (8):** HX-02 → HX-01 → HX-23 → HX-27 → HX-29 → HX-11 → HX-13 → HX-40 (button names → contracts →
pairing → score records → device-sync → host shim → Player UI → Kevin plays Blobs). The same 8 with the PGS tickets
included.

**Tied lanes.** Three more lanes tie at 8 tickets, so a slip on any of them moves the MVP:

- … HX-29 → HX-11 → HX-39 → HX-40 (parity check).
- HX-02 → HX-01 → HX-03 → HX-04 → HX-05 → HX-54 → HX-56 → HX-40 (Flip input map into the review card).
- HX-02 → HX-01 → HX-03 → HX-12 → HX-25 → HX-14 → HX-58 → HX-40 (presenter → updater → device bring-up → Blobs perf).

**Blobs renderer lane.** HX-08 → HX-57 → HX-50 → HX-52 → HX-56 → HX-40 (PGS-10 → PGS-11 feed HX-50) has slack by
count but carries the most complexity, so it gets the strongest worker.

**Deep-dive effects.** Complexity rose for HX-10, HX-11, HX-12, HX-14, HX-20 and HX-25 (each now 3–4). HX-14 moved to
wave 6 because its bring-up app probes the updater (HX-25) and signing (HX-29). Dropping those two probes would return
it to wave 4 if Kevin's device time is free earlier.

**Capacity.** The widest wave has 9 HX tickets (more with PGS), which fits three rounds of 4 agents. The waits in
waves 1–3 are capacity; the waits after that are dependencies.

## 6. Open questions

*Only questions that block a decision. Kevin owns each; the recommended answer is what the plan assumes until he
says otherwise.*

| # | Question | Options | Recommendation | Blocks | Owner · by |
|---|---|---|---|---|---|
| Q1 | Personal-device exports of games using `private`-audience packs (#1482 D1) | allow per pack / block all | Allow "For my devices" per pack after a licence read; shareable stays strict. **Applied provisionally to Blobs' Pixabay music (D23)**; if Kevin says block, Blobs ships without music | HX-18, HX-20, HX-53 | Kevin · before HX-18 merges |
| Q2 | Re-read LimeZu and SmallScaleInt licences (#1482 D2) | public / stay private | Review one pack at a time | which games export for sharing | Kevin · before HX-22 ships |
| Q3 | Firmware to tell families to install on the Flip | spruceOS / Onion vendor build / stock | spruceOS (stable Flip build, CA bundle, OTA) | HX-12 defaults, install guide | Kevin · HX-14 |
| Q4 | Kids: device profiles under the parent's account, or their own accounts? | profiles / accounts | Profiles on the device; map to an account only if the child has one | HX-27 schema | Kevin · before HX-27 |
| Q5 | Who approves flagged scores? | game owner / device owner | Game owner for household boards; device owner always sees their own | HX-34 (later), HX-30 flags | Kevin · before HX-34 |
| Q6 | Personal exports include the claim token by default? | yes / ask | Yes, with a "sharing this file? make a shareable export" note | HX-20 | Kevin · before HX-20 |
| Q7 | Confirm button on Nintendo-labelled devices | follow device (A/east) / south everywhere | Follow the device, with a player override | HX-03, HX-05 | Kevin · before HX-03 |
| Q8 | Pause when the last pad disconnects? | yes / no | Yes | HX-06 | Kevin · before HX-06 |
| Q9 | Auto-install updates at Player launch, or only on "Update all"? | auto / button | Auto when on Wi-Fi and the battery is above 30%, with a setting to turn it off | HX-25 | Kevin · before HX-25 |
| Q10 | Device bring-up on Kevin's Flip (15 min checklist, now including the Blobs spike bundle) | — | Schedule once HX-12 lands | HX-14, HX-58, HX-40 | Kevin · wave 6 (after HX-25, HX-29) |
| Q11 | Approve the Flip stills of Blobs (review card) | approve / needs changes | — (Kevin's eye) | HX-40 device run | Kevin · wave 6 |
| Q12 | CPU levels 4–5 on the Flip | hide until optimised / offer slow | Hide until a later search-optimisation ticket (D20) | nothing in the MVP | Kevin · any time |

## 7. Research

*Prior art, sources actually read, and alternatives rejected. Each research note has its own full source table.*

| Topic | Note | Key sources (read) |
|---|---|---|
| Mini Flip hardware, firmwares, runtimes, file transfer, Wi-Fi, similar devices | [devices-firmware-runtime.md](research/devices-firmware-runtime.md) | [OnionUI/Onion](https://github.com/OnionUI/Onion) `device_model.h`, `runtime.sh`; [spruceUI/spruceOS](https://github.com/spruceUI/spruceOS) and [wiki](https://github.com/spruceUI/spruceOS/wiki); [shauninman/MinUI](https://github.com/shauninman/MinUI) `platform.c/h`; [goweiwen/Allium](https://github.com/goweiwen/Allium); [anzz1/miyoomini-resources](https://github.com/anzz1/miyoomini-resources) (SSD202D datasheet); [steward-fu/sdl2](https://github.com/steward-fu/sdl2); [union-miyoomini-toolchain](https://github.com/shauninman/union-miyoomini-toolchain); [quickjs-ng](https://github.com/quickjs-ng/quickjs); [nesbox/TIC-80](https://github.com/nesbox/TIC-80); [aduros/wasm4](https://github.com/aduros/wasm4); [libretro-super](https://github.com/libretro/libretro-super) |
| Steam Deck shell | [steam-deck-shell.md](research/steam-deck-shell.md) | [flathub com.google.Chrome manifest](https://github.com/flathub/com.google.Chrome/blob/master/com.google.Chrome.yaml); [flathub Edge #214](https://github.com/flathub/com.microsoft.Edge/issues/214); [NonSteamLaunchers](https://github.com/moraroy/NonSteamLaunchers-On-Steam-Deck); [Chromium gamepad_standard_mappings_linux.cc](https://github.com/chromium/chromium/blob/main/device/gamepad/gamepad_standard_mappings_linux.cc); [steam-for-linux #10175](https://github.com/ValveSoftware/steam-for-linux/issues/10175); [SteamOS #1895](https://github.com/ValveSoftware/SteamOS/issues/1895); [decky-loader](https://github.com/SteamDeckHomebrew/decky-loader) |
| Controllers and on-screen controls | [controller-onscreen-controls.md](research/controller-onscreen-controls.md) | Onion `keymap_hw.h`, MinUI `platform.h`, W3C Gamepad spec and Chromium/SDL sources (via GitHub) |
| Scores and saves sync | [saves-scores-sync.md](research/saves-scores-sync.md) | RFC 8628 (device grant), RFC 8785 (JCS), Steam Cloud and RetroAchievements conflict UX (search extracts; marked) |
| Local emulation harness | [local-emulation-harness.md](research/local-emulation-harness.md) | Commands run in this container (QuickJS-ng, qemu-arm-static, Miyoo toolchain, RetroArch 1.18 headless, docker armv7 at 128 MB) |
| Blobs on the Mini runtime (spike) | [blobs-flip-spike.md](research/blobs-flip-spike.md) | Commands run here: QuickJS-ng `6ec2310` vs Node 22 on Blobs' unchanged rules and CPU (`open-games` `c1dbef8`); SSD202D facts from the devices note |
| OGM code | [ogm-code-read.md](research/ogm-code-read.md) | `its-everdred/open-game-maker` @ `c0961495`, `open-games` `main` |
| Earlier OGM research | [#1482 report](../../research/2026-12-01-game-export/report.md), [draft tickets E1–E8](../../research/2026-12-01-game-export/draft-tickets.md) | Reused: rights gate (E2 → HX-18), offline host (E1 → HX-47), verification sizes (E6 → PGS-09). Replaced: TIC-80 spike (E7) by D1 |

**Evidence limits.** The session's proxy blocked most non-GitHub sites, so retail specs (price, battery, launch date),
some Steam/Valve docs and RFC text came from search extracts; each note tags those claims. Hardware behaviour —
free RAM, frame rate, Wi-Fi reliability, Deck Game Mode details — is *provisional* until HX-14 and the Deck checklist.

**Alternatives rejected**

| Alternative | Why not |
|---|---|
| Fantasy-console carts (TIC-80, PICO-8/fake-08, WASM-4, MicroW8) | Force a rewrite into tiny palettes and resolutions; TIC-80's bundled core is ES5.1 Duktape |
| PortMaster / LÖVE ports | PortMaster is not available on any Miyoo Mini model |
| A browser on the Mini | None exists; 128 MB and no GPU |
| libretro core first | No network inside a core; the update UX would live in RetroArch menus |
| Tauri or PWA on the Deck | WebKitGTK gamepad bugs; a PWA adds nothing over kiosk Chrome |
| Electron per game for the Deck | ≈100 MB per game and our own signing/updates; kept only as a reserve |
| Gating perf on wall time in CI | Chromium throttling and qemu timing do not model a Cortex-A7 (±20% noise, 10× V8/QuickJS gap) |
