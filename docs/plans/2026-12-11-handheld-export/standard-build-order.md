# Portable game standard: build order

**Epic `epic:portable-game-standard`. Prepared 2026-12-11. Draft, not filed.** It turns the [portable game standard](portable-game-standard.md) into worker-ready tickets. The machine-readable graph is [standard-build-order.json](standard-build-order.json). Nothing is filed in the tracker until Kevin approves; no GitHub issues were opened.


> **Update 2026-12-11 (decision D19 in [decisions.md](decisions.md)):** Kevin said "blobs on flip is my MVP". The handheld MVP subject is now Blobs VS Blocks, so PGS-04, PGS-07, PGS-13, PGS-14, PGS-20, PGS-25 and PGS-30 are **later**; the MVP PGS set is PGS-01, 02, 03, 06, 08, 09, 10, 11, 12. Blobs' scores slice of PGS-21 moved to HX-55. The original phase is kept as `phase_before_d19` in the JSON.

## Waves and critical path

| Wave | Tickets |
|---|---|
| W0 | PGS-01 |
| W1 | PGS-02, PGS-03, PGS-04, PGS-06, PGS-07, PGS-08, PGS-09, PGS-10 |
| W2 | PGS-11, PGS-12, PGS-13, PGS-21, PGS-22, PGS-23, PGS-24 |
| W3 | PGS-14, PGS-20, PGS-25 |
| W4 | PGS-30 |

Critical path (weighted by complexity, 16): PGS-01 → PGS-10 → PGS-11 → PGS-25 → PGS-30.

The widest wave is W1, with 8 tickets. At a typical capacity of 4–6 workers it takes two rounds, and those waits
are capacity, not dependencies. PGS-01 defines the new bridge messages (`lifecycle.suspend`, `host.quit`,
`host.textEntry`) up front so that PGS-06 and PGS-07 do not collide in `bridge.ts`.

**Gates.** External gates are tickets in the handheld export architecture's research notes. The standard reuses them
instead of duplicating them:
- `arch:T1`, `arch:T3` and `arch:T5`: positional names, profile-aware binding, and the Auto/Show/Hide setting.
- `arch:T8`: a handheld QA journey profile.
- `arch:H3`: browser high scores on the H1 contracts.

Two further gates are architecture decisions:
- `arch-runtime-review`: the architecture picks the Mini runtime and reviews the mini subset. It gates PGS-10's merge
  and PGS-25.
- `arch-packaging-contract`: the packagers accept the bundle layout. It gates PGS-12's merge.

PGS-10 can be built against standard §4.7 before its review.

**MVP (Miyoo) set:** ~~PGS-01 to PGS-04, PGS-06 to PGS-14, PGS-20 and PGS-30, with PGS-25 as a stretch~~ — since D19: PGS-01 to 03, 06, 08 to 12 (see the update note at the top). PGS-21 to
PGS-24 are later (Deck and Android handhelds) but already feed the capstone, so the standard is proven on every
existing game.

**Deferred (not tickets):** Mini variants of Blobs, Goblin Cellar and Dusk Helm (each XL); the Linux-handheld runtime
lane of `gm verify profile`; the Steam OSK hook for `host.textEntry`; on-hardware budget tuning for profiles other
than the Mini.

**Discovery policy:** an acceptance blocker found during a ticket becomes a new ticket linked to the epic. A review
finding goes back to the owning ticket. A nice-to-have goes to the deferred list above. No open-ended backlog.

## Relation to other plans

- **Handheld export architecture (this folder):** it owns install and upgrade UX, Wi-Fi sync, device packaging, the
  local emulation harness and the Mini runtime.
  - Its controller tickets (T1–T9) and score and sync tickets (H1–H12) are reused here as gates, not repeated.
  - PGS-03, PGS-04 and PGS-09 are only the deltas on top of T3, T5 and T8.
  - No ticket here is `PGS-05`. Scores are owned by H1 and H3, and the standard adds only the `gm check` rule and the
    game migrations in PGS-21 and PGS-22.
