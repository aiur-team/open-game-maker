# Driving Codex without aiur: run outcomes

Source: `~/.local/state/ogm/codex-driver/<repo>-<ticket>/` (one folder per ticket; `runs.tsv`, `run-*.err`, `run-*.jsonl`, `last-message.md`, `exit`, `unit`). Read on 2026-12-15 ~12:40Z.
The driver itself (`codex-launch.sh`, `codex-run.sh`, and the rest) is described in the brief. This file covers what happened when it ran.

## Counts

| Measure | Value |
|---|---|
| Ticket folders | 109 (core 50, og 59) |
| Completed runs (rows in `runs.tsv`) | 169 on 95 tickets (core 61 runs, og 108) |
| Folders with no completed run | 14: 3 started 12-15 12:29 to 12:34Z and were still running; 11 from 12-11 to 12-13 never finished |
| Cold starts / resumes | 96 / 73 |
| Completed runs by start day | 12-10: 9, 12-11: 50, 12-12: 79, 12-13: 31 |
| Exit code of completed runs | 0 for 168, 1 for 1 |
| Runs with a thread id recorded | 169 of 169 (resume always had a handle) |
| Duration, all completed runs | median 43.6 min, p90 154.9 min, max 1,036 min |
| Duration, cold / resume | median 49.8 / 41.7 min |
| Runs per ticket | 1 run: 54 tickets; 2: 27; 3: 5; 4: 4; 5: 3; 6: 1; 9: 1 |

**Exit code is not an outcome.** Codex exits 0 when the turn ends, whether or not the work landed. The run record needs an outcome field, not only an exit code.

## Outcomes, from each ticket's last message

A keyword pass over `last-message.md` (109 folders). Approximate.

| Outcome | Tickets |
|---|---|
| Ended with a PR named (opened, ready, or still draft) | 80 |
| Blocked or asked the Executor, with no PR | 8 (5 named a host step or a decision they could not take) |
| Already done, no PR needed | 1 to 2 |
| Empty last message (run killed, hung, or still running) | 14 |
| Other (status report only) | 7 |

Typical blocked case (core #2393): "No PR was opened; the ticket remains `agent:in-progress` … Work is blocked on a host execution pa[th]". Workers then left labels for the Executor to clear (core #1005: "The driver left it labeled `agent:in-progress` … asks the Executor to clear it").

## Failure modes

### Runs that never finished (11)
- **6 hung at start with an empty event stream** (`run-*.jsonl` 0 lines): og #1254 (12-12 01:48Z), og #1832 (12-12 19:38Z), core #2823 (22:36Z), core #2820 (22:39Z), core #1384 (22:44Z), og #972 (12-13 01:53Z). Three of them came within 8 minutes on 12-12. Their stderr ends with the skills-load errors and `failed to refresh available models: request timed out`. This is the same "never answers thread start" shape as the 12-15 fleet outage, three days earlier, under the driver.
- **5 died mid-run**: stderr ends with `gRPC code-mode … h2 protocol error`, `The exec runtime was replaced. Stored values and running cells were lost`, or `write_stdin failed: Unknown process id`. No exit file was written, so a waiter on the `exit=` marker waited forever. The reconcile verdict STALE (log idle 90 min) is what caught these.

### Errors in stderr across all 199 `.err` files

| Error | Lines | Note |
|---|---|---|
| `failed to load skill …/.claude/plugins/cache/…/skill-tester/assets/sample-skill/SKILL.md: missing YAML frontmatter` | 780 (in 187 of 199 files) | The Codex account's skills dir reached into the Claude plugin cache. Same root as the 12-15 outage (skills dir pointing into trees it should not walk). Harmless here, but it was the warning sign. |
| `failed to record rollout items: thread-store internal error … pool timed out` / `database is locked` | 594 (24 files) | Codex's local thread store contends when several runs share one account home. Resume depends on that store. |
| `failed to refresh available models: request timed out` | 436 (64 files) | Seen at start of most hung runs. |
| `The exec runtime was replaced …` | 87 | Tool state lost mid-turn. |
| `apply_patch verification failed` | 31 | Normal agent retries. |
| `write_stdin failed: Unknown process id` | 26 | |
| `gRPC code-mode … h2 protocol error` / `session closed` / `timed out` | about 50 | |
| `exec_command failed: CreateProcess … Rejected(…)` | 25 | Sandbox refused a command; one was `Text file busy (os error 26)`. |
| `collab … agent thread limit reached` | 4 | Sub-agent cap inside Codex. |
| `Untrusted project-local configuration is disabled` (warning) | most files | Project `.codex` config is ignored in `codex exec` without `--trust`. |

## What this adds beyond the brief
- The brief counts 169 runs on 110 tickets. The folders show 95 tickets with a completed run and 14 more with a started run that never completed. About 1 start in 10 (11 of 180) never wrote an exit marker.
- The start hang that stopped aiur on 12-15 also hit the driver on 12-12 (6 runs). The driver did not detect it either: there was no start-phase timeout, only the 90-min idle STALE rule.
- A run record needs: the phase reached (the brief asks for this), an outcome separate from the exit code, and an exit marker written even when the process is killed (a systemd `ExecStopPost` or the unit's own result).
- Several runs sharing one Codex account home lock its thread database. Concurrency caps should be per account home, not only per host.
