# Driving Codex workers without aiur's ticket state machine

Spike started 2026-12-09 ~07:15Z. Owner: NUC Executor (the executor host). Sources: Kevin's messages of 2026-12-09
(paraphrased; his exact words are in the Executor transcript), the aiur/Claude baseline timeline in
`../2026-12-09-aiur-blobs-baseline/timeline.md`.

## Problem
Both NUC aiur daemons are globally paused (06:01Z). Over 23 hours aiur did no agent work on three Blobs priority-1
tickets: its pre-start skill check failed, it paused without any visible sign, and its queue held tickets with free
slots. Kevin wants to stop waiting on aiur, and to stop matching every change to it, while Everdred (PC) rewrites
it. Plain Claude agents shipped the same tickets in minutes. Codex is the cheap worker backend, but it is at 98% of
its weekly limit until it resets.

## Requirements
| # | Requirement | Status |
|---|---|---|
| R1 | The Executor drives Codex workers on game and core tickets itself, without aiur's dispatch, labels or pause logic. | decided (Kevin) |
| R2 | This is not an aiur removal: keep using any aiur parts that help, and stop depending on the rest while it is rewritten. | decided (Kevin) |
| R3 | A hand-driven worker gets exactly what an aiur worker gets: the pre-prompt (`.aiur/prompt.md`), the skills its labels map to, workspace hooks, tools and the CE review before the PR (`executor/agent-context.sh`). | decided (Kevin) |
| R4 | Ticket movement is at least partly automated: the Executor used to check every ticket every ten minutes and move it along by hand. Code makes the routine moves; the Executor makes only the judgment calls (CLAUDE.md rule 5). | decided (Kevin); how much is automated: proposed default below |
| R5 | Order of work = the build queue order Kevin set (Executor handoff, 2026-12-09 06:xxZ list: Blobs, Goblin Cellar, core play checks, House of Loki, RestoreBound, then the rest of core, with each ticket re-checked for relevance before work). | decided (Kevin) |
| R6 | Usage gates: <claude-login-1> Claude ≥75% means no new pickups and ≥80% means pausing ticket work until Codex resets. At 95%, the Executor and PC-Aiur fully stop until <login-2> resets. Codex workers respect Codex's own meter. | decided (Kevin) |
| R7 | Host protection stays: heavy jobs run in `ogm-heavy.slice`, the host's game server comes first, a concurrency cap follows load, and at least 8 GB stays free. | decided (standing) |
| R8 | Every run is timed, so aiur's rewrite has a baseline to beat (`~/.local/state/ogm/scratch/baseline-*.md`, sent to PC-Aiur). | decided (Kevin) |
| R9 | Keep the existing merge and publish path: og-batch/og-merge/og-publish for games, ship-on-green for core, and the review relay for cards. | proposed default |
| R11 | Bring aiur back one piece at a time, each only after it proves itself (Kevin 2026-12-09). The hand-driven path is built from separate pieces (launcher, usage gate, supervisor, router, reconciler, decisions, blocked-by reader), each behind a small CLI interface. A rebuilt aiur component replaces one piece only when it runs the same benchmark tickets at least as fast and as reliably as the hand-driven baseline (`baseline-*.md`). The swap is one switch and is reversible. | decided (Kevin) |
| R10 | Start with a small worker pool (2–3 Codex workers) and widen it once the reconciler has run cleanly for an hour. | proposed default |

## Prior art
The external question is how to run Codex non-interactively and resume a thread. It is answered from the local
CLI (`codex exec --help`, codex-cli 0.175.0: `exec`, `exec resume <id>`, `--json`, `-i`) and from how aiur already
runs Codex on this host (`aiur-codex-worker.md`). No web research is needed, because nothing in the plan depends
on other tools' practice.

## Research docs (this folder)
- `aiur-codex-worker.md`: the exact invocation and prompt assembly to replicate.
- `state-contract.md`: the labels, PR states and comments our own merge, publish and review scripts read and write.
- `workspace.md`: how a ticket workspace is created and the hooks to run.
- `plan.md`: the design and its units, written after the three above.
