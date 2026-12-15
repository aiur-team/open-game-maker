# Prompt: aiur stability and modularity research

You are researching how to make aiur, the agent-fleet runner (repo aiur-team/aiur), stable and modular enough to run again. Kevin stopped aiur on his NUC on 2026-12-15 ("It's still not stable enough"). Work there now runs through hand-built scripts that drive Codex directly.

## Your primary directive
Make "one model driving another" a standalone aiur component. It must run with no daemon, no ticket and no label state machine. It takes a prompt, a workspace, a backend (Codex or Claude), a model and effort, resource caps and a sandbox. It returns a durable run record: a terminal exit marker, events and the final message. The ticket state machine, dispatch and the merge lane become optional layers on top of it.

Map the aiur code to show where launching a worker is tied to the state machine, and propose where to cut it. The NUC's scripts prove the idea works without the daemon: 169 runs on 110 tickets, Dec 10–13.

## Where the research is (read in this order)
All of it is in **its-everdred/open-game-maker, branch `research`**, folder `docs/research/2026-12-15-aiur-improvements/`:

1. `HANDOFF.md` and `README.md`: the handoff (state on 2026-12-15, open threads) and the index of the folder.
2. `aiur-research-brief-v2.md`: **the brief.**
   - The Executor's first-hand problems, and the survey of 1,078 workaround scripts in 14 themes.
   - 10 missing aiur features as research questions, each with its evidence, the gap and what "done" looks like.
   - Constraints and the aiur issues already filed.
3. `meta-improve-synthesis.md`: the recurring problem classes from five weeks of hourly meta-improve logs, ranked by cost and mapped to the 10 candidates, with what held and what didn't.
4. `nuc-findings/README.md`, then the files it lists. These are the NUC findings that were never checked in:
   - `operational-lessons.md`: about 120 lessons, with ~70 aiur issue and PR numbers.
   - `alerts.md`: 15,244 alerts over 14 days, by kind.
   - `incidents.md`
   - `codex-driver-runs.md`
   - `velocity.md`
   - `reports/`
5. `exhibits/`: copies of the scripts the brief cites, all read-only evidence:
   - `codex-launch.sh`, `codex-driver/`, `fleet-tick.py`
   - `claude-headless/`
   - `unstick.py`, `decide.sh`, `file-ticket.sh`, `mock-broker.py`
6. `aiur-replaceable-core.md`: **the newest architecture doc** (12-08), with verdicts on 12 aiur components. Read it together with `aiur-factory-components-review.md` (12-15), which proposes the 67-component registry already in the aiur repo as the main list.
7. The other converted artifacts in the folder:
   - fleet autopilot
   - worker sandboxing
   - multi-repo and multi-machine
   - GitHub budget
   - quota waste
   - resource analytics
   - leverage board
   - NUC storage retention
   - dashboard design
8. Merge research:
   - `ogm-merge-bottleneck-report.md`
   - `aiur-merge-inventory-pc.md`: the PC's inventory of aiur's merge features.
9. `artifact-locations.md`: every aiur artifact on both Claude logins, with URL, owner and date.

Earlier research elsewhere in the same repo and branch (don't duplicate it):
- `docs/research/2026-12-09-codex-driver/plan.md`, plus its untracked companions in `nuc-findings/reports/codex-driver-2026-12-09/`. One of those maps how aiur launches a Codex worker, with file:line references.
- `docs/research/2026-12-14-merge-throughput.md`
- `docs/research/2026-11-29-ops-root-causes/`
- `docs/research/2026-11-29-cycle-time/deep/` (the aiur files)
- `docs/plans/2026-12-03-simplify-initiative/`

## Check the artifacts for newer versions
The repo copies are snapshots from 2026-12-15. Before relying on one, start background Claude agents that use the **artifact-bridge** skill to read the live artifact and compare version dates. Use one agent per login:
- login A, `~/.claude`
- login B, `~/.claude-2`

Look first at the newest architecture doc (https://claude.ai/artifact/76zrk3o9e4gHzEBL6p9gg3), the factory-components review (https://claude.ai/artifact/84TqP8EUyBVzMDmvM9hc7U) and the dashboard design canvas (https://claude.ai/artifact/JrE7mq8B8eqtGwkah4MBic). Have them list each login's artifacts for any aiur architecture or dashboard newer than those in `artifact-locations.md`. If you find a newer version, convert it into the folder and commit it on `research`.

## Code to read
- The aiur repo at current main. Check whether each defect in the brief and in `nuc-findings` still exists on main.
  - The NUC ran release b647ed64a8 from 12-06, nine days behind main.
  - Some November lessons may already be fixed.
- The aiur component registry the factory-components review names.

## Deliverables
1. **A design for the standalone runner component:**
   - its contract: inputs, run record, isolation, durability, caps, exit and wait behaviour;
   - where it sits in aiur and how the daemon uses it;
   - which NUC scripts it replaces, so they can be deleted.
2. **A ranked list of fixes and features from the 10 candidates and the findings.** Each has evidence, an owner component, a size, and whether aiur main already has it.
3. **A ticket state graph:** today's graph, and the one you propose. Mark the states only an operator can leave today.
4. **Draft aiur issues for the top items,** checked against open aiur-team/aiur issues for duplicates.

Write your results to `docs/research/2026-12-15-aiur-improvements/results/` and commit them on `research`. Stage explicit paths only; never use `commit -a`.

## Constraints
- Don't start, restart or stop any aiur daemon on the NUC.
- Never touch Kevin's daemon instance 5c1b32aea9.
- Research and design only. Changes to aiur go ticket → branch → PR → merge queue, never by hand on a host.
- No secrets, tokens, emails or host addresses in anything you commit. The open-game-maker repo is public.
- Use plain words. Write each issue number with what it is, for example "aiur #9052 (main_watch false green)".