- **#1482 game export (E1 to E8):** PGS-06 supersedes E3 if E3 has not started. PGS-12 reuses E1 (offline host) and
  E2 (rights gate) and replaces E4's `gm export html` with `--profile web`. E7 (the TIC-80 spike) becomes the fallback
  for `arch-runtime-review`.

## Tickets

| ID | Title | Lane | Phase | Cx | Repo | Depends on | Serializes with |
|---|---|---|---|---|---|---|---|
| PGS-01 | Portable contracts: profiles, manifest block, bridge messages | foundation | mvp | 3 | open-game-maker | — | — |
| PGS-02 | gm check portable --profile | tooling | mvp | 3 | open-game-maker | PGS-01 | — |
| PGS-03 | Host pad deltas: >6 buttons and manifest portable.pad | host | mvp | 2 | open-game-maker | PGS-01 | — |
| PGS-04 | Viewport controlsInset | host | later | 2 | open-game-maker | PGS-01 | — |
| PGS-06 | Local-only saves, save envelope and suspend flush | sdk | mvp | 3 | open-game-maker | PGS-01 | — |
| PGS-07 | host.textEntry: pad-driven letter grid | host | later | 2 | open-game-maker | PGS-01 | — |
| PGS-08 | mini asset tier and per-profile budgets | assets | mvp | 3 | open-game-maker | PGS-01 | — |
| PGS-09 | gm verify profile: Playwright profile harness | verification | mvp | 3 | open-game-maker | PGS-01 | — |
| PGS-10 | Mini API subset spec and browser shim realm | runtime-contract | mvp | 4 | open-game-maker | PGS-01 | — |
| PGS-11 | Canvas backend for @gm/sdk/menu | sdk | mvp | 3 | open-game-maker | PGS-10 | — |
| PGS-12 | gm export --profile: bundle contract | export | mvp | 3 | open-game-maker | PGS-01, PGS-08 | — |
| PGS-13 | Skills carry the standard | skills | later | 2 | open-game-maker | PGS-02, PGS-03, PGS-04, PGS-06, PGS-07, PGS-08, PGS-09 | — |
| PGS-14 | portable-2d template (mini-ready reference game) | template | later | 3 | open-game-maker | PGS-06, PGS-08, PGS-09, PGS-11 | — |
| PGS-20 | House of Loki: ROM passthrough export | game | later | 2 | open-games | PGS-06, PGS-12 | — |
| PGS-21 | Blobs: deck and Android-handheld conformance | game | later | 2 | open-games | PGS-03, PGS-06, PGS-07, PGS-09 | — |
| PGS-22 | Goblin Cellar: pad map, scores, real low tier | game | later | 3 | open-games | PGS-03, PGS-06, PGS-07, PGS-09 | — |
| PGS-23 | Dusk Helm: 7-button pad, controlsInset, streamed music | game | later | 3 | open-games | PGS-03, PGS-04, PGS-06, PGS-08, PGS-09 | — |
| PGS-24 | RestoreBound: pad start gate, textEntry names, SDK saves | game | later | 2 | open-games | PGS-06, PGS-07, PGS-09 | PGS-25 |
| PGS-25 | Spike → port: RestoreBound on the mini subset | game | later | 4 | open-games | PGS-09, PGS-10, PGS-11 | PGS-24 |
| PGS-30 | Capstone: portable standard acceptance | capstone | later | 2 | open-game-maker | PGS-12, PGS-13, PGS-14, PGS-20, PGS-21, PGS-22, PGS-23, PGS-24, PGS-25 | — |

### PGS-01 Portable contracts: profiles, manifest block, bridge messages

