# Aiur inside Open Game Maker: build faster now, invisible later

Checked January 1, 2027, about 20:45 UTC. Aiur is the agent orchestration project. Open Game Maker (OGM) is the game maker. Aiur V1 is a set of separate packages, not one running program.

## In one minute

1. Aiur V1 does almost none of OGM's work today: five read-only parts are merged, switched off, and no V1 worker has done an OGM ticket.
2. Starting more agents is not the clearest way to go faster this week. Most of the measured waiting is in checks and in failed checks.
3. For other installers, the best shape is Aiur's packages inside one OGM-owned service. OGM's own setup installs it, and nobody has to learn about Aiur.
4. The biggest gap is ours. The program that starts OGM's workers runs on the studio's own machine and is not shipped in the OGM repository.
5. The first slice this week is fewer failed checks plus a small trial of ready-made workspaces. Ticket details stays the one Aiur part being finished in the app.

## Where it stands

**What of Aiur is in OGM**

| Part | State |
|---|---|
| Message box for typing | Live. An older Aiur component, not V1 ([pin](https://github.com/aiur-team/open-game-maker/blob/main/apps/web/vendor/aiur-conversation/VENDORED.md)) |
| Ticket details | Code is in the live version, switched off ([#4800](https://github.com/aiur-team/open-game-maker/pull/4800)). Text can still jump while you read ([#5144](https://github.com/aiur-team/open-game-maker/issues/5144)) |
| Build order | Code is in the live version, switched off ([#4801](https://github.com/aiur-team/open-game-maker/pull/4801)). It now knows under which access it was read, though that ticket is still open ([#4799](https://github.com/aiur-team/open-game-maker/issues/4799)). It has had no real use |
| Running work, open decisions | Code is in the live version, switched off ([#4812](https://github.com/aiur-team/open-game-maker/pull/4812)) |
| Reading a review in Aiur's format | Merged, not live, switched off. This is OGM's own code ([#5176](https://github.com/aiur-team/open-game-maker/pull/5176)) |
| Starting and recovering workers | OGM does this. The Aiur connection is off by default and [always off in production](https://github.com/aiur-team/open-game-maker/blob/main/services/api/README.md) |
| Prepared workspaces, queue, claims, model choice, merge queue | Packages exist in V1. OGM uses none of them |

A comparison on one current OGM ticket found the same next step and one clearer reason for waiting. Verdict: it does not help yet.

**What Aiur V1 can prove**

- Its own forecast for January 4 is a [supervised demonstration](https://github.com/aiur-team/aiur/blob/v1/docs/research/2026-12-30-readiness/README.md), with OGM's launcher staying in charge.
- It says an approved request [cannot yet travel the whole route unattended](https://github.com/aiur-team/aiur/blob/v1/docs/research/2026-12-30-readiness/FACTORY.md).
- Starting a real worker is open ([#9064](https://github.com/aiur-team/aiur/issues/9064)). Isolation passed once, on a throwaway test machine ([#9112](https://github.com/aiur-team/aiur/issues/9112)).

**Where OGM's time goes**

| What | Measured |
|---|---|
| One full check run | About 30 minutes on a pull request, then about 30 again in the merge queue |
| Failed pull request runs | 44 of 125 finished runs in 23 hours, about one in three |
| Failed merge queue runs | 15 of 84 in the same 23 hours, about one in six |
| From opening to merge, last 300 merged | Median 1.7 hours. The slowest tenth took 5.8 hours or more |
| Most common failures, newest 30 failed runs | One group of browser tests in 16, the Design check in 12 |
| Work started by OGM's automatic launcher | 11 starts since December 25. Most building now happens under lead agents |

Source: [check runs](https://github.com/aiur-team/open-game-maker/actions/workflows/ci.yml) and local launcher records. Some red runs are correct: they caught real mistakes. One known cause, a slow new-game template, was fixed today in [#5190](https://github.com/aiur-team/open-game-maker/pull/5190). Whether the failures stop is not known yet.

## Question 1: how Aiur helps us go faster, starting now

| Idea | Likely gain | When |
|---|---|---|
| Run the Design check before opening a pull request | Avoids a wasted half hour each time. Needs no Aiur | Now |
| Prepared workspaces ([V1 package](https://github.com/aiur-team/aiur/tree/v1/components/workspace-prewarming)) | At most about one agent-hour a day, by a rough estimate | Small trial this week |
| Model choice by work size ([V1 package](https://github.com/aiur-team/aiur/blob/v1/components/group-providers/choose.ts)) | Saves allowance more than time | With the approved Settings step, [#5123](https://github.com/aiur-team/open-game-maker/issues/5123) |
| Work claims ([V1 package](https://github.com/aiur-team/aiur/tree/v1/components/work-claims)) | Prevents two agents on one job. It has happened; how often is unknown | After the first two |
| Aiur starts workers | Unknown | Only after #9064 passes, and #9112's check passes on our own kind of machine |

The workspace estimate comes from 78 recent checkouts. The median from checkout to finished install was 6.7 minutes. That includes later reinstalls, so the real saving is probably smaller. Aiur's own test [claims no speedup](https://github.com/aiur-team/aiur/blob/v1/components/workspace-prewarming/examples/README.md).

Model choice has two gaps. The owner approved three ways to choose: in order, even, and smart. The V1 package has in order and smart, but not even. Also, only one of 313 open OGM tickets carries a size label, so there is nothing to choose by yet.

## Question 2: Aiur built in, so nobody has to know it

**Today.** There are two kinds of outside people.

- **A developer with their own agent** installs `gm` and never meets Aiur. They can hand in a plan, and each step becomes a ticket. But [nobody starts those tickets for them](https://github.com/aiur-team/open-game-maker/blob/main/apps/web/public/agent.md). Publishing is [not open to them yet](https://github.com/aiur-team/open-game-maker/issues/4690).
- **Someone who runs their own studio** must still [clone Aiur, build it and sign in to it](https://github.com/aiur-team/open-game-maker/blob/main/SETUP.md), about 40 minutes by the guide. That step installs a part OGM has switched off. OGM's own launcher is missing from the guide. The repository holds only [patches for it](https://github.com/aiur-team/open-game-maker/blob/main/docs/ops/runbook.md).

**How others hide it**

- Cursor prepares a copy of the environment in the background. Agents start from the [last one that worked](https://cursor.com/blog/builds).
- Devin boots each session from a [fresh copy of a snapshot](https://docs.devin.ai/onboard-devin/environment/blueprints.md).
- GitHub's agent reads [one setup file in the repository](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-environment).
- Inngest ships its server as [one program with built-in storage](https://www.inngest.com/docs/self-hosting.md). DBOS is a [library inside your app](https://github.com/dbos-inc/dbos-transact); for that one I read only a search summary.

The lesson: people see "ready" and "working", not the orchestrator.

**Three shapes**

| | A. Separate Aiur service | B. Bundled Aiur service, hidden settings | C. Aiur packages inside OGM's launcher |
|---|---|---|---|
| Installer sees | Two products | One, until something breaks | One |
| Who starts work | Two candidates | Aiur | OGM |
| Fits V1 | No. V1 has no such service | No. V1 [advises against building one now](https://github.com/aiur-team/aiur/blob/v1/docs/research/2026-12-30-readiness/FACTORY.md#which-program-starts-the-next-one) | Yes |
| Updates | Two version lines | OGM must match both | One pinned version per package |
| Cost to OGM | Support for two systems | Hidden faults are hard to explain | OGM must maintain a launcher |

## What is missing

Ranked by effect on people.

1. **A launcher in the OGM repository.** Without it, another studio gets tickets but no workers. Large. No ticket found.
2. **A setup guide that matches reality.** Installers now spend time on a switched-off part. Small. No ticket found; related: [#4709](https://github.com/aiur-team/open-game-maker/issues/4709).
3. **Proof on a clean machine.** Nobody has shown the full route. Medium. [#4699](https://github.com/aiur-team/open-game-maker/issues/4699).
4. **Fewer failed checks.** Every maker waits longer for fixes. Medium. [#5186](https://github.com/aiur-team/open-game-maker/issues/5186) covers one cause.
5. **Ready workspaces.** The first preview of an edit should arrive within five minutes. Medium. [#3313](https://github.com/aiur-team/open-game-maker/issues/3313).
6. **Sizes on tickets, and an "even" choice.** Without them the new Settings page would promise more than it does. Small. [#5123](https://github.com/aiur-team/open-game-maker/issues/5123).

## Recommendation

**Choose shape C, delivered with the ease of B.** One OGM install creates one OGM service. Aiur's packages sit inside it at fixed versions. Settings use OGM's words: tasks, order, models, budget.

**Phases**

1. **This week.** Agents run the Design check before opening a pull request. Watch the failing browser group for two days after #5190. Prepare 10 workspaces the normal way and 10 with the Aiur package, outside the app. Stop if the median saving is under two minutes.
2. **Next, in the app.** Finish ticket details, and have the owner look before it is switched on. Then connect model choice to the approved Settings page.
3. **Then.** Move the launcher into the repository as a normal OGM service, with the same behavior. Remove the Aiur step from setup.
4. **After that.** Add queue, claims and recovery, one at a time. Each first runs beside today's path without changing anything.
5. **Last.** Try one Aiur-started worker on a throwaway ticket, after both gates pass.

**One-writer rule.** For each kind of fact, one program may write. OGM's launcher starts and stops work. OGM's service stores answers and reviews. GitHub holds tickets and merges. Aiur packages read or advise until a tested, reversible handover. The old and new writer never run together.

**Risks**

- V1 changes fast: about 200 changes since December 30. Use only reviewed, fixed versions.
- A shared prepared workspace could carry a fault into every task. Keep private copies and fall back to a normal install.
- Moving the launcher could interrupt makers' requests. Move it without new features.

**Success means**

- Failed merge queue runs fall from about one in six to under one in twenty.
- Failed pull request runs fall from about one in three to under one in five.
- A workspace is ready in under two minutes at the median.
- No job is started twice.
- On a clean machine, a new studio gets from install to one finished task without seeing the word Aiur.

**Needed from Aiur**

- One real worker start that survives a lost connection ([#9064](https://github.com/aiur-team/aiur/issues/9064)), and proof that the worker received its role and guides ([#10406](https://github.com/aiur-team/aiur/issues/10406)).
- A reviewed version with a checksum for each package OGM takes.
- An "even" way to spread work between accounts.
- Fixes for lost text and pictures before chat is considered ([#10613](https://github.com/aiur-team/aiur/issues/10613), [#10643](https://github.com/aiur-team/aiur/issues/10643)).

## Questions for the owner

1. **Should OGM own the launcher and use Aiur as packages inside it?** It decides what we ship to other studios. *Recommended:* yes. *Alternative:* wait for a complete Aiur product ([#9422](https://github.com/aiur-team/aiur/issues/9422)); other studios then have no workers until an unknown date. *Unblocks:* moving the launcher. *Without an answer:* it stays on one machine.
2. **May the workspace trial run beside ticket details?** You asked for one part at a time. *Recommended:* yes, because it never touches the app. *Alternative:* wait, and keep the order strict. *Unblocks:* this week's trial. *Without an answer:* only the work on checks starts.
3. **Should a new studio's agents start work right after install?** They use that person's paid allowance. *Recommended:* no, ask once and set a limit. *Alternative:* start at once, which is smoother but can surprise people. *Unblocks:* the setup design. *Without an answer:* we design for asking.
4. **Will you provide a safe route for Aiur's first real worker test?** Aiur says [only the operator can supply it](https://github.com/aiur-team/aiur/blob/v1/docs/research/2026-12-30-readiness/README.md#the-fastest-useful-next-step): an isolated machine and a subscription with a hard stop and no paid fallback. *Recommended:* yes, for one tiny task. *Alternative:* leave it closed; Aiur workers then have no date. *Unblocks:* #9064. *Without an answer:* OGM continues unchanged.

## If asked deeper

- [January 4 plan](https://github.com/aiur-team/aiur/issues/10291): what Aiur promised OGM, with every test result.
- [Request tracing](https://github.com/aiur-team/aiur/issues/10231): how a creator's request should survive to delivery. Closed as a plan, not as proof.
- [Keeping creator order](https://github.com/aiur-team/aiur/issues/10292): the finished reader behind Build order.
- [Keeping every part of a message](https://github.com/aiur-team/aiur/pull/10252): merged, never used with a real conversation.
- [Proposed Aiur package](https://github.com/aiur-team/aiur/blob/v1/docs/spec/aiur.md): one install for the whole factory. Nothing is published yet.
