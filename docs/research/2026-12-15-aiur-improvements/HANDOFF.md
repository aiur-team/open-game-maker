# Handoff: aiur improvement research (2026-12-15)

## What this folder is
This folder holds everything known about why aiur, the agent-fleet runner (aiur-team/aiur), could not run the OGM fleets without an operator rescuing it. It also holds the proposals to fix that. The goal is to make aiur stable and modular enough to come back.
- It gathers Claude artifacts converted to Markdown, the Executor's briefs, counted findings from the executor host, copies of the workaround scripts, and a synthesis of five weeks of hourly meta-improve logs.
- Everything is on branch `research` of its-everdred/open-game-maker.

## Reading order
1. `PROMPT.md`: the research directive and the deliverables. The primary directive is to make "one model driving another" a standalone aiur component.
2. `aiur-research-brief-v2.md`: the brief. It holds:
   - the first-hand problems;
   - the survey of 1,078 workaround scripts;
   - the 10 feature candidates (C1–C10);
   - the constraints.
3. `meta-improve-synthesis.md`: recurring problem classes from the meta-improve logs (10-30 to 12-07). They are ranked by cost and mapped to C1–C10. The file also covers what the meta-improve loop got right and wrong, and how a future self-improvement loop should work.
4. `nuc-findings/README.md`, then its files: operational lessons, alerts, incidents, Codex driver runs and velocity.
5. `exhibits/README.md`: the driver and stopgap scripts the brief cites.
6. Then, as needed:
   - `README.md`, the index of everything else: the architecture docs, merge research, cost and quota, and `artifact-locations.md`.

## State on 2026-12-15
- **aiur is stopped on purpose** on the executor host. Kevin's words: "It's still not stable enough." Don't start, restart or stop any aiur daemon there, and never touch Kevin's own daemon instance (5c1b32aea9).
- **Work runs without aiur.**
  - `codex-launch.sh` runs one Codex worker per ticket as a capped systemd unit, behind a usage gate, and leaves a terminal `exit=` marker. Copy in `exhibits/`.
  - The `fleet-tick` launcher runs it from a queue file on a 10-minute timer, with **at most 3 workers**. It has a load gate and exit triage.
  - `codex-reconcile.sh` moves the ticket labels.
- **The build-queue board refresh now works without aiur.** It reads its own order file instead of aiur's queues. The script is host-only, under the Executor scratchpad's `queue-board/`.
- **The hourly meta-improve pass is off** (Kevin, 12-05: "no more meta improves"). Don't re-enable it. `meta-improve-synthesis.md` is its final record.

## Open threads and where each lives

| Thread | Where |
|---|---|
| Design the standalone runner (C1), rank fixes, propose the ticket state graph, draft aiur issues | `PROMPT.md` deliverables. Results go to `results/` in this folder (not started) |
| Check every defect against current aiur main. The host ran release b647ed64a8 (12-06), not main | `nuc-findings/operational-lessons.md` §0; brief v2 |
| Codex start-failure reporting (phase, stderr, missing cwd), and whether it also covers a circuit breaker and fallback (C2) | aiur #9054 (in progress) |
| main_watch false green; fixer ticket quality | aiur #9052, aiur #9053 |
| Automatic exits for operator-only states; retiring `unstick.py` | aiur #8394, epic aiur #8426; synthesis class 1 |
| One landing path: batch lander, main health, drain | `ogm-merge-bottleneck-report.md`, `aiur-merge-inventory-pc.md`, `docs/research/2026-12-14-merge-throughput.md`; core batch lander OGM #3067 |
| Replace the Codex driver with the aiur runner, behind the same contract (driver requirement R11) | `docs/research/2026-12-09-codex-driver/plan.md` |
| Check the artifact copies against the live artifacts for newer versions | `artifact-locations.md`; `PROMPT.md` "Check the artifacts" |
| Retire `CLAUDE.md` and gm-skill rules that are stopgaps for aiur defects, once each fix ships | Synthesis, "Recommendation" items 3–4 |
| Meta logs cited but not yet committed (untracked on the host) | Listed in the synthesis under "How to read the evidence" |
| History: earlier commits on `research` hold unsanitized copies of this folder (host paths, login names). This commit sanitizes the current files only; history was not rewritten | Decide whether to rewrite or accept |
| `docs/meta/` logs outside this folder still name the host, logins and local paths | Not sanitized by this change |

## Rules for whoever picks this up
- **The repo is public.** No secrets, tokens, emails, host names or addresses in commits. The two Claude logins are "login A" and "login B".
- **Changes to aiur go ticket → branch → PR → merge queue**, then the normal upgrade. Never patch by hand on a host.
- **Stage explicit paths only**; never `commit -a`.
