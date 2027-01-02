## Progress
Report with this one command, in the ticket's checkout: `gm work progress <percent> "<step>"`. It replaces aiur's `report_progress` event, which workers started here do not have.
1. Now, before anything else: `gm work progress 5 "read the ticket"`.
2. Each time a workpad step is done, tick its box and report once, for example `gm work progress 40 "first build runs"`. Untested is at most 50, in review at most 80, 100 only when live.

The player can jump again once in the air.

## Scope
- included: jump buffer, coyote time
- excluded: wall jump

## Acceptance
- `gm test` is green

## Creator review track
Before posting the mock, commit a unique track at `games/<game>/review/tracks/<track>.json` on this ticket branch.
Use the current issue number as the first phase ticket; use art for screens, sound for audio, and gameplay for mechanics.
and define ordered `mock`, `prototype`, `build`, and `polish` phases with a template for each.
Push the branch, then submit each round with `gm review post` against the commit containing that track.

Blocked by #41

## Load skills
- gm-core
- gm-verify
- gm-game-feel

<!-- gm-job:j_01JBQ5X7 gm-ticket:t1 gm-sig:e9a8a26b2983caa5a8b1d8eaaed719e217824a0f56c568cf4656830784516df6 -->
