# Many agents, one main: why pull requests pile up, and what to do

Research spike, 2026-12-21, for Open Game Maker (OGM) and the next version of aiur. Measured on `its-everdred/open-game-maker` ("core") and `its-everdred/open-games`. Items marked *judgment* are recommendations, not measurements.

## What is happening

Four machines run about 25 agents. Agents write code in parallel, but everything lands one at a time on one `main`.

On 2026-12-21 at 10:36 pm PT, 27 PRs were active: 10 conflicted with main and 13 were 150 or more commits behind it. An earlier backlog forced a stop on new work for a couple of days.

| Core, 12-15 to 12-22 | |
|---|---|
| Merged | 380 PRs, about 52 a day, so one about every 27 minutes |
| Open to merged | median 2.4 h, slowest tenth 22 h or more |
| Files per PR | median 12, largest tenth 53 or more |
| CI runs for PRs since 12-18 | 676: 254 green (38%), 237 cancelled (35%), 179 failed (26%) |
| A green run | median 53 min, slowest tenth 92 min or more (test-speed fixes merged on 12-21) |
| Re-run attempts | 59, of which 32 passed with no code change |

### The five causes

1. **Main moves faster than a test run.** A run takes about 53 minutes and main changes about every 27. A normal PR is outdated before its result arrives.
2. **Most test time is wasted.** Six in ten runs end cancelled or failed. New pushes, manual cancelling and reordering all restart the clock on 20 shared runners. Cancelled PRs then sit with no result, and nothing restarts them.
3. **The problem is the tail, not the median.** Most PRs land in hours. 12 of the 27 were open over 12 hours: 6 waited for someone to look at them, 5 were drafts and 7 conflicted (some are in several groups). One has 223 files and was 125 hours old. Waiting makes a PR conflict, and conflicts make it wait.
4. **Everybody edits the same few files.** In 193 merged PRs: `runbook.md` 32 times, `cli.md` 20, `.env.example` 19, a design component list 17, a generated prompt template and its fixture 14 each, the migration journal 10. These are lists and generated files, so most of the conflicts carry no real disagreement.
5. **Checks fail for reasons outside the PR.** Flaky tests, faults already on main, and rules that count a vendored folder as a change to every game. Each costs a run and an agent's attention.

**What made it worse:** starting more agents, branching from an old checkout, updating every PR after every merge, and queueing conflicted PRs. GitHub's own merge queue isn't available on this user-owned repository.

## What others do

- **Test independent changes at the same time.** Uber's SubmitQueue predicts outcomes and uses conflict analysis so that changes with separate build targets don't wait for each other ([CI at Scale](https://arxiv.org/html/2501.03440v1)). Its "conflict" means affecting the same targets, not a Git conflict ([Uber](https://www.uber.com/en-DE/blog/bypassing-large-diffs-in-submitqueue/)).
- **Test in batches.** Mergify groups PRs into one speculative run and can group those that touch the same area ([docs](https://docs.mergify.com/merge-queue/batches)). OGM's own games queue already does this: merge the batch, test once, split it only when it fails.
- **Quarantine flaky tests.** A test that both fails and passes on one commit is flaky ([Trunk](https://docs.trunk.io/flaky-tests/detection)). Quarantined tests keep running and reporting without blocking ([Trunk](https://docs.trunk.io/flaky-tests/quarantining)). GitLab pairs automated detection with an owned process ([GitLab](https://handbook.gitlab.com/handbook/engineering/testing/quarantine-process/)).
- **Agent PRs collide often.** One study reports that 79.4% of agent PRs overlap in time with other PRs, and 19.8% of replayed pairs conflicted ([arXiv 2607.04697](https://arxiv.org/abs/2607.04697)). We read the abstract and search summary, not the full method.
- **A clean Git merge is not proof.** Two changes in different files can still break a shared contract ([Copes](https://flaviocopes.com/parallel-agent-conflicts/)). Testing the merged result stays necessary.

We found no good evidence on limits for open PRs per agent, so the numbers below are judgment.

## Recommendations, in order of value

**Prevent**
1. **Control intake by landing speed, not by free agents.** Track arrivals, landings and the age of the oldest PR. When landings fall behind, free agents move to existing PRs first. Stopping new work is the last step.
2. **Give a PR an owner until it lands.** The agent that opened it (or a named successor) fixes conflicts, tests and evidence. Opening a PR doesn't finish a ticket.
3. **Predict overlap before work starts.** Compare the files a ticket will probably touch with open PRs. If they overlap, sequence, stack or combine them.
4. **Branch from the current main at the first edit,** not at ticket creation. Cap size: over about 25 files or 800 lines needs a split or a stated reason (*judgment*).
5. **Remove hot files.** One file per entry, assembled at build time; generated files regenerated on merge, never merged by hand; migrations named by timestamp, with no shared journal.

**Land**
6. **One landing lane per repository,** as a queue that builds main + batch, tests once, and splits on failure. It must work without GitHub's queue.
7. **Update late.** Bring a PR up to date when it is next in line, not after every merge. Nothing conflicted or waiting for a person enters the queue.
8. **Resolve mechanical conflicts by code** (lists, lockfiles, generated files), and give the rest to the PR's owner at once.
9. **Order by unblocking value and conflict risk:** fixes for main first, then PRs others wait on, then the oldest and smallest.
10. **Merge separate areas at the same time** when their affected tests don't overlap.

**Test**
11. **Run only affected tests on the PR,** and the full set once on the batch.
12. **Reuse a result** when the merged tree is identical to one already tested.
13. **Never cancel without a plan to restart.** Each cancelled run records who cancelled it and what restarts it. Runs for PRs near landing are never cancelled for lower ones.
14. **Quarantine by rule:** failed and passed on one commit, or fails on main. It leaves the required set within the hour, with an owner, a ticket and an expiry date. It keeps running. A test that catches a real fault never qualifies.
15. **Compare every red check with main.** Faults already on main don't count against a PR; they open one repair at the top of the queue.

**People**
16. **Waiting for a person must not hold code hostage.** Reversible, hidden or preview-only work lands behind a flag, and the review stays open. Only irreversible, public or paid steps wait.
17. **Close what main has overtaken,** with a link to what replaced it, and keep the branch.

**Watch**
18. **Raise the alarm on trends, with the next action:** oldest PR, conflict share, commits behind, share of useful runs, and landings against arrivals over 6 hours.

### When to escalate

| Level | When (*judgment*, for about 25 agents) | What happens |
|---|---|---|
| Normal | up to 15 active PRs, up to 3 conflicting | Agents take new tickets |
| Finish first | over 15 active, over 6 conflicting, or landings behind arrivals for 6 h | Free agents take open PRs; new tickets only for urgent work |
| Stop intake | over 35 active or over 14 conflicting, and finishing first hasn't helped in 2 h | No new tickets until 15 active and 3 conflicting |

Limits should scale with the landing rate: a healthy number of open PRs is about the landings in 6 hours.

## What OGM did on 2026-12-21

A gauge runs every 15 minutes, all four machines finish open PRs first, one agent works on causes, and flaky tests get reported in one place. Results will be added here.