- **Lane / phase / complexity / risk:** foundation / mvp / 3 / medium; repo `open-game-maker`
- **Goal:** One reviewed contract every later ticket builds on, so they can run in parallel without editing the same schema files.
- **Scope:**
  - packages/contracts/src/portable.ts (new): profileSchema, PROFILES registry (web, mini, handheld-linux, handheld-android, deck) with the standard §1 rows, capability vocabulary §1.2, budgets §1.3, input sets §1.1
  - packages/contracts/src/game.ts: add optional `portable` (standard §3.2), promote `assetBudgets` and `maxPlayers`; Viewport.controlsInset (onScreenControls and scoreboards are architecture T5/H1)
  - portable.pad values use T1's HOST_BUTTONS names (south/east/west/north/l1/r1/l2/r2/select); if T1 has not landed, define the enum in portable.ts and let T1 re-export it
  - packages/contracts/src/bridge.ts: message schemas lifecycle.suspend (+ack), host.quit, host.textEntry (open/result); score.* and the save record are architecture H1
  - packages/contracts/src/assets.ts: add `mini` to tierSchema
  - Pattern: copy netManifestSchema (packages/contracts/src/net.ts:34-40) for a nested optional block
- **Acceptance:**
  - [ ] Blobs' current gm.manifest.json and the standard §3.2 example both parse; a manifest with `portable.targets: ['psp']` fails with the profile name
  - [ ] PROFILES.mini.capabilities excludes webgl2 and dom; PROFILES.deck.screen is 1280×800
  - [ ] `a`→`south` alias resolves; `start` is marked reserved
  - [ ] All existing contracts tests pass; `pnpm -r typecheck` green
- **Test plan:**
  - vitest: packages/contracts/src/portable.test.ts (parse fixtures for each game manifest copied from open-games, invalid targets, reserved start)
  - pnpm --filter @ogm/contracts test && pnpm -r typecheck
- **Dependencies:** none

### PGS-02 gm check portable --profile

- **Lane / phase / complexity / risk:** tooling / mvp / 3 / low; repo `open-game-maker`
- **Goal:** A static gate that tells an agent, before any build, whether a game can claim a profile and exactly why not.
- **Scope:**
  - packages/gm-cli/src/portable-check.ts (new), wired as `gm check portable [--profile p]`; pattern: packages/gm-cli/src/controls-check.ts
  - Checks (standard §3.2 rules): requires ⊆ capabilities; every action reachable on the profile input set; pad collisions; `start` bound; `axis` actions on handheld targets; sim/no-DOM import lint over portable.sim and no-DOM entries; `<input>`/prompt()/raw key listeners in src; undeclared score tables; saveSchema present; budget rows vs last `gm build assets` report
- **Acceptance:**
  - [ ] On open-games at 6ef1ed5: Dusk Helm fails `--profile deck` naming the map/inventory RB collision; Goblin Cellar fails naming potion/block on RB; Goblin Cellar fails naming the initials <input> at src/ui.ts
  - [ ] House of Loki with `portable.kind: rom` passes every profile
  - [ ] Exit code non-zero on any error; JSON output with --json
- **Test plan:**
  - vitest fixtures per rule (packages/gm-cli/src/portable-check.test.ts)
  - Run against copies of the five game manifests; snapshot the findings
- **Dependencies:** PGS-01

### PGS-03 Host pad deltas: >6 buttons and manifest portable.pad

- **Lane / phase / complexity / risk:** host / mvp / 2 / low; repo `open-game-maker`
- **Goal:** Games with more than six button actions get distinct buttons, and a game's declared pad map wins; the rest of the pad work is architecture T1/T3/T6.
- **Scope:**
  - packages/host/src/gamepad.ts defaultGamepadMapping: after the six face/shoulder buttons fill l2, r2, select instead of clamping on RB (:41-46)
  - packages/host/src/frame.ts (bindControlSet extracted by T3): apply manifest portable.pad over derived bindings; ignore and log a `start` binding
  - Do not re-do positional names, faceLabels, D-pad→stick or system buttons: those are architecture T1, T3, T6
