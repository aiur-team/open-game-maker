# Merge throughput: week review and handoff (2026-12-09 → 2026-12-16)

For the agent that will fix how Open Game Maker (OGM) lands work. You can read the two GitHub repos, their PRs and their Actions history. You cannot see the machines that run the agents and the games CI, so everything from those machines is summarised, quoted or tabulated here, and the CSVs in [`data/`](data/) hold the per-PR and per-run rows. The scripts in [`scripts/`](scripts/) rebuild the GitHub-side tables from the API (see [Rerun](#rerun)).

Kevin's account of the week: PRs were produced quickly but not merged; the merge queues grew; new tickets started from a main that fell further and further behind; that caused more conflicts, which slowed the queue further. The data supports that loop, with one correction: **branches did not start stale. They went stale while they waited.** Workers branched from a main that was a median 1 merge old. By merge time the median core PR had watched main move 10 times (p90 92) and needed its own merge-from-main commits. Time open is what made the conflicts.

Window: 2026-12-09 00:00Z to 2026-12-16 16:00Z (7.7 days). "Core" is `its-everdred/open-game-maker`, "games" is `its-everdred/open-games`. Times are UTC.

Earlier studies cover 12-08 → 12-15 in more depth on CI and runner capacity; read them as companions, this document does not repeat their tables:
- [OGM merge bottleneck report, 12-15](https://github.com/its-everdred/open-game-maker/blob/research/docs/research/2026-12-15-aiur-improvements/ogm-merge-bottleneck-report.md) (main red 91.6 of 168 h; hosted runner queueing; batch-lander model; the aiur feature inventory)
- [Core merge throughput, 12-14](https://github.com/its-everdred/open-game-maker/blob/research/docs/research/2026-12-14-merge-throughput.md) (CI job timings, fail-fast, shard proposal; most of it has since landed)
- [aiur merge features on the second machine, 12-15](https://github.com/its-everdred/open-game-maker/blob/research/docs/research/2026-12-15-aiur-improvements/aiur-merge-inventory-pc.md)

## Contents

1. [Top causes](#1-top-causes)
2. [How work lands today](#2-how-work-lands-today)
3. [What happened, day by day](#3-what-happened-day-by-day)
4. [Measurements](#4-measurements)
5. [Root-cause analysis](#5-root-cause-analysis)
6. [Evidence and hypothesis](#6-evidence-and-hypothesis)
7. [Constraints the fix must respect](#7-constraints-the-fix-must-respect)
8. [Levers that exist today](#8-levers-that-exist-today)
9. [Open questions](#9-open-questions)
- [Follow-ups for the solver](#follow-ups-for-the-solver)
10. [Data appendix](#10-data-appendix)

## 1. Top causes

Ranked by how much merge time they explain. Numbers are for the window unless stated.

| # | Cause | Key numbers |
|---|---|---|
| 1 | **Arrivals outran landing, and nothing bounded work in progress.** On 12-12 the fleet opened 169 core PRs (115 aiur workers, 45 cloud agents, 9 design) while 82 merged. The open core queue went from 15 to 128 in 24 h. A freeze rule existed only as a human instruction (12-14/12-15), applied after the pile-up. | Core opened 563, merged 514, closed unmerged 44. Peak open 128 (121 non-draft) at 12-13 00Z. Open→merge p50 rose from ~1–1.6 h (12-09..11) to 19.9 h (12-13) and 31.5 h (12-14). |
| 2 | **Time open, not a stale start, made branches stale and conflicting.** Main moved ~10 merges/hour at peak. Latency and rework rise together by bucket of "main merges while the PR was open". | Behind main at open: p50 1, p90 7. Main merges while open: p50 10, p90 92. PRs open through 0–5 main merges: 10 % carried a merge-from-main commit, p50 open→merge 0.9 h. Through 100+: 84 % did, 13 pushes p50, 45.9 h. 920 merge-from-main commits on core branches (565 on merged, 355 on PRs later closed unmerged). |
| 3 | **Main was red for most of the drain, and green PRs kept landing untested together.** The ruleset is non-strict and there is no merge queue, so a PR merges on a `required` result computed against an older main. Two green PRs that interact make main red; every PR then inherits the failure. Admin bypass merges added more until 12-15 04:04Z. | Main red 102.8 of 184 h in the window (56 %), 49 red spells. Longest: 41.3 h (12-13 08:07Z → 12-15 01:26Z), 12.7 h (12-12). 30 of 49 spells lasted under 1 h and alternated with green, almost all on `browser tests (web 1/2)` (33 spells) or `web 2/2` (9): flake-like. |
| 4 | **CI is long, flaky and re-run per push, and every conflict fix is a new push.** Each merge-from-main push starts a fresh 11+ job run; pushes during a run cancel it. | 2,404 `ci` runs (1,892 PR, 512 main push). PR runs: 503 green, 374 failed, 1,004 cancelled. Green PR runs took p50 45–53 min (12-09/10) and 233–362 min (12-12/13) from creation to done. Merged core PRs: 1,675 runs between open and merge (p90 7 per PR), 886 cancelled, 205 reruns. 315 heads ran CI more than once (326 extra runs). |
| 5 | **Several landers with no single owner, each with its own rules.** Core: a 5-min ship-on-green timer, a 3-min automerge loop, the second machine's drain (admin merges until 12-15), Claude conflict-resolver agents, agents merging by hand. Games: one serial host lock (og-batch) that also carries core bumps and, until 12-02, publishing. Batches tested together but landed one by one, so GitHub refused 39 of them after an earlier member moved main. | Second-machine drain: 178 send-backs (90 conflicts, 48 red alone, 39 "passed the batch, GitHub refused the merge after main moved"). Games: 123 og-batch runs, 83 % with one PR (mean 1.33), 129 merges, lock held p50 10.8 min (max 89), whole run with publish p50 22 min (max 196). Ship-on-green today: 211 refused attempts on 21 PRs (a bug, §4.7). |

Downstream symptom, not a cause of slow merges but a cost of the same design: games release gates run only at publish, after merge. 12-14..16: Blobs failed to publish 106 times, Goblin Cellar 72, on findings games CI never runs (asset rights tier, personal-information and secret scans, release-note classification). See §4.9.

## 2. How work lands today

### 2.1 Who opens PRs

| Source | Core branch prefix | Merged in window | Notes |
|---|---|---|---|
| aiur daemon workers (Codex, some Claude) on the games host | `aiur/<ticket>` | 324 | Daemon dispatch was globally paused from 12-09 and the daemons were stopped 12-15 ~12:15Z. Since 12-15 a host script (`fleet-tick.py`, every 10 min, max 3 running) launches Codex workers on `aiur/<ticket>` branches. |
| Cloud agents (Codex Cloud) | `aiur/<ticket>-cloud`, `cloud/…` | 45 + 46 | Branch from GitHub main at start. `-cloud` PRs had the longest open→merge p50 (11.4 h). |
| Second machine (its own aiur daemon + Codex workers) | `pc/…` | 48 | Owns `pc:*` tickets and merged its own PRs, including through the drain below. |
| Executor / Claude agents | `exec/`, `design/`, `fix/`, others | ~45 | Includes conflict-resolver pushes onto others' branches. |

Games: almost all PRs are `aiur/<ticket>`; 39 are `executor/core-bump` (core-bump PRs, §4.8).

### 2.2 Core (`open-game-maker`, public)

- **Ruleset 26376924 on `main`**: PR required, status check `required` required, `strict_required_status_checks_policy: false` (no up-to-date requirement), no approvals, bypass list empty since 2026-12-15 04:04Z (before that an admin role could bypass, and was used). Personal-account repo: GitHub's merge queue is not available. Auto-merge is disabled ("Auto merge is not allowed for this repository" on arm attempts).
- **Workflow `ci`** ([.github/workflows/ci.yml](../../../.github/workflows/ci.yml)): triggers `pull_request` (`opened, synchronize, reopened, ready_for_review`; deliberately not `edited`), `push` to main, `merge_group` (unused). Concurrency group `ci-<pr number>` with cancel-in-progress for PRs; main pushes share one group without cancel-in-progress, so GitHub keeps one pending main run and cancels older pending ones. Jobs: `detect changes` → `gates` (fail-fast lint/size/format) → `build` (once, artifact) → `workspace` (60 min cap), `browser tests` matrix from [.github/browser-shards.json](../../../.github/browser-shards.json) (web 1/2, web 2/2, gm-cli 1/3 `qa-health-check`, gm-cli 2/3 `play-area` + `image-distortion`, gm-cli 3/3 the other 20 files, packages; only shards the diff can affect), `ops shell tests`, `Open Games typecheck`, `voice host` and `handheld runtime` (job-level skip), `PR body check` (Related-work validation on the current body), advisory `App design parity`. `required` aggregates them.
- **A PR's `required` result is computed on GitHub's test merge of the head with main at the time the run started.** Nothing re-runs it when main moves, and the ruleset does not ask for it. A `gh run rerun` re-tests the same old merge commit; only a push, a close/reopen or `ready_for_review` gives a new merge.
- **Landers** (all merge with `gh pr merge --merge`, a merge commit; none uses `--admin` since 12-15):
  - `executor/ship-on-green.sh`, a 5-minute timer: every open non-draft `MERGEABLE` PR without a `hold*` label whose ticket is not owned by the second machine; reads `check-runs?check_name=required` on the head and merges with `--match-head-commit` when `.check_runs[0].conclusion == success`.
  - `executor/automerge.sh`, a 3-minute loop: `aiur/*` and `gc/*` PRs whose rollup `required` is SUCCESS; skips `hold-for-look`, showcase paths, second-machine tickets, and added lines matching host-name/token patterns.
  - The second machine's drain (12-12 23:54Z → 12-15): greedy batches of up to ~12 PRs tested on its own hardware (four slots), bisect on red, then each member merged separately with `gh pr merge --admin --match-head-commit`; no hosted verdict on the combined tree. Stopped when the bypass was removed.
  - Claude conflict-resolver agents (12-13 → 12-15): claim a conflicting PR, merge main in, typecheck/lint the touched packages, push, and put it at the front of the drain. 125 claims (121 core, 4 games): 109 pushed, 14 skipped, 2 closed; 31 of the pushed PRs came back red from the drain.
  - `executor/core-batch.sh` → `ops/executor/core-batch.ts` (on main): a batch lander (pinned heads on pinned main, local preflight with bisect, synthetic PR for hosted `required`, then a leased fast-forward). Built, never activated: the ruleset refuses the direct fast-forward, and it has no normal PR-merge fallback (12-15 pilot).
- **aiur's own features** (main watch with `dispatch_fixer`, build queues with `start_on`, `overlap_hot_paths`, local merge queue) are described in the 12-15 inventory. Relevant here: no open-PR cap or open-PR overlap admission exists yet ([aiur-team/aiur#9049](https://github.com/aiur-team/aiur/issues/9049)); the local merge queue cannot coexist with a hosted required check; `main_watch` treats "no verdict yet" as green.

### 2.3 Games (`open-games`, private)

- Hosted Actions `ci` is `disabled_manually` (private-repo billing). The real gate is local CI on the games host.
- **`executor/host-steps.sh`** (a service, every 2 min): lists open PRs; sends conflicting ones back to their worker once per head ("merge origin/main… push, mark ready"); skips drafts, held tickets and `executor/core-bump`; puts every ready PR at an untested head into one `og-batch.sh` run in the background, unless a batch is still merging.
- **`executor/og-batch.sh <pr@sha@branch>…`** holds one host lock (`.og-merge.lock`) from start until its merges finish:
  1. fetch main and PR heads; a moved head drops out (exit 5); merge the PRs in order onto a worktree of main; conflicts with main → rework (exit 4); conflict only with an earlier batch member → next batch (exit 2); review media committed under `games/*/review/` → refused (exit 1).
  2. `og-local-ci.sh` once on the combined tree for the union of affected games (install, typecheck, tests, production build, boot gate, design parity, one game at a time).
  3. red → bisect in halves, 2 sets in parallel (1 when 1-min load > 60); only a PR red on its own is reworked with its failing lines; exit 2/137/143 or network patterns rework nobody.
  4. merge the green set in order with `--match-head-commit`; a later green set merges only if it touches different games and no shared files; release the lock; publish each touched game once (`og-publish.sh`, up to two in parallel, three tries on network errors).
- **`executor/og-merge.sh <pr>`**: the single-PR path (same lock, `og-local-ci.sh`, merge on green, publish). Core bumps use it.
- **Core bumps** (`auto-update.sh` `bump_open_games`, triggered by `executor/.core-bump-request`, which `core-bump-auto.py` writes when a merged core PR changes a vendored package that an open games ticket waits on): builds core tarballs into `vendor/`, updates `vendor/core.json` and `pnpm-lock.yaml`, pushes `executor/core-bump`, runs `og-merge.sh` on it (every affected game). `bump-rerun.sh` re-runs a red bump with `update-branch` once games main moves. Deferred while any og-merge/og-batch holds the lock. The whole auto-update loop has been stopped since 12-15 ~12:15Z (Kevin's hold).
- **Publish gates run only after merge**: `og-publish.sh` → `gm publish` checks asset rights tiers, scans for personal information, secrets and high-entropy strings, needs release notes classifying each change, and rejects disallowed file types. None of these run in `og-local-ci.sh`.

### 2.4 Freeze rule (policy, not code)

- 12-13 00:00Z, Kevin: "let's get through the backlog of finished work so new work isn't outdated. no new tickets except for bug fixes that speed up this process".
- 12-14, Kevin: "too many PRs cause new work to fall behind, building off very outdated main and causing a ton of conflicts. please please prio merging ASAP. only pick up new tickets if you can confirm it wont cause a conflict from existing PRs" and "hold off on picking up new work until we've cleared the PR queue … optimize the merge". Every build queue on both daemons was held by hand.
- 12-15, the written rule: **no new tickets while main is red, more than 12 non-draft PRs are open, or more than 3 conflict with main; drain (rebase, fix, merge on green), then release queues in priority order.** It is enforced by agents reading their brief and by a manual `freeze-on` flag file that `fleet-tick.py` honours. No script measures the three conditions or sets the flag.

## 3. What happened, day by day

| Day | Core opened / merged / closed unmerged / open at end | Games opened / merged / open at end | What happened |
|---|---|---|---|
| 12-09 | 53 / 46 / 3 / 17 | 38 / 42 / 18 | aiur daemon dispatch globally paused; Codex workers launched by scripts. Core main red on web browser shards from ~15:40Z. |
| 12-10 | 94 / 86 / 3 / 22 | 56 / 59 / 15 | Highest merge day. Main red most of the day (11.6 red hours in short spells, web 1/2 shard). 11 core bumps on games. |
| 12-11 | 102 / 79 / 2 / 43 | 56 / 51 / 20 | Arrivals pass merges; queue doubles. |
| 12-12 | **169** / 82 / 2 / **128** | 44 / 39 / 25 | Burst: 115 `aiur/` + 45 `-cloud` + 9 `design/` PRs (several stacked: handheld PRs with 220–650 files each). Ship-on-green merges 54. Drain starts 23:54Z on the second machine. |
| 12-13 | 6 / 78 / 2 / 54 | 6 / 20 / 11 | Backlog freeze. Drain merges with `--admin` in waves; Codex paused (weekly budget), Claude agents resolve conflicts. Main red from 08:07Z for ~41 h. |
| 12-14 | 36 / 34 / **26** / 30 | 14 / 17 / 8 | Build queues held. Stale-work audit and the handheld direction change close 26 core PRs unmerged (some had 20–36 merge-from-main commits). Six PRs merged past a red `required`. Ship-on-green merges 1. Blobs and Goblin Cellar start failing every publish. |
| 12-15 | 63 / 68 / 5 / 20 | 16 / 19 / 3 | 04:04Z bypass removed from the ruleset. Main fixed ~06:26Z. The games-host aiur Codex workers had all failed since 00:47Z (thread-start timeout, 9.5 h). ~12:15Z Kevin holds the aiur daemons, auto-update (core bumps, stack deploys) and watchdogs. Freeze rule written. |
| 12-16 (to 16Z) | 40 / 41 / 1 / 18 | 13 / 12 / 4 | Script-launched workers (max 3 on the games host) plus the second machine. Queue small (≤ 8 non-draft). Ship-on-green refuses 211 merges of 21 PRs whose newest CI run is still going. |

## 4. Measurements

All from [`data/`](data/). "p50/p90" are percentiles over PRs or runs.

### 4.1 Flow and latency

| | Core | Games |
|---|---|---|
| Opened / merged / closed unmerged | 563 / 514 / 44 | 243 / 259 / 5 |
| Open now (16:00Z 12-16) | 18 | 4 |
| Open → merge, h (p50 / p90 / max) | 2.7 / 25.4 / 289 | 0.6 / 16.5 / 555 |
| Ready → merge, h (p50 / p90) | 2.0 / 21.5 | 0.35 / 2.3 |
| PRs that started as drafts | 286 of 563 | 114 of 243 |
| Pushes per merged PR (p50 / p90) | 2 / 11 | 2 / 6 |
| Files / lines changed per merged PR (p50 / p90) | 10 / 52 files; 384 / 3,411 lines | 9 / 23 files; 283 / … lines |

Per-day latency (core open→merge p50 / p90, h): 12-09 1.5 / 11.6 · 12-10 1.0 / 2.5 · 12-11 1.6 / 3.8 · 12-12 5.3 / 10.9 · 12-13 19.9 / 38.2 · 12-14 31.5 / 48.8 · 12-15 2.7 / 13.7 · 12-16 2.3 / 9.1. The PRs of the 12-12 burst merged at p50 9.6 h; 22 of 169 were closed unmerged. Full table: `data/daily_summary.csv`. Hourly open and non-draft counts: `data/open_queue_hourly.csv`.

Little's law check for 12-12 → 12-13: arrivals 175 in 48 h, merges 160, so ~15 net per day; with ~80 merges/day of capacity the queue of 128 needed about 1.6 days to drain *if nothing new arrived and main stayed green*. It took ~2.5 days because main was red for most of 12-13/12-14.

### 4.2 Staleness and conflicts

Fork point of a PR's first commit vs. main at the PR's creation ("behind at open"), and merge base vs. main at merge ("behind at merge"), counted in first-parent main merges (`scripts/analyze.py`, from git history):

| | Core | Games |
|---|---|---|
| Behind main at open (p50 / p90) | 1 / 7 | 1 / 7 |
| Behind main at merge (p50 / p90 / max) | 6 / 24 / 407 | 1 / 7 / 162 |
| Main merges while open (p50 / p90) | 10 / 92 | 2 / 25 |
| Merged PRs with ≥ 1 merge-from-main commit | 180 of 514 (35 %) | 69 of 259 |
| Merged PRs with a force push | 26 | 16 |
| Merged PRs with a host-logged conflict (drain send-back or og-batch "conflicts with main") | 61 | 7 |
| Merge-from-main commits on branches | 565 on merged PRs + 355 on PRs closed unmerged | — |

Dose-response (`data/staleness_buckets.csv`):

| Main merges while open | Core PRs | with merge-from-main | pushes p50 | open→merge p50 (h) |
|---|---|---|---|---|
| 0–5 | 123 | 10 % | 1 | 0.9 |
| 5–20 | 228 | 26 % | 2 | 2.0 |
| 20–50 | 79 | 49 % | 4 | 7.6 |
| 50–100 | 40 | 80 % | 7 | 21.2 |
| 100+ | 44 | 84 % | 13 | 45.9 |

Games shows the same shape (0–5: 190 PRs, 0.4 h; 100+: 12 PRs, 372 h). The relation is circular (a PR that waits longer sees more main merges), so read it as "every hour waiting costs conflict work", not as proof of direction. What breaks the circle is the "behind at open" row: workers did start from a fresh main. Stale *dispatch* was not the problem this week; the 12-15 report found 3 of 66 core tickets started one merge behind.

Conflict events in host logs: the second machine's drain sent PRs back 90 times for conflicts with main or with earlier batch members (55 distinct PRs) and 39 times because the batch passed but GitHub then refused the member's merge after earlier members moved main (34 PRs). The games og-batch logged 10 "conflicts with main" exits. GitHub keeps no history of `mergeable`, so conflict counts on PRs that no host process touched are a floor.

### 4.3 Conflict hotspots

Ranked by pairs of PRs open at the same time that touch the same file (`data/hotspots_core.csv`, `data/hotspots_games.csv`; PRs touching > 100 files only list their first 100).

Core, top 20:

| File | PRs | merged | concurrent pairs |
|---|---|---|---|
| `apps/web/src/routes/game/GameScreen.tsx` | 58 | 42 | 700 |
| `docs/design/ogm-glass/screens.md` | 49 | 36 | 652 |
| `apps/web/src/routes/game/GameScreen.test.tsx` | 48 | 34 | 602 |
| `docs/design/ogm-glass/components.md` | 58 | 46 | 595 |
| `apps/web/src/routes/admin/ui/catalogue.tsx` | 40 | 31 | 447 |
| `apps/web/src/features/editor/frame.ts` | 35 | 19 | 407 |
| `apps/web/src/features/editor/api.ts` | 34 | 17 | 389 |
| `packages/contracts/src/game.ts` | 35 | 23 | 377 |
| `packages/contracts/schemas/bridge.v1.json` | 38 | 24 | 311 |
| `apps/web/src/components/glass/index.ts` | 33 | 21 | 288 |
| `packages/contracts/src/bridge.ts` | 35 | 23 | 258 |
| `docs/reference/cli.md` | 48 | 44 | 233 |
| `apps/web/src/components/glass/glass.css` | 29 | 16 | 217 |
| `packages/contracts/src/index.ts` | 29 | 19 | 213 |
| `packages/contracts/schemas/game.v1.json` | 28 | 14 | 198 |
| `packages/host/src/frame.ts` | 28 | 23 | 188 |
| `packages/sdk/src/core/boot.ts` | 26 | 20 | 138 |
| `skills/gm-core/SKILL.md` | 40 | 37 | 137 |
| `packages/contracts/package.json` | 17 | 8 | 129 |
| `apps/web/src/components/glass/Glass.tsx` | 26 | 17 | 128 |

Games, top 10:

| File | PRs | merged | concurrent pairs |
|---|---|---|---|
| `games/dusk-helm/src/game.ts` | 21 | 21 | 108 |
| `games/dusk-helm/src/main.ts` | 17 | 17 | 66 |
| `games/dusk-helm/src/scenarios.ts` | 12 | 12 | 55 |
| `games/blobs/src/main.ts` | 29 | 27 | 52 |
| `games/dusk-helm/src/scenes/World.ts` | 11 | 11 | 37 |
| `games/dusk-helm/tests/slice-scenarios.test.ts` | 10 | 10 | 35 |
| `games/goblin-cellar/src/scene.ts` | 48 | 48 | 35 |
| `games/dusk-helm/assets.lock.json` | 10 | 10 | 26 |
| `games/goblin-cellar/src/game.ts` | 33 | 33 | 17 |
| `games/dusk-helm/src/features/arena/duel.ts` | 7 | 7 | 15 |

What the core list says:
- **One screen file and its test** (`GameScreen.tsx`, `GameScreen.test.tsx`: 58 and 48 PRs, 700 and 602 concurrent pairs). Play, edit, chat, voice, moderation and handheld work all edit it.
- **Design docs that every UI PR updates** (`docs/design/ogm-glass/screens.md`, `components.md`, `tokens.json`): documentation appended in the same PR as the code, so unrelated UI PRs collide on prose.
- **Shared contracts** (`packages/contracts/src/game.ts`, `bridge.ts`, `index.ts`, `schemas/*.json`, `package.json`): barrel exports and JSON schemas that every feature extends at the end of a list.
- **Generated or copied files**: `docs/reference/cli.md` (generated from the CLI; 48 PRs), `skills/gm-core/SKILL.md` + its template copy `packages/game-repo-template/templates/skills/gm-core/SKILL.md`, `templates/prompt.md.liquid` + `test/fixtures/prompt.expected.md`, `packages/gm-cli/preferences-worker.md` (each 27–40 PRs, always changed together: one edit means three conflicting files).
- Games conflicts concentrate per game (`dusk-helm/src/game.ts`, `main.ts`, `scenarios.ts`; `blobs/src/main.ts`; `goblin-cellar/src/scene.ts` with 48 PRs but few overlaps because they ran one after another). Core bumps touch `vendor/core.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml` in every bump (39 in the window); they stay open ~20 min, so they rarely overlap, but each one moves the files every other dependency-changing PR needs.

### 4.4 Core CI

`data/ci_runs_daily.csv`:

| Day | PR runs (green / failed / cancelled / reruns) | PR green run, created→done p50 / p90 (min) | Main push runs (green / failed / cancelled) | Main green run p50 (min) |
|---|---|---|---|---|
| 12-09 | 111 (51 / 18 / 42 / 11) | 45 / 93 | 46 (37 / 7 / 2) | 41 |
| 12-10 | 149 (99 / 11 / 39 / 25) | 53 / 88 | 86 (54 / 32 / 0) | 152 |
| 12-11 | 236 (80 / 31 / 125 / 47) | 80 / 161 | 79 (48 / 21 / 10) | 346 |
| 12-12 | **666** (113 / 51 / **502** / 43) | 233 / 410 | 78 (5 / 4 / 69) | 494 |
| 12-13 | 286 (12 / 129 / 145 / 34) | 362 / 419 | 78 (0 / 15 / 63) | none green |
| 12-14 | 134 (11 / 58 / 65 / 3) | 103 / 113 | 34 (0 / 20 / 14) | none green |
| 12-15 | 182 (68 / 56 / 58 / 30) | 49 / 73 | 67 (18 / 13 / 36) | 53 |
| 12-16 | 128 (69 / 20 / 28 / 22) | 49 / 74 | 44 (14 / 6 / 22) | 58 |

- Time from creation to completion of a green run is the critical path of every landing. It quadrupled under load because the hosted pool (~20 concurrent jobs) was full: one PR run is 10–14 jobs.
- Since 12-14/15 the workflow has fail-fast gates, one build job, affected-suite selection and split gm-cli shards; green runs are back to ~50 min created→done.
- Merged core PRs (`data/core_merged_ci.csv`): 1,675 runs between open and merge (p50 2, p90 7 per PR), 310 failed, 886 cancelled, 205 reruns.
- 315 PR heads had 2+ runs on the same sha (326 extra full runs).

### 4.5 Main health

`data/main_verdicts.csv` (newest completed push run decides; cancelled runs ignored):

- **Red 102.8 h of 184 h (56 %)**, in 49 spells. By day: 12-09 3.9 h, 12-10 11.6, 12-11 12.3, 12-12 17.8, 12-13 → 12-15 41.3 (one spell), 12-15 11.5, 12-16 4.3.
- **Two kinds of red.** (a) Five long spells (5.5, 4.0, 12.7, 41.3, 6.1 h) where a real defect sat on main and later merges stacked more on top (the 41.3 h spell started in `browser tests (gm-cli)`, then admin-tests, source-size gate and unit tests; see the 12-14 and 12-15 studies). (b) 30 spells under 1 h that flip red→green on the next push without a fix in between, nearly all `browser tests (web 1/2)` or `(web 2/2)`: a flaky shard on main. Each of these makes `main_watch` and humans react, and each PR that ran during it may fail for the same reason.
- 12-13 and 12-14 had **no green main run at all** (78 and 34 push runs; 63 and 14 cancelled as superseded). Main pushes are not cancelled in progress, but GitHub keeps one pending run per group, so at high merge rates most main pushes are never tested individually; a red result cannot be pinned to one merge without bisecting.
- Merges went on during red: admin-bypass merges on 12-12..15 (until 04:04Z 12-15) and ordinary merges of PRs whose own run had passed earlier.

### 4.6 Flaky and failing jobs

`data/failed_jobs.csv` counts failed jobs across all attempts of failed or re-run `ci` runs; `data/failing_specs.csv` reads check-run annotations for 150 of the 1,654 failed browser/workspace jobs, flake-like first.

| Job | Failed on PRs | of which the same sha also passed | Failed on main pushes |
|---|---|---|---|
| browser tests (web 1/2) | 401 | 65 | 86 |
| browser tests (web 2/2) | 302 | 29 | 55 |
| workspace | 296 | 17 | 44 |
| browser tests (gm-cli) (before the 3-way split) | 227 | 0 | 31 |
| browser tests (packages) | 172 | 7 | 23 |
| ops shell tests | 62 | 7 | 7 |
| PR body check | 16 | 6 | — |

- The web shards are the flakiest: they flip main red and green (above) and fail PR runs that pass on rerun.
- Annotated flake-like failures in `workspace`: `packages/gm-cli/src/commands/packs/index.ts:128` "catalog.json changed while the catalogue snapshot was being built" (7 of 7 flake-like: a race on a shared file), `services/api/test/catalog-waveforms.test.ts:203` timeout (4/4), `GameScreen.test.tsx:624` and `play-frame.testing.ts:52` "expected vi.fn() to be called" (2/2 each), `apps/web/e2e/thumbnail-scene.test.ts:266` timeout.
- **Gap (follow-up):** browser shard annotations name the job, not the spec; the spec and line are only in the job logs. The suspected specs (`multiplayer-pause.spec.ts:116`, `chat-bar.spec.ts:226`, games background, handheld keyboard, admin orb on phone) are therefore **not confirmed here**. To confirm, download logs of the 94 flake-like web-shard failures (`gh run view --log-failed --job <id>`; job ids are in the API) and count Playwright failure headers.

### 4.7 Landing step

- Once `required` is green on the final head, landing is quick: green→merge p50 1.6 min, p90 4.3 min over the 401 merged core PRs with a matching green run (`core_merged_ci.csv`). 113 merged PRs had no green run on their final head in the window: admin merges, runs older than the window, or merges by the drain.
- **ship-on-green reads the wrong check run.** It takes `.check_runs[0]` of `check-runs?check_name=required` on the head. When a head has two runs (for example after `ready_for_review` or a reopen), an older `required: success` can be first while the newer run is still going; GitHub's merge is then BLOCKED. On 12-16 it logged 211 refused merges for 21 PRs (one attempt every 5 min per PR). Harmless to main, but it burns API budget and hides real refusals; the PR merges only on the first sweep after the newer run passes.
- automerge (3 min) and ship-on-green (5 min) both sweep the same PRs; neither re-tests against current main; neither batches.
- Auto-merge arming is refused by repository settings, so every landing waits for a poll.

### 4.8 Games: batches, bumps, the lock

- **123 og-batch runs** (`data/og_batches.csv`): 102 (83 %) had one PR, mean 1.33; 129 PRs merged through them; outcomes per PR: 129 merged, 17 red on their own (reworked), 10 conflicts with main, 5 head moved, 2 retried; 4 refused for review media in the game folder. Bisects: 5 batches bisected; 19 of 130 CI sets red.
- **The lock**: held from batch start to the end of merging, p50 10.8 min, p90 21.5 min; the whole run including publishing p50 21.9 min, max 196 min. host-steps starts no new batch while one is still merging, so in effect games merge one batch at a time. Local CI ran at 1-minute load p50 60 (max 175) on a 12-thread host that also runs the agents and a game server; above 60 the bisect drops to one set at a time.
- **Why batches are singletons**: games PRs arrive a few an hour and host-steps takes everything ready every 2 minutes, so a batch rarely has company. The 12-15 report found 1.30 PRs per successful batch over 12-08..15.
- **Core bumps**: 39 bump PRs, open→merge p50 0.37 h, max 28.2 h (#1887, opened 12-13 03:09Z during the core red spell, merged 12-14 07:22Z). Up to 11 a day (12-10). Each bump runs every affected game's CI under the same lock, so game PRs wait behind it, and each moves `vendor/core.json` and `pnpm-lock.yaml`. `core_bump_daily.csv` has the auto-update log counts (bump started, merged, red, deferred).

### 4.9 Publish after merge (games)

`data/publishes_daily.csv`, `data/publish_fail_reasons.csv`. Failures by day (all games): 12-09 8, 12-10 21, 12-11 1, 12-12 10, 12-13 4, **12-14 72, 12-15 109, 12-16 74**. Leading reasons:
- Asset rights tier: `t3:blobs/sprites/select-goblin` (14 logged runs) and `t3:goblin-cellar/music/victory` (10): an asset whose licence tier forbids a public game, merged days earlier.
- Content scans: personal information in `games/blobs/qa/garbage-acceptance.md` and `docs/decisions.json`, high-entropy strings in `src/ui/lobby.ts`, a test, and `assets.lock.json`.
- Release notes: "Unclassified changes: pr:N … Add release notes with gm-release-version before publishing" (Dusk Helm, House of Loki, RestoreBound).
- Disallowed files in the game folder (review media), assets missing from `assets.lock.json`, transient API errors.

None of these is checked by games CI before merge, so the merge succeeds and every later publish of that game fails until someone fixes main. On 12-16 Kevin saw Blobs fail to publish five times in a row after merges.

## 5. Root-cause analysis

### 5.1 The loop Kevin described, with numbers

```
 more agents, faster PR creation (12-12: 169 core PRs, 2× the merge rate)
        │
        ▼
 open queue grows (15 → 128 in 24 h; no WIP cap; freeze applied by hand, after the fact)
        │
        ▼
 each PR waits longer → main moves under it (p50 10, p90 92 main merges while open)
        │
        ├─► text conflicts: 35 % of merged core PRs needed a merge-from-main commit; 920 such commits;
        │   drain send-backs for conflicts 90; resolvers re-did PRs that re-conflicted within minutes
        │
        └─► semantic conflicts: green-on-old-base PRs land together (non-strict ruleset, no queue)
                → main red (§4.5) → every PR's `required` fails → nothing can land on green
        │
        ▼
 every fix is a push → a new full CI run (11+ jobs) → runner queueing; pushes cancel runs in flight;
 flaky browser shards fail some of them (§4.6) → more reruns
        │
        ▼
 landing rate drops (12-13 merges were mostly admin merges; 12-14 ship-on-green merged 1)
        │
        └──► the queue grows further, and the cycle repeats
```

Where the loop is strongest:
- **Waiting, not starting, makes PRs stale.** Behind-at-open stayed at p50 1. The fix is to shorten the wait and to stop admitting work that will wait, not (only) to branch from a fresher main.
- **Each round of the loop costs a full CI run.** Conflict repair, main-red repair and flake reruns all go through the same 11-job `ci` workflow, on the same 20-job hosted pool that main and the repair PRs need.
- **Main red multiplies everything**: while main is red no PR can go green, so the queue only grows; when the fix lands, every open PR needs a new run (a rerun tests the old merge), so the pool is flooded at once.

### 5.2 Other contributing causes

1. **No merge queue and a non-strict required check.** A PR's green result describes a merge with an older main; landing it does not re-test it with what landed since. This is the mechanism by which two green PRs break main. GitHub's queue is unavailable on a personal-account repo; the repo's own batch lander (`core-batch`) was never activated because the ruleset blocks its fast-forward.
2. **Batches validated together, landed separately.** The drain and og-batch test a combined tree but merge members one at a time through the PR API. When member 1 lands, member 2's own branch may no longer merge cleanly (39 drain refusals), or GitHub may refuse it for a reason the combined tree hid.
3. **Generated and duplicated files in hand-edited PRs.** CLI reference docs, skill copies, template fixtures and preferences copies are regenerated or copied by every PR that touches their source; any two such PRs conflict. Same for append-at-end barrels and design docs.
4. **Large and stacked PRs.** 54 merged core PRs changed more than 50 files; several handheld PRs targeted main while built on other PR branches (220–650 files each), took 16–36 merge-from-main commits and were finally closed unmerged.
5. **CI cost per push**: 2,404 `ci` runs in 7.7 days; 1,004 of 1,892 PR runs were cancelled, mostly by a newer push to the same PR (the 12-15 report: 858 of 965 cancellations had a newer run on the branch within seconds). On 12-12 alone, 666 PR runs and 502 cancellations. A green PR run took p50 45–53 min on quiet days and 4–6 h on 12-12/13, mostly waiting for runners (job queue p90 83 min, max 143 min per the 12-15 report).
6. **Duplicate CI runs on the same head.** `opened` and `ready_for_review` (and close/reopen used to restart CI) each start a full run. 315 PR heads had more than one `ci` run on the same sha (326 extra runs), from ready_for_review after opened, reopen, and reruns.
7. **Flaky browser shards** (§4.6): a flake is indistinguishable from a real failure to the landers; reruns test the old merge commit.
8. **Serial games gate on a shared, loaded host.** One lock for batches, single PRs and core bumps; batches of one; local CI competing with agents and a game server (load p50 60).
9. **Gates after merge.** Games publish gates (§4.9) and core's post-deploy checks find problems only after merge, so main keeps unshippable content and later merges inherit the failure.
10. **Human-gated and review-gated PRs in the queue.** `hold-for-look` and draft PRs waiting for Kevin's review card stay open while main moves; they count toward conflicts in the freeze rule but no lander may touch them. Drafts are 51 % of created core PRs; most become ready within hours, some sit for days.
11. **Landers that fight or misread state**: ship-on-green trusts the first `required` check-run on the head even when a newer run is in progress (§4.7); automerge and ship-on-green poll the same PRs; the second machine's drain merged with `--admin`; resolvers pushed onto branches while their CI ran.
12. **Lost capacity, unrelated to merging**: the games-host aiur workers all failed for 9.5 h on 12-15; Codex weekly budget pauses (12-13); aiur daemons and auto-update held since 12-15 ~12:15Z (no core bumps or stack deploys since, except by hand). These changed arrival rates, which is why the queue drained on 12-15/16.

## 6. Evidence and hypothesis

| Claim | Status | Basis |
|---|---|---|
| Arrivals exceeded merges 12-11/12 and the queue grew to 128 | Evidence | PR created/closed timestamps (`open_queue_hourly.csv`) |
| Branches start fresh and go stale while waiting | Evidence | git merge-base vs. first-parent main (`prs_core.csv`) |
| More waiting → more merge-from-main commits and pushes | Evidence (correlation) | `staleness_buckets.csv`; direction not proven |
| Green PRs on old bases broke main | Evidence for specific cases, hypothesis for the share | 12-15 report: #3052 changed a poll interval, two E2E tests on main went stale (#3061 fixed); the share of red spells caused by interaction vs. single bad PRs vs. admin merges is not measured |
| Admin merges kept main red 12-12..15 | Evidence | 12-14 study (four red-gate merges), 12-15 report (29 drain merges whose last run on the final head failed), ruleset change 12-15 04:04Z |
| Specific specs are flaky | Partly evidence (main shard flapping, same-sha fail→pass counts); specific browser spec names not confirmed | §4.6 |
| Hosted runner queueing is a large share of CI time | Evidence (12-15 report) | job queue p90 82.6 min, max 143 min, 20 concurrent jobs observed |
| The games gate is slowed by host load | Hypothesis with support | load p50 60 at CI start; 17 timeouts/browser closures among red sets (12-15 report); no same-tree retry on idle hardware yet |
| Conflict counts | Floor | `mergeable` history is not stored by GitHub; counts come from commits, force pushes and host logs |
| Publish failures were caused by content merged without the gate | Evidence | `publish_fail_reasons.csv` |

## 7. Constraints the fix must respect

- **Never `--admin`, never bypass `required`.** Ruleset 26376924 stays: PR + green `required`, no bypass actors.
- **No GitHub merge queue** while the repos are owned by a personal account (moving them to an organisation is Kevin's decision, not assumed).
- **Games stay private**; their real gate needs private assets and the provisioned core that only the games host (or a provisioned second machine) has. Hosted games CI is disabled for billing.
- **Hosted runners are a shared pool of ~20 concurrent jobs** (free plan) for core; adding jobs can add queueing.
- **Host load**: the games host also runs agents and a live game server for players. Heavy jobs run in capped slices; keep 15-minute load under ~30–60; never starve the game server. The second machine is a render studio first; a game guard kills renders when a game runs.
- **No Netlify for QA**: automated checks never open the production web app or its Netlify previews (credits). QA uses a private preview.
- **Kevin's review cards**: some PRs wait for Kevin's verdict (`hold-for-look`, drafts with a card). A lander must not merge them; the fix should keep them from blocking or conflicting with everything else.
- **Token budget**: Claude and Codex budgets are limited; routine checks belong in scripts, not agent turns. Prefer mechanisms that remove agent work (fewer conflict repairs) over agents that do more of it.
- **One feature per change, no shims** (the project allows breaking internal formats; no backward-compatibility layers needed).
- **aiur is the fleet layer**: generic merge-queue, WIP-cap and overlap features belong in aiur (aiur-team/aiur, PR → merge queue → upgrade, never local patches); OGM-specific gates belong in the core repo; per-game rules in open-games.

## 8. Levers that exist today

| Lever | Where | What it does now |
|---|---|---|
| Build queues hold/release, `start_on` (`pr_opened`, `pr_ci_green`, `pr_merged`), `max_active_sets` | aiur CLI on each daemon | Sequences ticket starts; held by hand 12-14 for the freeze. Daemons currently stopped. |
| `agent.overlap_hot_paths` | aiur config | Defers dispatch that shares hot paths with *running* work; not with open PRs. Staged in a newer release, not running. |
| `merge_policy.main_watch` `on_red: dispatch_fixer` | aiur config (core) | Opens a fixer ticket on sustained main red; 12-15 it fired late and filed duplicates (aiur #9052, #9053). |
| `merge_policy.local_queue` | aiur | Local exact-base lander; incompatible with a hosted required check. |
| `executor/ship-on-green.sh` (5-min timer), `executor/automerge.sh` (3-min loop) | games host | Merge green PRs one at a time. |
| `ops/executor/core-batch.ts` + `executor/core-batch.sh` | core repo + host | Batch lander, unactivated (landing step refused by ruleset). Staged cap patch `CORE_BATCH_MAX_SIZE=4`. |
| `fleet-tick.py` (10-min timer, `MAX_RUNNING = 3`, load gate 15-min > 60, `freeze-on` flag) | games host | Launches Codex workers from a queue file; honours a manual freeze flag. |
| `executor/host-steps.sh`, `og-batch.sh` (`OG_CI_PARALLEL`), `og-merge.sh`, `og-local-ci.sh`, `og-affected-games.ts` | games host | The games gate and lander. |
| `auto-update.sh` `bump_open_games`, `core-bump-request.sh`, `core-bump-auto.py`, `bump-rerun.sh` | games host | Core → games bumps on request. Held since 12-15. |
| `.github/workflows/ci.yml` triggers, concurrency, `browser-shards.json`, `detect changes` affected-suite selection | core repo | CI shape; affected-suite selection and fail-fast gates landed 12-14/15. |
| Worker prompt `.aiur/prompt.md` (Step 0: re-check on fresh main; DB migrations: merge main before ready) | both repos | The only worker rule about main freshness. No rule to sync before marking ready, none about overlapping open PRs. |
| Conflict watcher (5-min) and resolver brief | games host (temporary) | Releases stale resolver claims, alerts on stalls. |

## 9. Open questions

1. Can the repos move to an organisation (for GitHub's merge queue), or must the queue be self-built? If self-built, which identity lands the tested tree under a ruleset with no bypass: a synthetic PR merged normally with `--match-head-commit`, or a ruleset that allows a specific app to fast-forward?
2. What WIP cap should admission use: open non-draft PRs per repo, per hot area, or per hot file? The freeze rule says 12 / 3 conflicting; the data says latency stays near 1 h while main moves fewer than ~5–20 times during a PR's life. Where should the cap live (aiur dispatch, fleet-tick, both)?
3. Should agents sync with main automatically at a fixed point (before marking ready; when main moves by N; never while CI runs), and who owns that: the worker, a lander, or GitHub `update-branch`?
4. How much of main's red time came from PR interactions vs. single bad PRs vs. bypass merges vs. flakes? A per-red-spell attribution (first failing main run → culprit merge → kind) would set the priority between a queue and flake work.
5. Which hot files can be made conflict-free: generated docs (`docs/reference/cli.md`) built in CI instead of committed; skill/template copies generated at build; design docs per screen instead of one file; barrels split; `GameScreen.tsx` split?
6. Flaky specs: is a quarantine lane acceptable (flaky specs run but do not gate `required`), and who fixes them?
7. Games: should the gate move to the second machine (idle most of the time, 8 cores/16 threads) with exact-base receipts, leaving the games host only the lock and the merge? Should batches wait a few minutes to fill?
8. Games publish gates: can `og-local-ci.sh` run `gm publish`'s release checks (rights tier, content scans, release notes) as a dry run before merge?
9. How should review-gated PRs (cards for Kevin) be kept out of the conflict math: a separate branch target, a stacked preview, or a cap of their own?
10. After a main fix lands, what re-tests open PRs: a scripted close/reopen, `update-branch`, or a queue that re-tests on entry?

## Follow-ups for the solver

Analyses not finished in this pass:
1. **Flaky browser specs by name.** Download logs of the 94 web-shard failures whose sha also passed (`data/failed_jobs.csv`) and count Playwright failure headers; the suspected specs listed in §4.6 are unconfirmed.
2. **Per-red-spell attribution on main**: culprit merge and kind (PR interaction, single bad PR, bypass merge, flake) for the five long spells.
3. **Conflict history**: GitHub keeps no `mergeable` history. Poll `mergeable` for open PRs every few minutes from now on to get real conflict counts and time-to-resolve.
4. **Job queue time per run for this window** (job created→started); the 12-15 report has a sample, not the full week.
5. **Games gate on idle hardware**: rerun a sample of red og-batch sets on the second machine to separate load timeouts from real failures.

## 10. Data appendix

All CSVs are in [`data/`](data/). Columns are in the header row.

| File | Rows | What |
|---|---|---|
| `prs_core.csv`, `prs_games.csv` | one per PR open in the window | Timeline (created, last ready, merged, closed), branch kind, size, commits, pushes, force pushes, merge-from-main commits, draft toggles, close/reopen, conflict comments, host conflict events, behind-at-open, behind-at-merge, main merges while open, hold labels, files (first 100) |
| `daily_summary.csv` | repo × day | Opened, merged, closed unmerged, open at end of day, latency and staleness percentiles |
| `open_queue_hourly.csv` | hour | Open and non-draft PRs, opened and merged per hour, both repos |
| `staleness_buckets.csv` | repo × bucket | Latency and rework by main merges while open |
| `hotspots_core.csv`, `hotspots_games.csv` | file | PRs touching it, merged, concurrent pairs |
| `failing_specs.csv` | test location | Annotated failure locations from 150 failed jobs, flake-like first |
| `summary.csv` | repo | Headline numbers |
| `ci_runs_daily.csv` | day × event | `ci` runs by conclusion, reruns, created→done p50/p90 for green runs |
| `main_verdicts.csv` | interval | Main green/red spells (newest completed push run wins), first failing run and its failed jobs/steps |
| `failed_jobs.csv` | event × job | Failed job counts and how many failed on a head that also passed (flake proxy) |
| `core_merged_ci.csv` | merged core PR | CI runs, failures, cancels, reruns between open and merge; green→merge minutes |
| `og_batches.csv` | og-batch run | Size, CI sets, red sets, max load, lock minutes, outcomes, publishes |
| `core_bump_daily.csv` | day | Core bump events from the auto-update log |
| `drain_events.csv`, `drain_sendback_reasons.csv` | kind / reason | The second machine's drain, 12-12 → 12-15 |
| `conflict_events_host.csv` | repo × PR | Conflict send-backs logged on the hosts |
| `publishes_daily.csv`, `publish_fail_reasons.csv` | day × game / reason | Games publishes after merge |

### Rerun

```
gh auth login   # read access is enough
python3 scripts/fetch_prs.py its-everdred/open-game-maker 2026-12-02 2026-12-16 prs-core.json
python3 scripts/fetch_prs.py its-everdred/open-games 2026-12-02 2026-12-16 prs-games.json
python3 scripts/fetch_runs.py its-everdred/open-game-maker 2026-12-08 2026-12-16 runs-core.json
git clone --bare --filter=tree:0 https://github.com/its-everdred/open-game-maker.git core.git
git -C core.git fetch --filter=tree:0 origin '+refs/pull/*/head:refs/pull/*/head'
# same for open-games (private: needs access) → games.git
python3 scripts/analyze.py prs-core.json prs-games.json runs-core.json core.git games.git data/ 2026-12-16T16:00:00+00:00
```

`scripts/parse_host_logs.py` produced the host-side CSVs on the games host; it is included so the method is visible, but its inputs are not public. `fetch_runs.py` fetches jobs only for runs that did not succeed or had reruns (about 680 calls for this window).
