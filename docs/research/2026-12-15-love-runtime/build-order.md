# Build order: LÖVE runtime and the first LÖVE game

Typed graph: [graph.json](graph.json). Capstone: **PM5** (private draft live in OGM). Every ticket reaches it except
PM6, which follows it by design. Validated mechanically: no cycles, no orphans, every dependency exists. Core tickets have owner files and acceptance in
[tickets/](tickets/); game tickets have their public contract in [tickets/PM.md](tickets/PM.md) and their full
contract in the private repo. Reviewed adversarially before filing (plan version 2).

## Tickets

Umbrella: #3101. Game tickets are filed in the private repo (tracking issue #1 there).

| ID | Title | Repo | Cx | Agent-days | Depends on |
|---|---|---|---|---|---|
| [LV1](tickets/LV1.md) #3102 | Record the narrowed asset rule: small game-owned assets may live in the game repo | core | 1 | 1.0 | — |
| [LV2](tickets/LV2.md) #3103 | Vendored game-owned assets in game repos | core | 2 | 2.5 | — |
| [LV3](tickets/LV3.md) #3104 | Revive the Emscripten shim (#2703) on current main | core | 2 | 1.0 | — |
| [LV4](tickets/LV4.md) #3105 | One boot path for external shims (bootExternalGame) and one binding skeleton | core | 2 | 1.5 | LV3 |
| [LV5](tickets/LV5.md) #3106 | Shared web-runtime helpers extracted from shim-mgba and shim-jsloop | core | 3 | 2.0 | — |
| [LV6](tickets/LV6.md) #3107 | Prebuilt-runtime profile in shim-emscripten, loadable by the games-host frame | core | 4 | 4.5 | LV3, LV4, LV5 |
| [LV7](tickets/LV7.md) #3108 | LÖVE preset: pinned love.js 11.5, glue patches, game.love, Lua boot layer | core | 3 | 3.5 | LV6 |
| [LV8](tickets/LV8.md) #3109 | LÖVE conformance fixture (CC0) in gm-verify | core | 3 | 2.0 | LV7 |
| [LV9](tickets/LV9.md) #3110 | Touch text entry for Emscripten games | core | 2 | 1.5 | LV7 |
| [LV10](tickets/LV10.md) #3111 | OGM overlay folder in a root-registered fork | core | 3 | 4.0 | LV2 |
| [PM1a](tickets/PM.md) | Game data: manifest, credits, rights, lock, catalogue card | game (private) | 2 | 1.0 | LV1, LV2, LV10 |
| [PM1b](tickets/PM.md) | Adapter scaffold on the LÖVE preset | game (private) | 1 | 0.5 | PM1a, LV7 |
| [PM2](tickets/PM.md) | Adapter config: saves, input map, host touch layout, hide own stick | game (private) | 2 | 1.5 | PM1b |
| [PM3](tickets/PM.md) | Upstream-candidate fixes as labelled patches | game (private) | 1 | 0.5 | PM1b |
| [PM4](tickets/PM.md) | Conformance and journeys on the real game in CI | game (private) | 2 | 1.5 | PM2, PM3, LV8 |
| [PM5](tickets/PM.md) | **Capstone: private draft live, cloud save on two devices, iPhone QA** | game (private) | 3 | 2.0 | PM4, LV9, #2698 |
| [PM6](tickets/PM.md) | Upstream PR to the original repo after PM5 | game (private) | 1 | 0.5 | PM5 |

Total **31 agent-days** (23.5 core + 7.5 game, ±40%), excluding #2698 (already queued for Loki) and Kevin's device QA.

## Waves

| Wave | Ready together | Wait reason |
|---|---|---|
| 1 | LV1, LV2, LV3, LV5 | — |
| 2 | LV4, LV10 | dependency |
| 3 | LV6, PM1a | dependency |
| 4 | LV7 | dependency |
| 5 | LV8, LV9, PM1b | dependency |
| 6 | PM2, PM3 | dependency |
| 7 | PM4 | dependency |
| 8 | PM5 | dependency + external gate #2698 + Kevin device |
| 9 | PM6 | Kevin approval |

The widest wave is 4, so two or three agents keep the critical path busy; more agents would wait on dependencies, not
capacity.

**Critical path:** LV3 → LV4 → LV6 → LV7 → PM1b → PM2 → PM4 → PM5 = **16 agent-days**, about **3½ calendar weeks**.

**Conflicts:** LV5 owns `shim-core/web/` and `shim-core/stage-patch.ts`, LV4 owns `shim-core/external.ts` and the template's `main.ts`, LV3 owns `shim-emscripten/`; LV6 follows all three. LV2 and LV10 both touch `packages/game-repo-template/src/repo.ts` (serialized). **#2699 is open and `agent:queued`; it rewrites `shim-mgba` and would collide with LV5.** Hold #2699 until LV5 and LV6 land, so Loki's mGBA adapter is built on the shared profile (OQ-2).

## How this serves House of Loki

| Ticket | What Loki gets |
|---|---|
| LV5 | shim-mgba's first-frame, viewport and glue-patch code becomes the shared implementation; Loki drops its local copies when it moves to the packaged shim |
| LV4 | one boot path (`bootExternalGame`) for every packaged shim, which #2699 uses for mGBA |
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