- **Acceptance:**
  - [ ] Dusk Helm's 7 actions map to 7 distinct buttons; Goblin Cellar's potion and block no longer share a button
  - [ ] portable.pad overrides derived bindings; a start binding is ignored with a console error and pause still opens
  - [ ] Existing host gamepad tests pass
- **Test plan:**
  - vitest packages/host/src/gamepad.test.ts, frame.controls.test.ts additions
- **Dependencies:** PGS-01; gates: arch:T1, arch:T3

### PGS-04 Viewport controlsInset

- **Lane / phase / complexity / risk:** host / later / 2 / low; repo `open-game-maker`
- **Goal:** Games lay out around the visible on-screen controls instead of reserving fixed bands; the Auto/Show/Hide setting itself is architecture T5.
- **Scope:**
  - packages/contracts Viewport.controlsInset (declared in PGS-01); packages/host/src/viewport.ts + overlay.ts emit it whenever T5's visibility changes
  - skills/gm-ui-hud: one rule line pointing at controlsInset (owning skill)
- **Acceptance:**
  - [ ] controlsInset is zero with Hide and covers the button cluster with Show or Auto-visible
  - [ ] A viewport message fires on every visibility change
- **Test plan:**
  - vitest viewport.test.ts, overlay.test.ts
  - Playwright phone viewport: toggle each value and screenshot
- **Dependencies:** PGS-01; gates: arch:T5

### PGS-06 Local-only saves, save envelope and suspend flush

- **Lane / phase / complexity / risk:** sdk / mvp / 3 / low; repo `open-game-maker`
- **Goal:** Exported games keep progress with no OGM server, and saves carry the envelope that sync and devices share.
- **Scope:**
  - packages/sdk/src/saves/client.ts: `mode: 'local'` (no network, outbox kept for later sync); store adapter interface
  - packages/sdk/src/saves/machine.ts: handle lifecycle.suspend → immediate write + ack within 250 ms
  - Local slots written in the save record shape of research/saves-scores-sync.md §2.3 (unsigned in browsers); maxBytes per profile
  - Overlaps #1482 E3: this ticket supersedes it if E3 has not started
- **Acceptance:**
  - [ ] Local mode: save, reload, restore equal; zero fetch calls (spy)
  - [ ] Suspend message → save written and acked < 250 ms in tests
  - [ ] Save over maxBytes reports an error naming the size
- **Test plan:**
  - vitest client.test.ts, machine.test.ts additions
  - Playwright: a fixture game in the offline host survives reload
- **Dependencies:** PGS-01

### PGS-07 host.textEntry: pad-driven letter grid

- **Lane / phase / complexity / risk:** host / later / 2 / low; repo `open-game-maker`
- **Goal:** Initials, names and codes are entered with a pad on every profile, so no game needs an <input>.
- **Scope:**
  - packages/host/src/text-entry.ts (new) + bridge handling; SDK `host.textEntry?.open()` typing in packages/sdk/src/game.ts HostApi
  - Grid kinds initials/name/code, charset, maxLength; D-pad moves, confirm types, back deletes, Start accepts; icons per controller-icons preference
  - Deck OSK hook left as an interface (later)
- **Acceptance:**
  - [ ] Entering 'KEV' with D-pad and confirm resolves 'KEV'; back on empty cancels to null
  - [ ] Works with keyboard and touch too
  - [ ] Menu input is suspended while the grid is open
- **Test plan:**
  - vitest text-entry.test.ts
  - Playwright: injected gamepad enters initials on a 640×480 viewport; screenshot
- **Dependencies:** PGS-01; suggested after PGS-03

### PGS-08 mini asset tier and per-profile budgets

