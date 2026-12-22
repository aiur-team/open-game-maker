# Bake-off: game UI from a code design source (#2061)

Which worker and skill set copies a game UI design best. The six arms were filed after the build-verification
prerequisite passed. As of 2026-12-14, the two Claude arms have reported scores and the four Codex arms have no reported
runs; there is no winner until the complete evidence is comparable.

## Fixed inputs

- Screen: Blobs pause, `games/blobs/design/glass-grove/pause.html` (390×844 portrait, listed in `screens.json`).
- Base: open-games `03ac1774f7c760a76a756cad87a8b0e1604a178e`, pinned when the six arms were filed. Do not rebase
  an arm onto later main for this comparison.
- Viewport 390×844, the artboard's shared local assets, the same ticket text and labels for every arm (so the
  label-inlined skills such as gm-core load in every arm; the table lists only the skills that vary).
- Each arm on its own open-games branch, never merged.

## Arms

Each arm works blind to the others: do not read another arm's branch, PR, score or workpad before all arms finish.

| Arm | Worker | Skills |
|---|---|---|
| [1a](https://github.com/its-everdred/open-games/issues/1501) | Codex medium | gm-design-implement, gm-design-loop, impeccable, gm-ui-hud, gm-verify |
| [1b](https://github.com/its-everdred/open-games/issues/1502) | Codex medium | 1a + ce-design-iterator + frontend-design |
| [2a](https://github.com/its-everdred/open-games/issues/1503) | Codex high | as 1a |
| [2b](https://github.com/its-everdred/open-games/issues/1504) | Codex high | as 1b |
| [3a](https://github.com/its-everdred/open-games/issues/1505) | Claude (`model:claude`) | as 1a |
| [3b](https://github.com/its-everdred/open-games/issues/1506) | Claude (`model:claude`) | as 1b |

## Score

Per arm: an arm record ([gm-bake-off](../../skills/gm-bake-off/SKILL.md): model, labelled tools, time, tokens, cost)
with its `gm design parity` result (per-part deltas, SSIM) in the trade-off line; one side-by-side card of all six
arms from `gm bakeoff table` under `assets-local/review/`. Use the scored commit and its matching artifacts, not a later PR head, and compare the
portrait frame under the same scorer and capture conditions. Record missing costs and capture limits rather than
ranking incomplete or incomparable runs. The winner becomes the capability-matrix row and the `role:design` mapping
in the open-games `.aiur/config`.

The reported Claude scores precede later merges into those arm branches. Their reports also note a blocked design font
and live-frame/backdrop capture differences. Preserve the original artifacts and verify the scorer conditions and
complete run costs before comparing them with the remaining arms.

Claude arm costs, from the first response to the scored commit, subagents included, summed from the NUC session
records (one count per message id). Both used `claude-opus-5-5` and `claude-sonnet-5-5`; elapsed time includes idle
time between turns.

| Arm | Scored commit | Elapsed | Input | Output | Cache read | Cache write |
|---|---|---:|---:|---:|---:|---:|
| 3a | `804d747d` | 3h27m | 668 | 152,565 | 29,112,072 | 707,532 |
| 3b | `03428e24` | 3h32m | 776 | 161,903 | 33,457,394 | 981,678 |

Current `gm design parity` rejects `pause` as a game target because the host owns that screen. On the NUC, identify and
pin an isolated scorer that accepts the historical target; verify its conditions against the existing Claude reports,
or re-score their original commits with the same compatible scorer used for the other arms. Do not change the host-screen
guard on main for this experiment. Core commit `624021c26ef5465353ebd180c9ba4f1602117abd` includes the #2123
build-verification fix and predates that guard; it is a candidate, not a verified match for the original NUC toolchain.

## Setup and remaining work

- Done: the `pause` target and `pause.html` source in `decisions.json` (og#1470), `data-part` labels on `pause.html`
  (og#1471), and parity reading the shell's pause menu parts (#2092; og#1472 closed for it). The base above has both
  open-games changes.
- Done: `ce-design-iterator` and `frontend-design` are in the worker skill root (#2080).
- Done: the arm-(b) skills are mapped in the open-games `.aiur/config` (`bakeoff:arm-b`).
- Done: the build-verification prerequisite passed on a real Blobs PR, and the Executor filed the six arms above on
  the pinned base.
- Remaining: run the four Codex arms, collect complete evidence for all six, and perform the comparison. The current
  game no longer declares a game-owned pause target; the bake-off uses the historical pinned source and does not
  restore that target on main.
