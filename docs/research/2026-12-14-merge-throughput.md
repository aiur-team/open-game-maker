# Core merge throughput (2026-12-14)

Kevin 12-14: "hold off on picking up new work until we've cleared the PR queue … prioritize getting work merged in quickly and unblock any issues, and optimize the merge." This is the merge-unblock lane's measurement of where core PR time goes, with a proposal. Data: every `ci` workflow run created 2026-12-13 22:00Z to 2026-12-14 22:00Z (148 runs), job timings from 25 completed runs, and one full `browser tests (gm-cli)` log.

## What the last 24 hours looked like

| | count |
|---|---|
| `ci` runs started | 148 |
| PR runs green | **1** |
| main push runs green | **0** (last green main `ci`: 1c5eac6af, 2026-12-12 23:12Z) |
| runs cancelled | 62 (25 of them after 10+ minutes of work; ~700 runner-wall-minutes) |
| runs failed | 78 |
| median wall time of a finished run | 31.5 min (p90 49 min) |
| longest wait from push to `required` | 73 min (main run 49385626259: 42.6 min queued for runners, then 30 min of tests) |

PRs were merging anyway: #3006, #2908, #2905 and #2994 merged between 21:48Z and 22:05Z with `required` red (workspace failed on the size line below). The ruleset (26376924) lets the admin role bypass at merge time, and that path is being used. So the queue did move, but every merge since 12-12 landed without a green gate, and that is how main stayed red.

## Where the time goes

### 1. Main red hides everything (the biggest cost)
Main has failed `ci` on every push for two days. Each red cause had a fix in turn (#2988 on 12-14 fixed seven), but a new one landed behind it: at 21:30Z `workspace / Source size gate` failed on `ExecutorThread.test.tsx:81 describe('executor thread') has 456 lines (maximum 455)`. A main failure is inherited by every PR, and `required` can never go green. PR #3024 (issue #3022) fixes this one.
- Every PR run in this window failed or was cancelled. Most failures were main's, not the PR's.
- `gh run rerun` re-tests the **same merge commit** (`GITHUB_SHA` is fixed when the run is created), so reruns after a main fix test the old main and fail again. 5 reruns in the window, plus more queued at 21:58Z, were all doomed. A PR picks up a main fix only from a new `synchronize` (push, or merging main into the branch) or a close and reopen.

### 2. No fail-fast: a 30-second gate failure still burns four runners for 30 minutes
`workspace` fails in about 0.5 min when a gate trips (source size, prettier, lint), but the four `browser` shards don't depend on it and run to the end: gm-cli 30 min, web 5–31 min, packages 13 min. Each doomed run holds about 4 × 20 = 80 runner-minutes. Those minutes come out of the same concurrency pool the fix PR needs.

### 3. Runner concurrency is the queue
Hosted runners allow about 20 concurrent jobs, and one `ci` run is 11 jobs: changes, PR body, parity, workspace, 4 browser shards, ops, voice host, handheld, plus required. Two or three runs fill the pool. The rest queue: job queue waits of 8–16 min were normal at 21:00–22:00Z, and 42 min at the worst. `voice host` and `handheld runtime` skip their work with step-level `if`, but each still takes a runner slot and queues for up to 10 min before finishing in 6 s.

### 4. `browser tests (gm-cli)` is the critical path at 30.5 min median (max 38.5)
It runs its 21 files serially (`fileParallelism: false`). Three files take 21 of the 30 minutes:

| file | tests | time |
|---|---|---|
| qa-health-check.browser.test.ts | 33 | 620 s |
| play-area.browser.test.ts | 3 | 340 s |
| image-distortion.browser.test.ts | 1 | 298 s |
| parity-app.browser.test.ts | 26 | 84 s |
| qa-phone-performance.browser.test.ts | 4 | 61 s |
| everything else (16 files) | | < 40 s each |

`play-area` and `image-distortion` each drive a full `gm check` capture end to end for a fixture, so one or three tests take 5–6 minutes. On top of that, each of the five heavy jobs rebuilds the whole workspace (`pnpm -r run build`, about 2.5 min).

### 5. Every browser-relevant PR runs every browser suite
`changes.outputs.browser` is one boolean. A web-only or docs-plus-web PR runs the gm-cli suite (30 min) even when nothing gm-cli depends on changed.

### 6. Cancellations from pushes
50 PR runs were cancelled by a newer push to the same PR (`cancel-in-progress` per PR, which is correct). Workers that push several small commits in a row restart the 30-minute clock each time, so #2937, #2555 and #2583 started six runs each in 24 h. Main pushes don't cancel a running main run, but GitHub keeps only one *pending* run per group, so the four main runs queued at 21:22Z were cancelled as superseded. That part is fine: the newest main is the one worth testing.

## Proposal (in order of payoff)

1. **Fail fast on gates.** Split a `gates` job out of `workspace`: install, source size, prettier, lint, check-ignore, host names, UI library gate. It takes about 1.5 min. Make `browser`, `ops` and the rest of `workspace` `needs: gates`. A gate failure then costs 1 runner for 1.5 min instead of 4–5 runners for 30 min. On green runs it adds about 1 min of latency, which is less than today's queue wait.
2. **Shard gm-cli browser tests three ways by weight**, with qa-health-check alone, play-area + image-distortion, and the rest (`vitest --shard` puts the heavy files together, so use explicit include lists). Critical path 30 → about 11 min. Then look at why `play-area` (3 tests) and `image-distortion` (1 test) take 5–6 min each. They likely wait on a full capture budget that a fixture doesn't need.
3. **Run only affected browser suites.** Compute the affected workspace packages in `changes` (`pnpm --filter "...[$BASE]" list --json`) and skip a browser shard at **job level** when none of its packages, or their dependencies, changed. Do the same at job level for `voice host` and `handheld runtime` so they stop taking runner slots. On main pushes keep running everything.
4. **Build once.** Build the workspace in one job and pass `dist/` to the shards as an artifact (or use a pnpm/turbo cache keyed on the lockfile and sources). This saves about 2.5 min × 5 runners per run.
5. **Main red is P0 and gets the runners.** When a main `ci` run fails, the merge lane opens the fix PR at once and cancels queued PR runs that can only fail on main's error. That freed the pool for #3024 today; it should be a script, not a judgment call. After the fix merges, sync PRs with main (merge main and push, or close and reopen). Never `gh run rerun` for this.
6. **Stop merging on red.** The admin bypass lets red PRs in, and that keeps main red. Once 1–3 bring a green run under 15 minutes, drop the admin bypass from ruleset 26376924, or keep it only for a named main-red fix PR.

Expected effect of 1–4: a green PR run goes from about 31 min (plus 10–40 min of queue) to about 12–14 min, and a doomed run from about 80 to about 2 runner-minutes. About four runs then fit in the pool instead of two.

## Tickets
- #3022 / PR #3024: main red, ExecutorThread describe block one line over its allowance.
- #3025: gates fail fast before the browser shards; voice and handheld skipped at job level (proposal 1).
- #3026: gm-cli browser tests in three weighted shards; cut play-area and image-distortion (proposal 2).
- #3027: affected-only browser suites and build once (proposals 3 and 4).