- **Lane / phase / complexity / risk:** assets / mvp / 3 / low; repo `open-game-maker`
- **Goal:** `gm build assets` produces a mini tier and reports bundle/boot totals per profile against standard §1.3.
- **Scope:**
  - packages/gm-cli/src/commands/build/assets/{image.ts,audio.ts,budget.ts,model.ts}: mini tier (1× pixel art ≤512 px lossless, no models/KTX2, mono 22.05 kHz ~64 kbps MP3)
  - budget.ts: per-profile rows from PROFILES; totals from the cache plan (packages/contracts/src/assets.ts:68-87); warn at budget, fail at 1.25× (standard S7)
  - Per-ratio art key `handheld-4x3` accepted
- **Acceptance:**
  - [ ] `gm build assets --tier mini` on a fixture writes mini files and a budget report listing bundle and boot bytes
  - [ ] A fixture over the mini bundle by 30% fails naming the largest files
  - [ ] Existing tiers byte-identical
- **Test plan:**
  - vitest budget.test.ts, image/audio recipe tests
  - Run on goblin-cellar fixture copy; record report in PR
- **Dependencies:** PGS-01

### PGS-09 gm verify profile: Playwright profile harness

- **Lane / phase / complexity / risk:** verification / mvp / 3 / medium; repo `open-game-maker`
- **Goal:** Agents prove a profile claim with one command: pad-only, offline, no-GPU where relevant, memory and text checks.
- **Scope:**
  - packages/gm-verify/src/profile/ (new): profile launch configs per standard §7 (viewports, hasTouch, --disable-webgl/--disable-3d-apis, CDP CPU throttle, setOffline, memory probe)
  - Injected standard gamepad shim (init script) with faceLabels; journey runner reusing gm-qa journeys (games/<slug>/qa/journeys/profile-<p>.json)
  - packages/gm-verify/src/browser.ts:27-31: add profile viewports
  - packages/sdk-conformance: C13 boots without multiplayer, C14 suspend flush
  - Mini lane loads the mini-subset shim (PGS-10) when present
- **Acceptance:**
  - [ ] `gm verify profile deck --game blobs` runs the 11-step journey and reports pass/fail per step with screenshots
  - [ ] Mini lane fails a WebGL game at boot with 'requires webgl2' rather than timing out
  - [ ] Peak memory and smallest glyph are reported in JSON
- **Test plan:**
  - vitest for config builders; one Playwright self-test against a fixture game in CI
- **Dependencies:** PGS-01; suggested after PGS-02; gates: arch:T8

### PGS-10 Mini API subset spec and browser shim realm

- **Lane / phase / complexity / risk:** runtime-contract / mvp / 4 / high; repo `open-game-maker`
- **Goal:** A testable definition of what a Mini game may call, enforced in the browser today and implemented by whatever Mini runtime the architecture picks.
- **Scope:**
  - docs reference: packages/sdk/src/mini/SUBSET.md (API list from standard §4.7)
  - packages/sdk/src/mini/shim.ts (new): wraps the 2D context and globals so non-subset calls throw with the call name; blocks WebGL, WASM, DOM creation, CSS
  - Bitmap font helper for fillText; integer-transform guard
  - Complexity 4 reason: it is the public contract a native runtime will implement, so it needs review with the architecture doc
- **Acceptance:**
  - [ ] A fixture using drawImage/fillRect/bitmap text runs under the shim; calling ctx.filter or document.createElement('div') throws naming the API
  - [ ] Shim overhead < 5% in a 500-sprite benchmark on desktop
  - [ ] SUBSET.md lists every allowed call and the architecture doc links it
- **Test plan:**
  - vitest + Playwright fixture under packages/sdk/src/mini/
- **Dependencies:** PGS-01; gates: arch-runtime-review

### PGS-11 Canvas backend for @gm/sdk/menu

