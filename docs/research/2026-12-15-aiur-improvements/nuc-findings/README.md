# NUC findings for the aiur research (2026-12-15)

Everything on the NUC host that bears on improving aiur and was not yet in the repo. Read the brief (`aiur-research-brief-v2-2026-12-15.md`) first; these files add only what it does not already make clear.
Daemons: core e110d74831 (its-everdred/open-game-maker), games 940a3884be (its-everdred/open-games).

## Aggregates

| File | What it adds beyond the brief |
|---|---|
| `operational-lessons.md` | About 120 distinct aiur lessons with evidence, date and source. Starts with the finding that the NUC ran release b647ed64a8 (12-06), not f27f959aa6. Section 9 adds the scratchpad: orchestrator stall root cause, restart and liveness-probe kills, and about 70 aiur issue numbers the brief does not cite. |
| `incidents.md` | The 29-record aiur incident ledger grouped into 24 kinds, plus counts of every recovery the `unstick.py` stopgap made (one stuck state hit 65 tickets 460 times). |
| `alerts.md` | 15,244 alerts from both daemons over 14 days, by kind. The shared GitHub budget, one aiur caller over its own ceiling, a supervised child down for 3 days, and 970 `model_fallback_waiting` declines. Ends with the Executor inbox (HS_ATTENTION) patterns. |
| `codex-driver-runs.md` | Outcomes of the hand-built Codex driver: 169 completed runs, 11 never finished, 6 start hangs on 12-12, and why exit 0 is not an outcome. |
| `velocity.md` | Hourly throughput samples for 12-15 and the measured effect of each change. Merge rate did not drop while the NUC fleet was dead for 9.5 h. |

## Copied reports (`reports/`)

Faithful copies, names kept. Only login names and the PC's address were replaced with placeholders (`<claude-login-1>`, `<login-2>`, `<pc-host>`). For agent runs the prompt (`.md` or `.prompt`) and the result are both included. Where the agent's log was a long Codex transcript, only its final message is kept, as `<name>.result.md`.

| File | What it adds |
|---|---|
| `merge-bottleneck-report.md` (+ `merge-bottleneck.md` prompt, `merge-bottleneck.result.md`) | Main red 54.5 % of a week; the aiur merge features each repo had on or off (`local_queue`, `main_watch`, auto-arm, webhooks) with config and evidence; every Executor lander script and what it did in 48 h. |
| `core-batch-pilot.md`, `core-batch-pilot.result.md`, `core-batch-cutover.md`, `core-batch-cap.patch` | A batch lander dry run, and why its landing step fails against a PR-only ruleset. Input to candidate 6. |
| `merge-train.md` / `.log`, `merge-unblock.md` / `.log` | Two parallel merge agents on 12-14: GitHub API limit (403) hit at 00:29Z, so the agent stopped its pollers to leave budget for the daemons; runner limits (11 jobs per run, ~20 concurrent). |
| `velocity-metric.md`, `velocity-metric.result.md` | How the velocity sampler was specified and its first output. |
| `hr-triage.prompt` / `.log` | Ten tickets stuck in human-review with merged PRs: why each was stuck. |
| `queue-reorg.prompt` / `.log`, `queue-reorg-2.prompt` / `.log` | Queue and feature CLI gaps found while regrouping about 20 build queues; items that dropped out of queues. |
| `pc-delegate.prompt` / `.log` | The PC daemon on f27f959aa6 that never dispatched (no pressure sample), and a dead fallback GitHub token. |
| `codex-driver-2026-12-09/` (`aiur-codex-worker.md`, `workspace.md`, `state-contract.md`, `requirements.md`) | Untracked companions of the committed `docs/research/2026-12-09-codex-driver/plan.md`: how aiur launches a Codex worker with file:line references, the workspace lifecycle, which labels each host script reads and writes, and the driver requirements. The coupling map directive 1 asks for, for the worker side. |

## Not copied, and why
- `aiur-experience-brief-2026-12-15.md`: an exhibit the brief names; other agents commit it.
- Research prompts about Netlify, CDN, asset caching, cards, parity, chat, sprites, resources and stale work: not about aiur.
- `pr-queue-1215*`, `main-red-admin`: stopped early by the Executor; no findings.
- `docs/plans/2026-11-30-qa-launch/ticket-chat-proof.md`: has aiur findings (cited in `operational-lessons.md`) but also an account email.
- `docs/meta/2026-12-0*` untracked or locally edited cycle logs: their aiur lessons are extracted into `operational-lessons.md` with paths; the logs also carry game operations.
- Raw logs, incident ledger and alert files: aggregated instead, since they name accounts and hold machine paths.
