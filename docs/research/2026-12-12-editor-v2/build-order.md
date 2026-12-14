# Editor v2: implementation build order

Date: 2026-12-14. Ticket: core #2871. Requirements: [brainstorm.md](brainstorm.md). Design: canvas page "Editor v2",
export `docs/design/ux-canvas/` on `main` (version 1797138793-33e7), verdicts in `docs/design/ux-canvas/signoff.md`.

Where the canvas and the brainstorm differ, the canvas wins: it carries Kevin's later notes.

| Changed after the brainstorm | Now                                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Sound                        | A standard top-level category in every game, with Music and Effects; slots grouped by where they play; +/− lists |
| Blobs VS Blocks              | No Stage category: the nav is Rules and Sound                                                                    |
| The House of Loki            | Arena (enemy or boss, health, damage, speed, how many, Test) before Tuning                                       |
| RestoreBound                 | Has Arena, Map and Sound tiles (lower priority)                                                                  |
| Settings                     | No "Placement"; Quick spawn, Floor shown, Scenes and How often are sliders                                       |
| Drag from catalogue          | The held item has no card behind it and plays its idle clip if it has one                                        |

## Tickets

All are filed with `needs-triage` and `agent:parked`; none dispatches until the operator releases it. Dependencies are
written in each ticket body, not yet as GitHub dependency links.

| Id       | Ticket                                                         | Waits on                 | Wave |
| -------- | -------------------------------------------------------------- | ------------------------ | ---- |
| E1 #3012 | Manifest: per-game editor category declarations                | —                        | 1    |
| E2 #3013 | Editor shell: nav slots, category tiles, collapse, pinned chat | E1                       | 2    |
| E3 #3015 | Standard tool nav: Select, Hand, Trash, Edit                   | E2                       | 3    |
| E4 #3016 | Catalogue drawer with drag-and-drop placement                  | E2                       | 3    |
| E5 #3017 | Per-category Settings and entity properties                    | E2                       | 3    |
| E6 #3018 | Sound category: Music and Effects slots                        | E2                       | 3    |
| E7 #3019 | Arena test panel for enemies and bosses                        | E2                       | 3    |
| E8 #3020 | Map scenes into the dungeon pool                               | E4, E5, open-games #1800 | 4    |
| G1 #3021 | open-games: the five games declare their categories            | E1                       | 2–3  |

Critical path: E1 → E2 → E4 → E8.

## Rules for every ticket

- Build from the named artboards with the shared glass components; match them at phone portrait, phone landscape and
  desktop (preference `approved-design-parity`).
- No compatibility layer for the old `editorPanels` or v1 chrome (preference `no-backwards-compat`). The last ticket to
  stop using a v1 piece deletes it.
- Do not grow a file that is already over 500 lines (`GameScreen.tsx`, `arena.tsx`, `session.ts`, `frame.ts`,
  `GizmoOverlay.tsx`): put new code in new modules.
- At most three navs: top, left, and one of bottom or right.

## Design status

Verdicts are in `signoff.md`. Still open, none of them a rejection:

- `V2CellarArena`, `V2CellarArenaLandscape`: no verdict (the desktop version is approved).
- `V2PlaceDrop`, `V2PlaceEdit`, `V2SceneSettings`, `V2SettingsArena`, `V2SettingsMap`, `V2SettingsArenaLandscape`,
  `V2LokiTuningDesktop`: approved with a note in r12, changed by r13, not yet looked at again.

## Ideas carried from the closed v1 stack (Kevin, 2026-12-14)

- One combined scene and asset strip, not separate panels (PR #2543): E4.
- The chat composer is always mounted in the editor (PR #2543): E2.
- Resources filtered by what you are editing (PR #2561): E2.