- **Lane / phase / complexity / risk:** sdk / mvp / 3 / low; repo `open-game-maker`
- **Goal:** Menus built with createMenu work on profiles with no DOM, so games keep one menu definition.
- **Scope:**
  - packages/sdk/src/menu/: renderer interface; canvas backend drawing focusable items within the mini subset; same createMenu({ root, onBack }) API with a declarative item list
  - Focus model shared with the DOM backend; data-gm-primary equivalent
- **Acceptance:**
  - [ ] A title/options/confirm menu renders and navigates under the mini shim with D-pad + confirm/back
  - [ ] DOM backend behaviour unchanged (existing tests pass)
- **Test plan:**
  - vitest menu tests for both backends; Playwright screenshot at 320×240×2
- **Dependencies:** PGS-10

### PGS-12 gm export --profile: bundle contract

- **Lane / phase / complexity / risk:** export / mvp / 3 / medium; repo `open-game-maker`
- **Goal:** One command produces the per-profile bundle the architecture doc's packagers (Onion app, PortMaster, Electron, APK) consume.
- **Scope:**
  - packages/gm-cli/src/commands/export/ (new): layout per standard §6 (portable.json, game/, credits.json, rights.json, budget-report.json, media/)
  - Rewrite root-absolute /a/<sha> URLs (packages/gm-cli/src/commands/build/assets/manifest.ts:17) to relative; only the profile tier's assets
  - Run gm check portable and the #1482 E2 rights gate; fail closed with reasons
  - ROM passthrough: portable.kind rom copies the cart and a converted save
  - Offline host: reuse #1482 E1 if landed; otherwise depend on the architecture doc's host ticket
- **Acceptance:**
  - [ ] `gm export --profile mini` on the portable-2d fixture writes the tree; portable.json validates against PGS-01
  - [ ] No `/a/` reference remains under game/
  - [ ] A fixture with a private-audience asset is refused naming asset and pack
- **Test plan:**
  - vitest export tests; unzip-and-serve Playwright smoke for the fixture
- **Dependencies:** PGS-01, PGS-08; suggested after HX-18; gates: arch-packaging-contract

### PGS-13 Skills carry the standard

- **Lane / phase / complexity / risk:** skills / later / 2 / low; repo `open-game-maker`
- **Goal:** In-app agents (which read skills, not docs) build to the standard by default.
- **Scope:**
  - skills/gm-input: positional pad, portable.pad, Start reserved, textEntry, controlsInset
  - skills/gm-performance: profile budgets and real low tiers
  - skills/gm-ui-hud: controlsInset, glyph minimums per profile
  - skills/gm-progression: scoreboards and createScores (architecture H3) and the save envelope
  - skills/gm-audio: streamed music on handheld profiles
  - skills/gm-core Load-when index: `portable` / handheld export entry; gm-multiplayer-ready: network-optional rule
  - Pointers to docs/plans/2026-12-11-handheld-export/portable-game-standard.md
- **Acceptance:**
  - [ ] Each rule appears in exactly one owning skill (CLAUDE.md rule); `gm skills search handheld` finds them
  - [ ] Skill lint/evals in repo pass
- **Test plan:**
  - Run the repo's skill checks (evals/ if present)
- **Dependencies:** PGS-02, PGS-03, PGS-04, PGS-06, PGS-07, PGS-08, PGS-09; gates: arch:H3

### PGS-14 portable-2d template (mini-ready reference game)

- **Lane / phase / complexity / risk:** template / later / 3 / low; repo `open-game-maker`
- **Goal:** Future games get every profile for free by starting from a template that already meets the standard.
- **Scope:**
  - packages/game-repo-template: `portable-2d` template: renderer-free src/sim/, src/main.ts (web) and src/main.mini.ts (mini subset), canvas menu, scores table, local saves, portable block targeting all five profiles, profile journeys
  - Logical 320×240 integer fit; mini asset tier; synth SFX
- **Acceptance:**
  - [ ] A generated game passes gm check portable and gm verify profile for web, mini (shim lane) and deck
  - [ ] gm export --profile mini output is under 2 MB for the template
