# Portable game standard (v1, draft)

**Prepared 2026-12-11. Docs only.** This is the companion to the handheld export architecture in this folder. Kevin
asked for "a standard that will be easy to work with all these and future games". It says what a game declares and
which SDK APIs it uses so that one game exports to the browser, the Miyoo Mini Flip (MVP), Linux and Android handhelds
and the Steam Deck. It covers the device profiles, the manifest block, the SDK surface, the build and export contract,
the test contract, and a gap table for the five games in `its-everdred/open-games`.

- Per-game notes: [standard-gaps/](standard-gaps/)
- Architecture research this builds on: [research/](research/), in particular `controller-onscreen-controls.md`
  (tickets T1–T9), `saves-scores-sync.md` (H1–H12) and `ogm-code-read.md`
- Tickets: [standard-build-order.md](standard-build-order.md) and [standard-build-order.json](standard-build-order.json)
- Prior research reused: [docs/research/2026-12-01-game-export/report.md](../../research/2026-12-01-game-export/report.md)
  (#1482) and its [draft tickets E1–E8](../../research/2026-12-01-game-export/draft-tickets.md)

**Path convention.** `packages/…`, `services/…` and `skills/…` paths are in open-game-maker at `c0961495`.
`games/…` paths are in open-games at `6ef1ed5`. Line numbers are at those commits.

## 0. Summary

1. **Profiles, not devices.** A game targets five capability profiles: `web`, `mini` (Miyoo Mini family, MVP),
   `handheld-linux`, `handheld-android` and `deck`. Each profile is a row of facts: screen, memory, render APIs,
   whether there is a DOM, input set, storage and network. Games state the capabilities they need, and OGM computes
   which profiles they reach. They never name a device.
2. **Mini is a different machine.** The Mini has 128 MB of RAM, two Cortex-A7 cores, no 3D GPU and no browser (§1).
   None of today's four web games can run there as built; their blockers are WebGL, the DOM and memory. The standard
   handles this with a small, testable **mini API subset**: Canvas2D-only drawing, no DOM, and the SDK's input,
   audio, save and score calls. A game reaches the Mini through a second presentation entry over a renderer-free
   simulation. Any Mini runtime the architecture picks must implement this subset, and a browser shim lets agents
   test against it today.
3. **The manifest gains one `portable` block.** It holds targets, render API and logical resolution, required
   capabilities, a positional pad map, and per-profile budgets. Score boards use the architecture's top-level `scoreboards` field. Everything else reuses fields that
   already exist: `inputs.actions`, `inputs.controls`, `presentation`, `saves`, `saveSchema` and `net`.
4. **Five SDK additions:**
   - `scores`: local high-score tables whose records sync back into OGM.
   - a local-only save mode plus a save envelope, which wires up the existing but unused `SaveClient` and `Outbox`.
   - a `lifecycle.suspend` flush.
   - `host.textEntry`: a pad-driven letter grid, or the Steam on-screen keyboard.
   - a canvas backend for `@gm/sdk/menu`.

   The host adds the on-screen controls show/hide setting, D-pad-to-stick synthesis, reserved Start and Select, and
   positional face-button names.
5. **`gm check portable`, `gm export --profile` and `gm verify profile`.** The first is a static check, the second
   builds the per-profile bundle with `portable.json`, and the third is a Playwright profile harness. The harness runs
   pad-only, offline, without WebGL where the profile has none, with a memory cap and a CPU throttle. Agents run it on
   every build that claims a target.
6. **Gap verdict (§9):**
   - House of Loki reaches the Mini almost for free, because its portable form is the GBA ROM itself.
   - RestoreBound is the best first port of a web game to the Mini: it is natively 320×240 at 4:3 with synthesized
     audio, and Kaboom's WebGL renderer is the blocker.
   - Blobs, Goblin Cellar and Dusk Helm are S–M for Deck and Android handhelds, and XL for the Mini.

## 1. Device profiles

Facts come from the device research for this doc (sources in §12) and the #1482 report. Items marked **[UNV]** must
be measured on hardware before a budget becomes a gate. The "assumed runtime" column is a planning assumption: the
architecture doc owns the runtime choice, and the standard depends only on the capability columns.

| Profile | Devices | Phase | Screen (physical → logical) | CPU / RAM | Render APIs | DOM | Input set | Storage | Network | Assumed runtime |
|---|---|---|---|---|---|---|---|---|---|---|
| `web` | Phone and desktop browsers (iPhone Safari is the reference, `skills/gm-performance/SKILL.md:3`) | Today | Any; phone portrait to desktop | Phone class | WebGL2, Canvas2D, WASM | Yes | `touch` + `keyboard` + `pad-full` | Origin storage | Online; hosted saves | OGM host + games origin |
| `mini` | Miyoo Mini Flip, Mini v4 (2.8" 750×560), Mini Plus (3.5" 640×480); SigmaStar SSD202D | **MVP** | 750×560 or 640×480 → logical **320×240** at 2× (letterboxed 55/40 px on 750×560) | 2× Cortex-A7 1.2 GHz, **128 MB total** | **Canvas2D subset in software**; no WebGL, no WASM assumed | **No** | `pad-min` | SD card | Flip has 2.4 GHz Wi-Fi [UNV]; assume offline, sync opportunistic | OGM mini runtime (to be built; for example QuickJS + software canvas over steward-fu SDL2) |
| `handheld-linux` | Anbernic RG35XX/RG40XX (H700, Mali-G31), Trimui Smart Pro/Brick (A133P, GE8300), Miyoo Flip (RK3566, Mali-G52); Knulli, ROCKNIX, muOS | Later | 640×480 (most), 1024×768, 1280×720 | 4× A53/A55, 1 GB | WebGL2 over GLES3, Canvas2D (Skia) | **No** (assumed) [UNV] | `pad-min` (+ sticks on some) | SD card | Wi-Fi | jsgamelauncher-style Node + SDL runtime |
| `handheld-android` | Retroid Pocket 4/5, AYN, Anbernic Android | Later | 4:3 and 16:9, up to 1080p | 3–16 GB | WebGL2, Canvas2D, WASM | Yes | `pad-full` + `touch` | App storage | Wi-Fi | Chrome / WebView (PWA or APK wrapper) |
| `deck` | Steam Deck LCD and OLED | Later (after the Mini) | **1280×800** (16:10) | Zen 2 4C/8T, 16 GB | WebGL2, Canvas2D, WASM | Yes | `pad-full` + `touch` | Disk | Usually online | Chromium wrapper (Electron) or a Gaming Mode browser |

### 1.1 Input sets

All buttons use W3C standard-gamepad positions ([spec](https://w3c.github.io/gamepad/#remapping)):

- `south` is index 0, `east` 1, `west` 2 and `north` 3.
- `l1`/`r1` are 4/5 and `l2`/`r2` are 6/7.
- `select` is 8, `start` 9 and `dpad` is 12–15.

| Set | Buttons | Sticks | Notes |
|---|---|---|---|
| `pad-min` | dpad, south, east, west, north, l1, r1, select, start (+ l2, r2 where present [UNV on the Flip]) | none | Start is reserved for the host pause; a Menu or Home button is reserved for the host |
| `pad-full` | `pad-min` + l2, r2, l3, r3 | left, right | Deck back paddles reach games only through Steam Input remaps |

### 1.2 Capability vocabulary

`webgl2`, `canvas2d`, `canvas2d-subset`, `dom`, `wasm`, `webaudio`, `touch`, `stick`, `keyboard`, `network`, `rooms`,
`text-keyboard` (a physical or OS keyboard). A profile lists what it has. A game lists what it `requires`. A game
reaches a profile only when `requires ⊆ profile.capabilities` and its budgets fit.

| Capability | web | mini | handheld-linux | handheld-android | deck |
|---|---|---|---|---|---|
| webgl2 | ✓ | — | ✓ (GLES3) [UNV per GPU] | ✓ | ✓ |
| canvas2d (full) | ✓ | — | ✓ | ✓ | ✓ |
| canvas2d-subset | ✓ | ✓ | ✓ | ✓ | ✓ |
| dom | ✓ | — | — | ✓ | ✓ |
| wasm | ✓ | — | ✓ | ✓ | ✓ |
| webaudio (full graph) | ✓ | — (SDK audio facade only) | ✓ | ✓ | ✓ |
| touch | phone | — | — | ✓ | ✓ |
| stick | pad | — | some | ✓ | ✓ |
| network / rooms | ✓ | optional / — | optional / — | ✓ | ✓ |

### 1.3 Budgets per profile

**Decision:** these are starting budgets. Each is set to roughly a third or less of device RAM, because the OS,
runtime and decoded audio share it. They become gates once PGS-09's memory probe and one on-device run confirm them.
Until then, the harness warns at the budget and fails at 1.25×.

| Profile | Bundle on disk | Boot download | Peak resident (heap + decoded images + decoded audio) | GPU textures | Max texture | Decoded audio | Asset tier |
|---|---|---|---|---|---|---|---|
| web | (hosted, lazy) | 2 MiB (`packages/gm-cli/src/commands/build/assets/budget.ts:5-12`) | — (iPhone WebKit; `gm perf`) | 100 MB | 1024 px (boot) | — | `mobile` / `desktop` |
| mini | **24 MB** | 2 MB | **48 MB** [UNV] | n/a (software) | 512 px | **4 MB SFX; music streamed** | new `mini` |
| handheld-linux | 150 MB | 8 MB | 256 MB | 64 MB | 1024 px | 16 MB | `low` |
| handheld-android | 300 MB | 16 MB | 512 MB | 128 MB | 2048 px | 32 MB | `mobile` |
| deck | 1 GB | 32 MB | 2 GB | 512 MB | 2048 px | 64 MB | `desktop` |

Frame target: 60 fps simulation everywhere; the SDK's fixed step is already 1/60 s
(`packages/sdk/src/core/clock.ts:3-4`). Rendering targets 60 fps, with these floors: 30 fps on `web` and handhelds
(`skills/gm-performance/SKILL.md:14-18`), 30 fps on `mini`, and 60 fps on `deck` at 1280×800.

### 1.4 Text and glyph minimums

- `deck`: the smallest glyph is at least 9 px tall at 1280×800, and 12 px is recommended. This follows Valve's Deck
  Verified criteria ([compat doc](https://partner.steamgames.com/doc/steamdeck/compat), read from search snippets
  [UNV]). Prompts show the glyphs of the active input.
- `mini`, `handheld-linux` and `handheld-android` at 640×480: the smallest glyph is 8 logical px at 320×240, which
  is 16 device px.
- Every profile shows controller icons, never letters (preference `controller-icons`, `skills/gm-input/SKILL.md`
  "Icons, prompts and access").

## 2. Principles

1. **Declare intent; OGM decides placement.** Games name actions, layouts, needs and budgets. The host maps devices,
   draws controls and picks the profile variant. This extends the existing rule that the OGM host is the only
   controller layer (`skills/gm-input/SKILL.md:49-53`, preference `controller-layer`).
2. **Keep the simulation renderer-free.** Rules, AI, scoring and saves live in modules that import no DOM, three.js,
   Phaser or Kaboom. Blobs already does this (`games/blobs/src/features/rules/`, `features/cpu`). It lets a profile
   swap only the presentation, and every Mini port depends on it.
3. **One game, several entries.** The default entry serves `web`, `handheld-android` and `deck`. A game that targets
   `mini` adds `entries.mini`, which uses only the mini subset. Most later games get it free from the `portable-2d`
   template (PGS-14).
4. **Network is optional.** Every profile except `web` boots and plays every non-online mode with no network and no
   OGM server.
5. **Fail closed, and say why.** Export refuses a game that misses a declared target. It names the check, the file
   and the profile. It never silently strips an asset, mode or button.
6. **Measure before claiming.** A game claims a target only after `gm verify profile` passes. This extends the
   existing "never claim universal device support" rule (`skills/gm-input/SKILL.md:46`).

## 3. What a game declares (`gm.manifest.json`)

The schema is `gameManifestSchema` (`packages/contracts/src/game.ts:143-346`). It is a zod `looseObject`, so unknown
keys pass today. PGS-01 adds a typed `portable` block and promotes two fields that the checks already read but the
schema lacks: `assetBudgets` and `maxPlayers`.

### 3.1 Existing fields the standard reuses

| Field | Where | Standard's use |
|---|---|---|
| `inputs.actions` (`button`/`axis`/`stick`) | `game.ts:187-199` | The only input vocabulary. `axis` is not allowed in games that target handhelds, because it gets no pad or touch default (`skills/gm-input/SKILL.md:44`) |
| `inputs.controls` (named sets, ≤5 buttons) | `packages/contracts/src/input.ts:104-130` | Touch layout and the per-set pad derivation (`packages/host/src/frame.ts:300-341`) |
| `controlBindings` | `game.ts:229` | Keyboard remap only |
| `presentation` {orientation, minLogical, fit} | `game.ts:200-204` | `portable.render.logical` overrides `minLogical` per profile |
| `saves`, `saveSchema`, `migratesFrom`, `manualSaveSlots` | `game.ts:331-337` | Save envelope version; required for handheld targets |
| `net` | `packages/contracts/src/net.ts:34-40` | Present ⇒ the game has online modes, which must be capability-gated (§4.6) |
| `capabilities` | `game.ts:207` | Unchanged (host features such as `haptics` and `multiplayer`) |
| `images.*.variants` (per-ratio art) | Blobs `games/blobs/gm.manifest.json` | Adds a `handheld-4x3` variant key |

### 3.2 New `portable` block

```jsonc
"portable": {
  "standard": 1,
  "targets": ["web", "deck", "handheld-android", "mini"],   // claims; each must pass gm verify profile
  "requires": ["webgl2", "dom"],                             // default entry needs
  "entries": {                                               // optional per-profile presentation entries
    "mini": { "entry": "src/main.mini.ts", "requires": ["canvas2d-subset"] }
  },
  "render": {
    "default": { "api": "webgl2", "fit": "responsive" },
    "mini":    { "api": "canvas2d-subset", "logical": { "w": 320, "h": 240 }, "fit": "integer" }
  },
  "sim": ["src/features/rules/**", "src/features/cpu/**"],   // renderer-free modules; gm check portable lints imports
  "pad": {                                                   // positional; required when a set has >6 buttons or any collision
    "confirm": "south", "back": "east", "hardDrop": "north", "hold": "l1", "map": "select"
  },
  "budgets": { "mini": { "bundle": 25165824, "peak": 50331648 } },   // optional tightening of section 1.3
  "text": ["initials"],                                      // text entry kinds used; served by host.textEntry
  "offlineModes": ["solo", "cpu"]                            // mode ids that must work with no network
},
"scoreboards": [                                             // top-level, as proposed in research/saves-scores-sync.md (H1)
  { "key": "endless-blobs", "title": "Endless (Blobs)", "order": "desc", "unit": "points" }
]
```

Score boards use the top-level `scoreboards` field from the architecture research
([research/saves-scores-sync.md](research/saves-scores-sync.md), "Manifest: scoreboards"), so the standard does not
add a second declaration.

**Rules that `gm check portable --profile <p>` enforces (PGS-02):**

- Each `targets` entry is a known profile, and `requires` (or `entries[p].requires`) ⊆ that profile's capabilities.
- Every action in every control set can be reached from that profile's input set:
  - A `stick` action accepts the D-pad as an 8-way stick on profiles without sticks; the host synthesises this
    (architecture ticket T3).
  - Two actions bound to one button in the same set is an error. Dusk Helm's `map` and `inventory` both land on RB
    (`packages/host/src/gamepad.ts:41-46`); Goblin Cellar's `potion` and `block` would share RB.
  - Binding `start` is an error: it is reserved for the host pause, which matches Kevin's 2026-12-01 rule in
    `skills/gm-input/SKILL.md` "Menus".
- `portable.sim` modules import nothing from `three`, `phaser`, `kaboom`, `document` or `window`. Entries for
  profiles without a DOM pass the same lint, plus a ban on CSS imports and on `document.*` beyond the provided
  canvas.
- No `<input>`, `prompt()` or raw key listeners in gameplay or menus. Text goes through `host.textEntry`.
- Scores: each `scores.submit` board key is declared in `scoreboards`. Saves: `saveSchema` is set and the declared `migrate` covers
  `migratesFrom`.
- Budgets: the per-tier totals from `gm build assets` fit the profile's row in §1.3.

## 4. SDK and host APIs

### 4.1 Input (host-owned)

Kept as is: `ActionFrame` per `playerIndex` through `runtime.onStep` (`packages/sdk/src/core/runtime.ts:28-30`), menu
focus through `createMenu` (`skills/gm-input/SKILL.md` "Menus"), and per-pad player claim
(`packages/host/src/gamepad.ts:177-185`).

**Changes.** Items 1–4 and 6 are specified in more detail, with tickets T1–T7, in the architecture research
[research/controller-onscreen-controls.md](research/controller-onscreen-controls.md), which reached the same
conclusions independently. The standard adopts that design. It adds only item 5, `portable.pad`, `controlsInset` and
the checks.

1. **Positional button names.**
   - The host's names `a/b/x/y` (`gamepad.ts:25-36`, `a` = index 0) and the SDK rig's `south/west/east`
     (`packages/sdk/src/camera/mapping.ts:18-24`) disagree today. Goblin Cellar and Dusk Helm both pass rig-style maps
     that do not match the host.
   - **Decision:** the contract uses positional names (`south`, `east`, `west`, `north`, `l1` …), and `a/b/x/y`
     become deprecated aliases of the Xbox positions.
   - **Reason:** the Miyoo family prints A on the east button (Nintendo layout), so a name like `a` misleads exactly
     on the MVP device.
2. **Face labels.** The per-device input profile (architecture T2) reports `faceLabels` and `confirm`, and the host binds the `confirm` role to the button printed "A"
   on that device: east on Nintendo-labelled pads, south on Xbox-labelled ones. Back goes to the other.
   `host.controls.glyph(action)` draws the device's own label. Games never hard-code which face button confirms.
3. **D-pad as stick.** On profiles without a stick, the host emits the D-pad as the first `stick` action's vector,
   normalised for diagonals. On other profiles it stays a binding option (`gamepad.ts:220-224`).
4. **Reserved buttons.** `start` opens the host pause on every profile. Menu or Home opens the host system menu.
   `select` is free for the game, but must be declared in `portable.pad`.
5. **Default mapping beyond 6 buttons.** The host currently clamps every button after the 6th onto RB
   (`gamepad.ts:41-46`). It will instead fill l2, r2 and select, and `gm check portable` errors before export if an
   action would still go unmapped.
6. **On-screen controls show/hide setting** (Kevin's ask):
   - Add `onScreenControls: 'auto' | 'show' | 'hide'` to `PlayerSettings` (`packages/contracts/src/game.ts:485-501`),
     shown in the host settings.
   - `auto` is today's behaviour: shown on a coarse pointer and hidden for 2 s after pad or keyboard input
     (`packages/host/src/overlay.ts:135-141`, `:724-732`).
   - The default is `auto` on profiles with touch and `hide` without.
   - `Viewport` gains `controlsInset: Insets`, which is the space the visible overlay covers. Games lay out around
     it instead of reserving fixed bands. Dusk Helm's fixed 230 px band (`games/dusk-helm/src/ui/layout.ts:3`) wastes
     half of a 640×480 screen.

### 4.2 Persistence

Kept as is: `GameInstance.serialize()` / `restore()` (`packages/sdk/src/game.ts:369-395`), the 30 s and
`visibilitychange` autosave in `SaveMachine` (`packages/sdk/src/saves/machine.ts:60-70`) and
`SaveData{saveSchemaVersion, data}` (`game.ts:349`).

**Changes:**

1. **Local-only mode.** `SaveClient` and the IndexedDB `Outbox` exist (`packages/sdk/src/saves/client.ts:42-120`,
   `outbox.ts:31-67`), but nothing constructs them outside `packages/sdk/src/saves`. The web app writes directly
   (`apps/web/src/features/editor/api.ts:293-327`).
   - **Decision:** the export host constructs `SaveClient` in a `local` mode. Slots go to a profile-provided store:
     IndexedDB in browsers, files on device runtimes. The outbox drains to OGM when sync runs.
   - This is #1482's E3, widened to device runtimes.
2. **Save envelope.** Device files and synced saves use the save record in
   [research/saves-scores-sync.md](research/saves-scores-sync.md) §2.3. Its fields are `v`, `type: "save"`,
   `id = <device>:<seq>`, `game`, `release`, `build`, `slot`, `baseRevision`, `saveSchemaVersion`, `data`, `at` and
   `sig`. Conflict policy is that doc's §4.2: a save descends from a server revision, and both are kept otherwise.
   The standard requires only that games keep `serialize()` pure and versioned, so that the envelope can be written
   by any runtime.
3. **Size cap.** The default `maxBytes` is 64 KiB on `mini` and 1 MiB elsewhere, and the harness checks it. Blobs'
   profile is about 3 KB and House of Loki's SRAM is 32 KB, so both fit.
4. **No game-owned storage.** Games do not call `localStorage` or `IndexedDB` directly. RestoreBound does today
   (`games/restorebound/public/game.js:44-51`, key `restorebound.save.v1`). The SDK's own `gm.tier` key is exempt.

### 4.3 Scores with sync-back (new `@gm/sdk/scores`)

```ts
const scores = createScores(host);           // reads manifest.scoreboards
await scores.submit('endless-blobs', { value: 128400, player: 'KEV', run: { mode: 'blobs', durationMs: 312000 } });
// → { rank: 2, personalBest: boolean }
const top = await scores.top('endless-blobs', 10);   // local board, newest sync merged in
```

- **Record format.** It is the score record in [research/saves-scores-sync.md](research/saves-scores-sync.md) §2.2:
  append-only `scores.jsonl`, `id = <device>:<seq>`, Ed25519-signed by the runtime, merged as a grow-only set.
- `createScores` is the game-facing wrapper over that doc's `HostApi.scores` and `score.*` bridge messages (its ticket
  H1). The standard adds only the SDK ergonomics, the migration rule and the checks.
- In browsers, records stay in IndexedDB with the same shape and are unsigned until the device or host signs them.
- **Scope decision:** these are personal or household tables, not public leaderboards. OGM's rule bans online
  leaderboards inside games (`skills/gm-new-game/references/resources.md:32`).
- Today's game-local tables migrate to this API:
  - Blobs profile tables, keyed `<mode>/<runStyle>`, top 5 (`games/blobs/src/features/profile.ts:16-45`).
  - Goblin Cellar's top 10 `{initials, score}` (`games/goblin-cellar/src/features/score.mjs:31-34`).

### 4.4 Lifecycle

- Kept as is: `lifecycle.pause` / `resume` / `dispose` (`packages/contracts/src/bridge.ts:114-115`) and
  `GameInstance.pause/resume/canSaveNow`.
- **New `lifecycle.suspend`.** It fires on lid close (Flip), sleep, app switch and the Deck's suspend. The SDK
  serialises and writes immediately, then acknowledges, and the game must finish within 250 ms. On resume the SDK
  re-unlocks audio and clamps the first `dt`.
- **New host `quit`.** It comes from the pause menu on device profiles and is the only exit. Games draw no "Quit"
  button.

### 4.5 Text entry (new `host.textEntry`)

`host.textEntry?.open({ kind: 'initials' | 'name' | 'code', maxLength, charset, initial })` resolves to a string or
`null`. The host draws a pad-driven letter grid, or uses the Steam on-screen keyboard API on `deck` (Valve requires
an OSK path, [compat doc](https://partner.steamgames.com/doc/steamdeck/compat)). This replaces:

- Goblin Cellar's initials `<input>` (`games/goblin-cellar/src/ui.ts:81-94`)
- RestoreBound's typed names (`games/restorebound/public/game.js:425-450`)
- Blobs' room-code field (`games/blobs/src/ui/lobby.ts:214`)

### 4.6 Network-optional

- On device profiles, `hello.capabilities` omits `multiplayer` and `rooms` unless the profile and the connection
  provide them. Games hide online modes when the capability is absent. They never show a mode that then fails.
- `portable.offlineModes` lists what the harness plays with the network off.
- The existing rule still applies: builds make no runtime calls to outside services
  (`skills/gm-new-game/references/resources.md:29`).

### 4.7 Rendering, UI and audio

- **Mini API subset.** This is the contract for any Mini runtime, and the browser shim enforces it (PGS-10):
  - One `<canvas>` with a 2D context. Allowed calls: `drawImage` (integer positions, optional source rect),
    `fillRect`, `clearRect`, `fillText` with SDK bitmap fonts only, `save`/`restore`, `globalAlpha`, integer
    `translate`/`scale`, and `imageSmoothingEnabled = false`.
  - No `filter`, `shadowBlur`, gradients, paths beyond rects, `getImageData` in the loop, composite modes other than
    `source-over`, CSS, DOM nodes, WebGL or WASM.
  - Also allowed: `requestAnimationFrame`, `performance.now`, and the SDK asset loader for bundle-relative files.
- **Menus.** `@gm/sdk/menu` gains a canvas backend (PGS-11) with the same `createMenu({ root, onBack })` API, so
  menus built for the DOM today work on profiles without a DOM.
- **GL quality tiers must cut real cost.** Today the tier changes only DPR and antialiasing
  (`packages/sdk/src/assets/tier.ts:5-9`, `:61-70`). Goblin Cellar keeps shadows, the post pass and per-torch point
  lights on every tier (`games/goblin-cellar/src/scene.ts:62,180,333`; `src/view-blur.ts:61-98`).
  - The `low` tier must disable shadows, post passes and dynamic point lights.
  - The `hd2d` governor (`packages/sdk/src/hd2d/quality.ts:34-45`) is the pattern to copy.
- **Audio:**
  - Music is streamed or decoded in short chunks on `mini` and `handheld-linux`; it is never fully decoded with
    `decodeAudioData`. Dusk Helm caches whole decoded tracks with no eviction (`games/dusk-helm/src/audio/soundtrack.ts:18-33`),
    about 40 MB of PCM per 2-minute stereo track.
  - SFX are short and stay decoded within the §1.3 cap.
  - **Format decision:** keep MP3, the pipeline's only format (`packages/gm-cli/src/commands/build/assets/audio.ts:30`).
    The `mini` tier encodes it mono at 22.05 kHz and about 64 kbps. **Reason:** one decoder (minimp3 is small) and
    no pipeline fork.
  - Synthesized audio (zzfx, or RestoreBound's oscillators) is encouraged for the Mini.

## 5. Assets

- **Tiers.** Add a `mini` tier to `tierSchema` (`packages/contracts/src/assets.ts:6`):
  - Images: 1× pixel art only, capped at 512 px, lossless.
  - No models or KTX2; mini-tier MP3 as in §4.7.
  - The model recipes for `low` stay as they are (0.25 ratio, 512 px textures, `packages/gm-cli/src/commands/build/assets/model.ts:10-14`).
- **Per-profile budgets.** Today `gm build assets` has one limit set for every tier, applied to boot assets only
  (`budget.ts:5-12`, `assets.ts:72-75`). PGS-08 adds the §1.3 rows and checks bundle totals per tier from the cache
  plan (`packages/contracts/src/assets.ts:68-87`).
- **Measured sizes.** None of the five games records byte sizes in `assets.lock.json`, so no download size can be
  audited without the blob store. Export reports the measured per-tier totals in `budget-report.json` instead of
  trusting the lock.
- **Art variants.** Per-ratio title and loading art gains a `handheld-4x3` key. Dusk Helm and Goblin Cellar have no
  4:3 art (`games/dusk-helm/gm.manifest.json:89-107`).
- **Rights.** Export runs #1482's E2 gate. Only `audience: public` assets with `redistribution: in-build|free` ship.
  Kevin's D1 and D2 decisions are still open (report §4). This gates which games can be exported for sharing; it does
  not change the standard.

## 6. Build and export contract

`gm export --profile <p> [--out export/]` (PGS-12). Packaging into an Onion `App/` folder, a PortMaster or
jsgamelauncher folder, an APK or an Electron app belongs to the architecture doc. The standard fixes only the bundle
those packagers consume:

```
export/<gameId>-<buildId>-<profile>/
  portable.json        resolved manifest: id, title, buildId, profile, standard, entry, render, resolved pad map,
                       score tables, save schema, offlineModes, capabilities used
  game/                built dist for that profile's entry; only that tier's assets; relative URLs only
  credits.json         from the lock (renderCredits)
  rights.json          E2 gate verdict per asset
  budget-report.json   measured bundle, boot and peak (from gm verify profile) against the section 1.3 row
  media/icon.png       square 256 px; media/screenshot-640x480.png under 100 KB (PortMaster's limit)
```

**Rules:**

- **No root-absolute URLs.** Today assets are emitted as `/a/<sha>` (`packages/gm-cli/src/commands/build/assets/manifest.ts:17`).
  Export rewrites them to relative paths under `game/`.
- **`boot()` must run without the hosted parent.** Today it throws without a `hostOrigin` or referrer and waits for
  `hello` (`packages/sdk/src/core/boot.ts:42-44`, `:167`). Export ships the offline host (#1482's E1). Dusk Helm's
  `src/standalone.ts` and the SDK's mGBA shim (`packages/sdk/src/shim-mgba/standalone.ts:4-40`) are precedents.
- **No host-specific service worker.** Goblin Cellar registers `/game-cache.js` with scope `/g/`
  (`games/goblin-cellar/src/main.ts:332`); exports must not.
- **ROM passthrough.** A game whose portable form is a native cart sets `portable.kind: "rom"` and
  `portable.rom: { system: "gba", file, sram: "srm" }`. Export then ships the cart and its save as-is for the
  device's emulator. House of Loki already builds `HouseOfLoki.gba` (`games/house-of-loki/scripts/build-rom.sh`) and
  saves 32 KB SRAM through the SDK (`games/house-of-loki/src/game.ts:25,47-50`).

## 7. Test contract: the profile harness

`gm verify profile <p> [--game <slug>]` (PGS-09) runs on desktop Chromium, using the preinstalled Playwright. It is
the agent-run gate, and an on-device smoke run by Kevin confirms it once per profile.

| Setting | mini | handheld-linux | handheld-android | deck |
|---|---|---|---|---|
| Viewport (DPR 1) | 640×480 and 750×560 | 640×480, 1280×720 | 640×480, 1920×1080 | 1280×800 |
| Touch / mouse | off / never used | off / never used | on / never used | on / never used |
| Input | injected standard gamepad, `pad-min` buttons only, Nintendo labels | `pad-min` | `pad-full` | `pad-full` |
| GPU | `--disable-webgl --disable-3d-apis`, plus the mini-subset shim realm | WebGL2 on | on | on |
| CPU throttle (CDP `Emulation.setCPUThrottlingRate`) | 8× [calibrate on device] | 4× [calibrate] | 2× | 1× |
| Network | offline after load (`context.setOffline(true)`) | offline | offline | offline and online |
| Memory probe | CDP `Performance.getMetrics` heap plus a decoded-image and decoded-audio estimate against peak | same | same | same |

**Journey every target must pass:**

1. Boot to the title with no host server.
2. Press the device's confirm button to start, then reach gameplay through `pad-min` (or `pad-full`) only.
3. Play each `offlineModes` entry with the seeded bot or the input script to a round end.
4. Press Start to pause, then resume. Simulate `lifecycle.suspend` and check that the save flushes within 250 ms.
5. Reload, restore, and compare the serialized state.
6. Submit a score and check that it is still in `scores.top` after a reload.
7. Open `host.textEntry` (when `portable.text` is set) and complete it with the pad.
8. Check text sizes: the smallest rendered glyph meets §1.4.
9. Toggle the on-screen controls setting `show`/`hide` on touch profiles, and assert that no game UI sits under
   `controlsInset`.
10. Measure peak memory and the bundle against the budget.
11. Take a screenshot at each viewport for `gm look`.

**Reuse:**

- gm-qa journeys (`games/<slug>/qa/journeys/*.json`, `skills/gm-input/SKILL.md` "Verify"): the harness adds
  `profile-<p>.json`.
- `packages/gm-verify/src/browser.ts:27-31` viewports: add the profile viewports.
- `frametime.ts:81-119` CPU throttle.
- sdk-conformance C1–C12: add C13 "boots without `multiplayer`" and C14 "suspend flush".

**Emulation lane (later).** When the architecture doc's local emulation harness exists (for example the Mini runtime
built for x86, or QEMU armhf), `gm verify profile mini --runtime <path>` runs the same journey inside it. The browser
shim lane stays the fast default.

## 8. MVP (Miyoo) versus later

> **Update 2026-12-11 (architecture decision D19):** Kevin said "blobs on flip is my MVP". The handheld MVP is now
> Blobs VS Blocks on the Mini Flip through a mini-subset entry over its unchanged rules and CPU
> ([blobs-flip.md](blobs-flip.md)). In the table below, the `portable-2d` template, House of Loki on the Mini and the
> RestoreBound port move to later, and "Blobs on the Mini" moves to MVP. The original rows are kept as written for
> the record; [standard-build-order.md](standard-build-order.md) carries the new phases.

| Piece | MVP (Mini) | Later |
|---|---|---|
| Profiles, manifest block, `gm check portable` | ✓ | — |
| Positional pad, D-pad-to-stick, reserved Start, face labels | ✓ | — |
| On-screen controls setting + `controlsInset` | ✓ (`hide` default on the Mini) | — |
| Local saves + envelope + suspend | ✓ | — |
| Scores + record shape (sync owned by the architecture doc) | ✓ | — |
| `host.textEntry` grid | ✓ (initials) | Steam OSK on Deck |
| Mini subset shim + canvas menu backend | ✓ | — |
| `mini` asset tier + budgets | ✓ | Other profile rows tuned on hardware |
| `gm export --profile mini` + ROM passthrough | ✓ | Other profiles |
| `gm verify profile mini` | ✓ | Other profiles; runtime lane |
| `portable-2d` template | ✓ | — |
| House of Loki on the Mini (ROM) | ✓ | — |
| RestoreBound on the Mini (Canvas2D port) | Stretch | — |
| Blobs, Goblin Cellar, Dusk Helm | — | Deck and Android handhelds (S–M); Linux handhelds; Mini variants deferred |

## 9. Per-game gap table

Effort: S ≤ 1 day, M 2–4 days, L about a week, XL more than 2 weeks or a new renderer. Notes with paths are in
[standard-gaps/](standard-gaps/).

| Game | Engine / render | Meets today | Needs (top items) | deck | handheld-android | handheld-linux | mini |
|---|---|---|---|---|---|---|---|
| [Blobs VS Blocks](standard-gaps/blobs.md) | three.js 0.186 WebGL, custom shaders, FloatType texture, a second WebGL2 HUD context (`src/main.ts:744`, `src/ui/anime-hud/vendor/aura-gl.js:1110`) | Actions declared; renderer-free rules and CPU; solo and CPU work offline; SDK saves; local high scores; responsive layout | Remove its own Gamepad API poller (`src/ui/controls.ts:462`) and raw touch listeners; confirm on Start → device confirm; room code → `textEntry`; profile tables → `scores`; local saves; 4:3 layout check | **S** | **S** | **M–L** (DOM and glass menus, `backdrop-filter`, a 5.3 MB bundle) | **XL** (2D renderer for boards and HUD over the existing rules) |
| [Goblin Cellar](standard-gaps/goblin-cellar.md) | three.js WebGL: PCF shadows, point lights, post blur, Effekseer WASM | Actions only through SDK frames; solo offline; SDK saves; local top 10 | Positional pad map (aim → right stick; potion and block collide on RB); D-pad as move; initials → `textEntry`; scores → `scores`; `low` tier that drops shadows, post and lights; drop the `/g/` service worker; 4:3 HUD | **S–M** | **M** | **L** | **XL** (154 GLBs, iso 3D; would need pre-rendered sprites) |
| [Dusk Helm](standard-gaps/dusk-helm.md) | Phaser 4 `AUTO` (Canvas fallback possible), HD-2D effects with a quality governor | Static relative build; standalone boot; effects off without WebGL; lazy assets | 7-button pad map (map and inventory collide on RB, nothing on Select); `controlsInset` instead of the 230 px band; stream and evict music; build the `low` tier; shrink 2.5 MB title PNGs; 4:3 art; local saves | **S–M** | **M** | **L** (DOM menus; prove the Phaser Canvas path) | **XL** (memory; Phaser too heavy for the subset) |
| [House of Loki](standard-gaps/house-of-loki.md) | GBA ROM (Butano C++) in EmulatorJS and mGBA WASM, WebGL | Buttons only; SRAM save through the SDK; offline; landscape 240×160 integer fit | `portable.kind: "rom"` descriptor; map `.srm` to the save envelope; a native GBA emulator on each device does the rest; the music source is still unidentified (RIGHTS.md) | **S** (ROM in an emulator, or the web build) | **S** | **S** | **S** (ROM passthrough to Onion's GBA core; no web runtime) |
| [RestoreBound](standard-gaps/restorebound.md) | Kaboom 3000 WebGL, 320×240 logical at 3× framebuffer | Native 4:3 at 320×240 (exactly 2× on 640×480); synthesized Web Audio; offline; about 495 KB of JS | Pad-activated start gate (click only today); name entry → `textEntry`; save → SDK (it uses localStorage); for the Mini, replace Kaboom drawing with the mini subset (sprites are palette pixel grids, `public/sprites.js`) and drop the 3× framebuffer | **M** | **M** | **M** | **L** (best first web-game port) |

**What this says for MVP planning:**

- The first real Mini export should be **House of Loki as a ROM**. It needs no new runtime, so it exercises install,
  save sync and the export UI end to end.
- The first OGM-native Mini game should come from the **`portable-2d` template**.
- **RestoreBound** is the first existing web game worth porting.

None of the three-dimensional or Phaser games should be forced onto the Mini. Their portable reach is Deck and Android
handhelds, plus Linux handhelds once that runtime is proven.

## 10. Decisions taken (Kevin away)

| # | Decision | Reason | Rejected |
|---|---|---|---|
| S1 | Target profiles by capability, not devices | New handhelds slot into a row without game changes | Per-device flags in each manifest |
| S2 | The Mini reaches games through a second, mini-subset entry over a renderer-free simulation | 128 MB, no GPU and no DOM rule out the web stack (#1482 §2); a subset keeps one codebase and one SDK | Fantasy-console carts only (TIC-80, #1482 E7), which force a rewrite in a 240×136, 16-colour box; or WebGL in software (SwiftShader), too slow on 2× A7 [INF] |
| S3 | Positional button names, with face labels resolved per device | The Miyoo prints A on the east button; positions are what the W3C standard mapping guarantees | Keep `a/b/x/y`, which misleads on Nintendo-labelled pads |
| S4 | Start is always the host pause | Kevin's 2026-12-01 rule for external games, applied to all games | Let games bind Start |
| S5 | Scores are personal or household and sync back, not public | `resources.md:32` bans online leaderboards | A public leaderboard service |
| S6 | Keep MP3, with a mono low-bitrate `mini` tier | One decoder, and no audio pipeline fork | OGG for the Mini only |
| S7 | Budgets start as warnings and become gates after on-device measurement | No free-RAM figure for the Mini was found [UNV] | Hard gates from desk estimates |
| S8 | Export fails closed and names the reason | #1482 §6; rights and budgets cannot be undone once shared | Silently dropping assets or modes |
| S9 | ROM passthrough is a first-class `portable.kind` | House of Loki's portable form already exists, and every target firmware runs GBA | Running the WASM emulator on the device |

## 11. Open questions for Kevin

1. **Mini runtime.** The architecture doc picks the runtime. If it chooses carts (TIC-80) over a native mini runtime,
   the mini subset in §4.7 shrinks to TIC-80's API. Recommendation: the native subset runtime, because it reuses the
   SDK and the template.
2. **Flip buttons.** The architecture's draft Miyoo profile lists L2, R2 and Menu
   ([research/controller-onscreen-controls.md](research/controller-onscreen-controls.md) §1.4). That gives `pad-min`
   10 assignable buttons once Start is reserved. Confirm it with `evtest` on Kevin's Flip (architecture T9).
3. **Face labels.** Confirm on A as printed (east on the Miyoo), or keep south as confirm everywhere? Recommendation:
   as printed, because that is what Miyoo players expect.
4. **Household scores.** Should scores synced from a device show on the game's OGM tile to other instance users, or
   only to Kevin?
5. **Rights.** #1482's D1 and D2 still gate which games may be exported for sharing (LimeZu is `private`, and
   RestoreBound's pack art uses it).
6. **RestoreBound rights file.** RestoreBound has no `RIGHTS.md`, unlike House of Loki. Confirm family permission
   before export.

## 12. Sources

- Code: open-game-maker at `c0961495` and open-games at `6ef1ed5`, paths as cited inline.
- Prior OGM research: `docs/research/2026-12-01-game-export/report.md` and `draft-tickets.md`.
- Miyoo Mini Flip (SSD202D, 128 MB, 750×560):
  [Notebookcheck](https://www.notebookcheck.net/Miyoo-Mini-Flip-New-pocketable-gaming-handheld-released-with-Game-Boy-Advance-SP-looks-improved-hinge-mechanism-and-Onion-OS-support.1142296.0.html),
  [retrohandhelds.gg](https://retrohandhelds.gg/miyoo-mini-flip-first-impressions/).
  No 3D GPU: [CNX Software](https://www.cnx-software.com/2021/12/03/portable-game-console-runs-retroarch-on-sigmastar-ssd202d-processor/).
  SDL2 on the Mini through MI GFX: [steward-fu/sdl2](https://github.com/steward-fu/sdl2).
  Onion app format: [Onion App config.json](https://raw.githubusercontent.com/OnionUI/Onion/main/static/build/App/PackageManager/config.json).
  TIC-80 on the Mini Plus: [TIC-80 wiki](https://github.com/nesbox/TIC-80/wiki/Handheld-Support).
- Miyoo Flip (RK3566, different device): [retrocatalog](https://retrocatalog.com/retro-handhelds/miyoo-flip).
- RG35XX Plus (H700, 1 GB, 640×480): [Notebookcheck](https://www.notebookcheck.net/Anbernic-RG35XX-Plus-Pricing-and-full-specifications-for-new-retro-gaming-handheld-confirmed.772017.0.html).
  Trimui Brick (A133P, 1024×768): [Notebookcheck](https://www.notebookcheck.net/TrimUI-Smart-Brick-Miyoo-Mini-Plus-lookalike-released-for-79-99-with-high-resolution-display.894998.0.html).
  ROCKNIX devices: [rocknix.org](https://rocknix.org/devices/retroid/retroid-pocket-5/).
- PortMaster port layout and runtimes (including `pmjs_v1`):
  [AGENTS.md](https://raw.githubusercontent.com/PortsMaster/PortMaster-New/main/AGENTS.md),
  [runtimes.json](https://raw.githubusercontent.com/PortsMaster/PortMaster-New/main/runtimes/runtimes.json),
  [pmjs](https://github.com/bbbreaddd/pmjs).
- jsgamelauncher (Node + SDL, Canvas2D through @napi-rs/canvas, WebGL2 through GLES3, standard Gamepad):
  [repo](https://github.com/monteslu/jsgamelauncher), [gamepad-node](https://github.com/monteslu/gamepad-node),
  [webgl-node](https://github.com/monteslu/webgl-node).
- Steam Deck: [tech specs](https://cdn.steamstatic.com/steamdeck/images/press/techspecs/steamdeck_techspecs.pdf);
  Verified criteria [partner doc](https://partner.steamgames.com/doc/steamdeck/compat) (from search snippets; the page
  was unreachable here).
- W3C Gamepad standard mapping: [spec source](https://raw.githubusercontent.com/w3c/gamepad/gh-pages/index.html).
