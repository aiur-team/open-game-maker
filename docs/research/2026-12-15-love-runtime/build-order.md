# Build order: LÖVE runtime and the first LÖVE game

Typed graph: [graph.json](graph.json). Capstone: **PM5** (private draft live in OGM). Every ticket reaches it except
PM6, which follows it by design. Validated mechanically: no cycles, no orphans, every dependency exists, every core
ticket has owner files and acceptance.

## Tickets

| ID | Title | Repo | Cx | Agent-days | Depends on |
|---|---|---|---|---|---|
| [LV1](tickets/LV1.md) | Record the narrowed asset rule: small game-owned assets may live in the game repo | core | 1 | 1.0 | — |
| [LV2](tickets/LV2.md) | Vendored game-owned assets in game repos | core | 2 | 2.5 | LV1 |
| [LV3](tickets/LV3.md) | Revive the Emscripten shim (#2703) on current main | core | 2 | 1.0 | — |
| [LV4](tickets/LV4.md) | One adapter glue from ShimAdapterV1 to bootExternalGame | core | 2 | 1.0 | LV3 |
| [LV5](tickets/LV5.md) | Shared web-runtime helpers extracted from shim-mgba and shim-jsloop | core | 3 | 2.0 | — |
| [LV6](tickets/LV6.md) | Prebuilt-runtime profile in shim-emscripten | core | 3 | 3.0 | LV3, LV4, LV5 |
| [LV7](tickets/LV7.md) | LÖVE preset: pinned love.js 11.5, glue patches, game.love, Lua boot layer | core | 3 | 3.0 | LV6 |
| [LV8](tickets/LV8.md) | LÖVE conformance fixture (CC0) in gm-verify | core | 3 | 2.0 | LV7 |
| [LV9](tickets/LV9.md) | Touch text entry for Emscripten games | core | 2 | 1.5 | LV6 |
| [LV10](tickets/LV10.md) | Fork-overlay profile for the standalone template | core | 2 | 2.0 | LV2 |
| PM1 | Scaffold ogm/ overlay, pins, manifest, credits and rights | game (private) | 2 | 1.0 | LV10, LV7, LV2 |
| PM2 | Adapter config: saves, input map, host touch layout, hide own stick | game (private) | 2 | 1.5 | PM1 |
| PM3 | Upstream-candidate fixes as labelled patches | game (private) | 1 | 0.5 | PM1 |
| PM4 | Conformance and journeys on the real game in CI | game (private) | 2 | 1.5 | PM2, PM3, LV8 |
| **PM5** | **Capstone: private draft live, cloud save on two devices, iPhone QA** | game (private) | 3 | 2.0 | PM4, LV9, **#2698** |
| PM6 | Upstream PR to the original repo | game (private) | 1 | 0.5 | PM5 |

Total **26 agent-days** (±40%), excluding #2698 (already queued for Loki) and Kevin's device QA.

## Waves

| Wave | Ready together | Wait reason |
|---|---|---|
| 1 | LV1, LV3, LV5 | — |
| 2 | LV2, LV4 | dependency |
| 3 | LV6, LV10 | dependency |
| 4 | LV7, LV9 | dependency |
| 5 | LV8, PM1 | dependency |
| 6 | PM2, PM3 | dependency |
| 7 | PM4 | dependency |
| 8 | PM5 | dependency + external gate #2698 + Kevin device |
| 9 | PM6 | Kevin approval |

The widest wave is 3, so two or three agents keep the critical path busy; more agents would wait on dependencies, not
capacity.

**Critical path:** LV3 → LV4 → LV6 → LV7 → PM1 → PM2 → PM4 → PM5 = **14 agent-days**, about **3 calendar weeks**.

**Conflicts:** LV3, LV4, LV5 and LV6 all touch `packages/sdk/src/shim-emscripten/` or `shim-core/`; LV5 owns
`shim-core/web/` and `shim-core/stage-patch.ts` only, LV4 owns `shim-core/external.ts` only, so LV5 runs beside LV3/LV4.
LV2 and LV10 both edit `packages/game-repo-template/src/repo.ts` and are ordered by dependency.

## How this serves House of Loki

| Ticket | What Loki gets |
|---|---|
| LV5 | shim-mgba's first-frame, viewport and glue-patch code becomes the shared implementation (no Loki change; same exports) |
| LV4 | the glue Loki's mGBA adapter needs when #2699 moves it onto `bootExternalGame` |
| LV6 | the prebuilt profile EmulatorJS/mGBA fits (classic glue, stage patches, IDBFS→MEMFS, pause handle); proposed `suggested_after` for #2699 (OQ-2) |
| LV1, LV2 | the narrowed asset rule for every game: small generated or upstream assets can live in the repo; the asset library stays on the host |
| LV10 | the overlay layout for any external repo that keeps its own files |
| #2698 | shared blocker: both Loki's move and PM5 need standalone publish |

## Discovery policy

Acceptance blockers found during execution become new bounded tickets in this pack with an edge into the capstone.
Review findings go back to the owning ticket. Nice-to-haves go to the deferred list in [plan.md](plan.md) §6. No
open-ended backlog grows from observations.

## Release

All tickets are filed **held** (`hold:kevin-review`, no `agent:*` label) until Kevin signs off. Before release, the
per-ticket deep dives (`research-spike` step 3) write `docs/research/<ticket>.md` and the woven spec
`docs/spec/love-runtime.md`.