- **Test plan:**
  - Template generation test + the three verify runs in CI
- **Dependencies:** PGS-06, PGS-08, PGS-09, PGS-11; suggested after PGS-12; gates: arch:H3

### PGS-20 House of Loki: ROM passthrough export

- **Lane / phase / complexity / risk:** game / later / 2 / low; repo `open-games`
- **Goal:** The first real Mini export: the GBA ROM and its save, no new runtime.
- **Scope:**
  - games/house-of-loki/gm.manifest.json: portable { kind: rom, rom: { system: gba, file: HouseOfLoki.gba, sram: srm }, targets all }
  - Save conversion: SDK base64 SRAM (src/game.ts:47-50) ↔ raw 32 KB .srm in the envelope
  - Bump the game's core pin to a core with PGS-12
- **Acceptance:**
  - [ ] gm export --profile mini writes the .gba, a 32 KB .srm and portable.json
  - [ ] Round trip: .srm → envelope → SDK restore boots at the same save
  - [ ] Export stays private while RIGHTS.md lists the music source as unidentified
- **Test plan:**
  - gm verify profile web (existing journey); conversion unit test; on-device smoke by Kevin on the Flip (operator)
- **Dependencies:** PGS-06, PGS-12

### PGS-21 Blobs: deck and Android-handheld conformance

- **Lane / phase / complexity / risk:** game / later / 2 / low; repo `open-games`
- **Goal:** Blobs passes deck and handheld-android profiles.
- **Scope:**
  - games/blobs: remove own Gamepad poller and raw touch/pointer listeners (src/ui/controls.ts:462,349; src/ui/touch.ts:45-48; src/input/gamepad.ts)
  - Room code → host.textEntry (src/ui/lobby.ts:214); hide online without multiplayer
  - Scores: consume HX-55 (moved into the handheld MVP, D25) (src/features/profile.ts:16-45) with one-time migration
  - portable block per standard-gaps/blobs.md
- **Acceptance:**
  - [ ] gm check portable --profile deck and handheld-android pass
  - [ ] gm verify profile deck and handheld-android pass all journey steps
  - [ ] Existing scores visible after migration
- **Test plan:**
  - Game vitest; the two profile journeys; existing phone-touch and laptop-keys journeys still pass
- **Dependencies:** PGS-03, PGS-06, PGS-07, PGS-09; gates: arch:H3

### PGS-22 Goblin Cellar: pad map, scores, real low tier

- **Lane / phase / complexity / risk:** game / later / 3 / low; repo `open-games`
- **Goal:** Goblin Cellar passes deck and handheld-android profiles and its low tier cuts GPU cost.
- **Scope:**
  - games/goblin-cellar: portable.pad per standard-gaps/goblin-cellar.md; remove rig map (src/main.ts:198-199)
  - Initials → textEntry (src/ui.ts:81-94); top 10 → scores (src/features/score.mjs)
  - low tier: shadows, blur pass, torch point lights off (src/scene.ts, src/view-blur.ts, src/lighting.ts)
  - Skip /game-cache.js registration outside /g/ (src/main.ts:332); 640×480 HUD reflow; handheld-4x3 art (review round)
- **Acceptance:**
  - [ ] gm check portable deck/handheld-android pass; verify profiles pass
  - [ ] low tier frame time at 4× throttle improves ≥ 30% vs today (gm perf report)
- **Test plan:**
  - Game vitest; profile journeys; gm perf before/after
- **Dependencies:** PGS-03, PGS-06, PGS-07, PGS-09; gates: arch:H3

### PGS-23 Dusk Helm: 7-button pad, controlsInset, streamed music

