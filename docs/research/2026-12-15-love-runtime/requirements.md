# Requirements: LÖVE runtime shim and the first external LÖVE game

Spike: 2026-12-15, run with `research-spike` + `gm-research`. Labels: **decided** (Kevin, this spike or earlier),
**proposed default** (planner; Kevin may overturn), **open**.

## Context

An external LÖVE 11.5 (Lua) game has been forked privately to `its-everdred/everybody-loves-pitman` (upstream: Adam's
collaboration repo). It is the second external game after House of Loki and the first that is not an emulator game.
Kevin's direction (2026-12-03, 2026-12-12): external games live in their own repositories behind a standard shim
layer; core owns reusable shims, each game repo holds a thin adapter ([#2629](../2629.md)).

The game is private: its repository says to keep it private, and its data includes address-matched content that must
not appear in public builds. Game-specific findings therefore live in the private game repo's issues, not here.

## Requirements

| ID | Requirement | Status |
|---|---|---|
| REQ-1 | Milestone 1 is **private play end to end**: the game boots in OGM as a private draft with the host pause menu, controller and touch through the host input layer, audio (including the iPhone unlock path), cloud saves that survive reload and a second device, catalogue card and credits. | decided (Kevin, 2026-12-15) |
| REQ-2 | Edit mode, online rooms and the Source & updates page ([#2958](https://github.com/its-everdred/open-game-maker/issues/2958)) are later tickets, not milestone 1. | decided (Kevin, 2026-12-15) |
| REQ-3 | **Reuse, don't duplicate.** No new middleware where `@gm/sdk/shim-core`, `@gm/sdk/external` or an existing family already does the job. Where two families hand-copy the same glue, extract it once before adding a third user. | decided (Kevin, 2026-12-15) |
| REQ-4 | Everything generic follows the adapter pattern (L1 packaged shim in core, L2 thin game adapter, [#2629](../2629.md)) and is usable by House of Loki: shared pieces are extracted from or shaped for `shim-mgba`, not built beside it. | decided (Kevin, 2026-12-15) |
| REQ-5 | Existing OGM core behaviour keeps working: Loki, jsloop, Luanti, Freeciv and native games stay green at every merge. Call sites move with the extraction; per `no-backwards-compat` (2026-11-09) no compatibility re-exports are kept for internal paths, but exports pinned by game repos keep working until those games bump. | decided (REQ by Kevin; mechanism proposed default) |
| REQ-6 | Game-side work is encapsulated in one `ogm/` folder in the fork, beside the untouched `game/` folder, so it can either stay as our shim or become a PR to the upstream repo. The fork registers as a root game (`--folder .`) with tools reading `ogm/` (proposed default; LV10), because folder registration only accepts `games/<slug>` and the commit boundary assigns files by folder. Game fixes that are also right for desktop are small separate patches labelled with an upstream status. | decided (Kevin, 2026-12-15) |
| REQ-7 | Open the upstream PR only after the game works end to end in OGM. | decided (Kevin, 2026-12-15) |
| REQ-8 | Runtime: the prebuilt single-thread love.js 11.5 build, pinned by hash and patched at stage time (the shim-mgba/EmulatorJS pattern). A source rebuild is a later, optional ticket. | decided (Kevin, 2026-12-15) |
| REQ-9 | The Emscripten/SDL shim from #2703 (PR #2767) is revived and generalised as the single Emscripten family, rather than a second package. | decided (Kevin, 2026-12-15) |
| REQ-10 | Assets: **game-owned** assets may live in the game's own repo when they are small and compact: files a game or its agents generate, and files an external game's upstream ships. They are pinned by hash and recorded as `vendored` lock entries with licence and provenance. The instance asset library (licensed packs, several terabytes) stays on the host and is only referenced. Heavy assets above a threshold go to the host blob store. This narrows D-ASSETS-REFERENCE for **every** game, not only external ones. Kevin: "If a game is able to generate its own assets and they are small and compact enough that it makes more sense to keep it in GitHub, that's totally fine. The only reason why I had this guardrail initially was because I had several terabytes worth of game assets that I wanted accessible to Open Game Maker, that I just wanted to live on a computer and not ship in the repo." | decided (Kevin, 2026-12-15, two answers); threshold is a proposed default (LV1) |
| REQ-11 | Single-thread build only: no COOP/COEP on the app shell, no `love.thread` support promised. | proposed default ([prior art](prior-art/lovejs.md) §1) |
| REQ-12 | No `unsafe-eval`: the games-host CSP (`services/games-host/src/frame-bootstrap.ts:153`) stays as is; any eval in the runtime glue is neutralised at stage time. | proposed default |
| REQ-13 | Saves are host-driven: the shim owns flushing (no IDBFS, no `beforeunload` dependence) and maps the engine's save directory onto the existing imported-save transport (`createExternalStorage({memfs})`, 8 MiB / 256 files). | proposed default ([grounding](grounding/host-contracts.md) §1) |
| REQ-14 | The game stays private until the rights questions in OQ-1 are answered. | proposed default |

## Open questions (non-blocking; recommendation in each)

| ID | Question | Recommended default | Blocks |
|---|---|---|---|
| OQ-1 | Public release: OSM-derived map data likely makes the shipped data a derivative database under ODbL (share-alike), and part of the data is address-matched. | Private draft only for milestone 1; decide public release separately with the upstream author. | Nothing in milestone 1 |
| OQ-2 | Should #2699 (move mGBA/Luanti/Freeciv onto the shim standard) build the mGBA adapter on the shared prebuilt-runtime profile from LV6? | Yes: add `suggested_after: LV6` to #2699 so Loki's runtime ends up on the same profile. | Nothing in milestone 1 |
| OQ-3 | Heavy-asset threshold for "stays in repo" vs "host blob". | 25 MiB per file (the existing commit boundary) and 64 MiB per game snapshot. | LV2 |
| OQ-4 | Coordinate with the upstream author before or after milestone 1? | After (REQ-7); the fork's history is enough to build on. | PM6 only |

## Prior art

Outside questions were researched first; reports are in [prior-art/](prior-art/). No external question was skipped.

| Report | Supports |
|---|---|
| [lovejs.md](prior-art/lovejs.md) | REQ-8, REQ-11, REQ-12, REQ-13; the runtime choice and patch list |
| [asset-hosting.md](prior-art/asset-hosting.md) | REQ-10; the decision not to hot-link GitHub and to keep a blob path for heavy assets |
| [adapter-upstreaming.md](prior-art/adapter-upstreaming.md) | REQ-6, REQ-7; wrapper first, labelled patches, upstream PR last |

Codebase grounding (OGM main `aeb5922e9`, 2026-12-15): [shim layer](grounding/shim-layer.md),
[host contracts](grounding/host-contracts.md), [assets](grounding/assets.md). A browser probe of the game itself
(love.js in headless Chromium: boots, plays, saves across reload with stage-time Lua shims) is recorded in the private
game repo's tracking issue.