- **Lane / phase / complexity / risk:** game / later / 3 / low; repo `open-games`
- **Goal:** Dusk Helm passes deck and handheld-android profiles without the touch band or decoded-music memory.
- **Scope:**
  - games/dusk-helm: portable.pad (map→select etc.); remove rig map (src/main.ts:566)
  - src/ui/layout.ts: controlsInset instead of the 230 px band
  - src/audio/soundtrack.ts: stream/chunk and evict
  - package.json build tiers add low; title PNGs through the pipeline; handheld-4x3 art; SDK local saves
- **Acceptance:**
  - [ ] Verify profiles deck/handheld-android pass; peak decoded audio ≤ 32 MB
  - [ ] No game UI under controlsInset with Show
- **Test plan:**
  - Game tests; profile journeys; memory report
- **Dependencies:** PGS-03, PGS-04, PGS-06, PGS-08, PGS-09

### PGS-24 RestoreBound: pad start gate, textEntry names, SDK saves

- **Lane / phase / complexity / risk:** game / later / 2 / low; repo `open-games`
- **Goal:** RestoreBound plays start to finish on a pad and saves through the SDK.
- **Scope:**
  - games/restorebound: start gate accepts confirm (public/page.js:12-19); names via textEntry (public/game.js:425-450); saves: true with {scene, flags} and migration from localStorage key restorebound.save.v1
  - Action adapter instead of synthetic KeyboardEvents (src/host-input.ts)
- **Acceptance:**
  - [ ] Verify profiles deck and handheld-android pass; save survives reload offline
- **Test plan:**
  - Game tests; profile journeys
- **Dependencies:** PGS-06, PGS-07, PGS-09; serializes with PGS-25

### PGS-25 Spike → port: RestoreBound on the mini subset

- **Lane / phase / complexity / risk:** game / later / 4 / high; repo `open-games`
- **Goal:** Decide go/no-go on running an existing web game on the Mini, using the game best shaped for it.
- **Scope:**
  - games/restorebound/src/main.mini.ts: Kaboom-shaped facade over the mini subset at 1× 320×240; sprites.js rasterised at build; bitmap font; oscillator audio through SDK audio
  - Spike first: inventory of Kaboom APIs game.js uses; written go/no-go in docs before full port
  - Complexity 4 reason: uncertainty in Kaboom API coverage
- **Acceptance:**
  - [ ] Go/no-go note with API coverage list
  - [ ] If go: gm verify profile mini (shim lane) passes title → first scene → save; peak ≤ 48 MB
- **Test plan:**
  - Shim-lane journey; memory report; on-device run once the runtime exists
- **Dependencies:** PGS-09, PGS-10, PGS-11; serializes with PGS-24; gates: arch-runtime-review

### PGS-30 Capstone: portable standard acceptance

- **Lane / phase / complexity / risk:** capstone / later / 2 / low; repo `open-game-maker`
- **Goal:** The standard is live: tooling, SDK, skills and the template work together, and the gap table reflects measured results.
- **Scope:**
  - Run gm check portable and gm verify profile for every game's declared targets
  - Refresh standard-gaps/*.md and the §9 table with measured sizes, memory and pass/fail
  - Kevin on-device smoke list: House of Loki and the template export on the Flip
- **Acceptance:**
  - [ ] Every MVP ticket merged; mini lane green for the template and House of Loki
  - [ ] Gap table updated with measured numbers; open questions answered or carried
- **Test plan:**
  - Scripted run over open-games; PR with reports
- **Dependencies:** PGS-12, PGS-13, PGS-14, PGS-20, PGS-21, PGS-22, PGS-23, PGS-24, PGS-25

## Validation

- Cycles: none. Missing references: none. Orphans (tickets that don't reach PGS-30): none.
- Every ticket has owner files (scope), acceptance and a test plan.
- An adversarial read of the pack ran before hand-off (ce-doc-review is not available in this session).
  - **Finding:** PGS-13 depends on many tickets, which delays skills. **Kept:** skills must describe real APIs.
  - **Finding:** the Mini budgets are unmeasured. **Handled:** they warn before they gate (standard S7), and PGS-30 measures them on the device.
