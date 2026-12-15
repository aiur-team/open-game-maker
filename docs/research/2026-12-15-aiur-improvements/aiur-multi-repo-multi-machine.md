> Source: login its.everdred · artifact "Aiur multi-repo and multi-machine: context for a voice scoping session" · https://claude.ai/artifact/MGYa8hat6WJRGu3wgJiG6G · last version 2026-12-02. Converted from the artifact to Markdown on 2026-12-15 for agents that cannot open claude.ai artifacts.

<!-- Tab: Tab 1 (the doc's only tab) -->

# Aiur multi-repo and multi-machine: context for a voice scoping session

2026-11-06 · @Everdred

## Your job

Interview Kevin by voice, then write a complete scope that a coding agent can plan from. Kevin owns Aiur (he may say "IR" or "AYR", and "Nook" for the NUC). The main problem is where state lives and how priority works across repos.

How to run the conversation:

- Ask one question at a time, and keep each turn short.
- Start with the main problem in "State and priority". Use the other questions only as they matter.
- Give a recommendation when Kevin is unsure, and say the tradeoff in one sentence.
- Do not reopen a decision in "Decisions so far" unless Kevin does, or unless his new answer conflicts with it. If it conflicts, say so and ask which one wins.
- Separate what Kevin decided from what you suggested. Do not record your own suggestion as his decision.
- Stop when you can fill every part of "What to write back". Mark anything left open as open.

This doc was written by a coding agent on 2026-11-06. Facts marked "from code" were read from the repository. Estimates are marked as estimates.

## How Aiur works today

Aiur is a daemon that runs a fleet of coding agents against GitHub tickets. A ticket gets a label, the daemon starts an agent in its own workspace, and the agent opens a PR. An AI Executor supervises the run, reviews PRs and handles problems. A dashboard shows the state.

Today one daemon serves one repo on one machine (from code).

| Term | Meaning |
| --- | --- |
| Daemon | The long-running process that dispatches agents and watches GitHub. |
| Instance | Today, one daemon on one repo on one machine. |
| Executor | An AI session that operates Aiur: reviews, recovers agents, makes decisions. It is not the daemon. |
| Agent | A worker that does one ticket. It holds an agent slot while it runs. |
| Ticket | A GitHub issue. Labels such as `agent:todo` or `agent:parked` control what the daemon does. |
| Feature | A group of tickets that delivers something Kevin can test, marked with a `feature:*` label. |
| Build Order | The planned tickets and dependencies for a feature. |
| Build queue | The order in which tickets start. It can hold several named queues, which can be held and released. |
| Decision or Command | A question an agent raises for a person or the Executor to answer. |
| Khala | A separate chat tool that AI sessions use to talk. Internal mode is local and plaintext. External mode uses hosted, encrypted services. |
| Stream Deck | A hardware control surface for talking to agents and running controls. |

Kevin's two machines are the PC and the NUC, both on a Tailscale private network. They now run separate daemons on the same repo, `aiur-team/aiur`. Different label prefixes (`agent:` and `nuc:`) and chat hand-offs keep them apart. Nothing enforces this.

**Queue order today (from code):** tickets rank by how many tickets depend on them, then priority, then position, then age. Each daemon has its own `queue.json`, with no notion of other machines.

**Kevin's rule for features:** finish one feature at a time, so there is always something to test. But never leave slots idle. If the focus feature can use only 5 of 15 slots, the next feature gets the other 10.

**Where state lives today (from code):**

- **GitHub:** tickets, labels, sub-issues, `blocked_by` links and PRs.
- **Repo:** `.aiur/config`, plus mirrors of Build Orders in `.aiur/build_orders/`.
- **Machine:** `~/.aiur/repo/<owner>/<repo>/` holds Build Order files, the queue, the Decision store, Executor wakes, logs and analytics. For aiur this is 41 GB, mostly analytics, logs and screenshots.

## What exists and what is missing

The remote-control layer is built, but the daemon still handles one repo, and queues and limits are local. Nothing has been proven live across two machines. An earlier plan (PR #6902) assumed one daemon per repo. Kevin chose to start fresh, so use it only as background.

| Area | Status | Detail |
| --- | --- | --- |
| Remote commands | Merged | `aiur --instance <name> <cmd>` and `--instance all` for reads; scoped tokens and an audit log. |
| One Executor across instances | Merged, not proven live | Merged wake streams. The live acceptance run, #5974, is parked. |
| Ticket claims and leader election | Merged, never deployed | Uses a shared TLS Postgres, not set up yet. A claim renews every 10 seconds and expires after 30 seconds. |
| Ownership rules | Merged | `instance.owns` reserves tickets by label or number. `instance.pool` allows unreserved work. |
| Stream Deck instance switcher | Merged | SD-207. Voice tickets remain open. |
| Instance roster | Merged | The `/instances` page shows heartbeats and links, not live data from other instances. |
| Many repos in one daemon | Not built | Parked ticket #5938. About 134 source files read single-repo config, and there are about 1,470 references to the single orchestrator. |
| Queue across machines | Not built | The build queue code has no notion of instance, lease or leader. |
| Machine-wide agent limit | Not built | Limits and the load governor are per daemon. Two daemons on one machine do not share slots. |
| Consolidated dashboard | Not built | Home and Build Order pages show nothing about machines. |
| Delegation between machines | Not built | Today it is a manual relabel and a chat message. |

**Known duplicate-work gaps (from code):**

- Rework on a ticket with an open PR skips the claim, so both machines could work it.
- With no shared store, claims are disabled and two daemons can both act as leader.
- Global pause and agent limits are per daemon.

**Risk to check:** the Khala repo's notes say the external mode's setup passed but no full external conversation has. That note may be out of date.

## Decisions so far

Kevin made these on 2026-11-06. His last statement, that machines must work alone, overrides anything that conflicts with it.

| Topic | Decision | Rejected | Status |
| --- | --- | --- | --- |
| Daemon shape | One daemon process per machine, running all its repos and organizing agents per repo. | One daemon per repo; a coordinator over repo loops; separate repo workers. | Firm |
| Executors | One Executor must be able to run all repos and machines. Several Executors must also work. | Fixed one-per-instance or one-per-machine rule. | Firm |
| Executor per machine | Kevin sees a benefit in at least one on each machine, to look after its own state. | None yet. | Leaning |
| Authority | Any Executor can apply a change to any instance. The daemon audits it. | A lead Executor; owner-only; lead with fallback. | Firm |
| Executor chat | Daemons sync state, and Aiur works with no Khala. Chat is for judgment calls only and wakes on mentions. | Daemons post every change; chat required to agree. | Firm |
| Slots across repos | Weights on a machine, and idle slots go to repos with work. | Fixed caps; minimum plus borrowing; strict repo priority. | Firm, details open |
| Dashboard URL | One URL on aiur.dev. The page holds no data. The browser reads each daemon directly over Tailscale. | Hosted relay; a private name that follows the leader. | Firm |
| Shared store | Postgres on the NUC, as the optimal case. | GitHub state repo; managed Postgres; peer to peer; GitHub plus Postgres. | Firm, role reduced |
| Machine failure | If either machine or the store is down, the other works as normal with its own queue and order. The dashboard still works. | Hold all work until the store returns. | Firm |
| Knowledge | A machine need not know every repo or all state on another machine. | Full shared state. | Firm |
| Delegation | An Executor on the NUC can build a queue spanning repos it lacks, and the PC does those tickets. | None yet. | Firm, details open |
| Queue with both machines | One queue that machines pull from was chosen first. Local queues on failure now apply too. | Assigned lanes; separate queues. | Reopened |
| Feature state | Kevin wants repo-specific features and Build Orders to live with that repo, with an overarching layer across repos. Features could have priority weights across repos. | None yet. | Being decided |

The GitHub state repo was attractive because no machine could block work. Kevin chose Postgres on the NUC, and then required that nothing depends on it. So the store is now an optimization. If it is down, nothing the user sees should change.

## The shape so far

Each machine runs on its own, and shared state only makes things better when it is reachable. This is the coding agent's reading of Kevin's statements, so confirm it with him.

*[Diagram — caption: "two machines, shared store and dashboard page". Title: "Each machine runs alone, and shared state is optional". Contents, top to bottom:*
- *Box "aiur.dev page in your browser" — "Holds no data and runs on neither machine". Arrows down to PC and NUC, labelled "reads over Tailscale".*
- *Box "PC" — "One daemon: its repos, slots and queue"; "Executor: suggested, not required"; "Keeps working if the NUC is down".*
- *Box "NUC" — "One daemon: its repos, slots and queue"; "Executor: suggested, not required"; containing a highlighted box "Postgres: shared state" — "Makes things better; nothing depends on it".*
- *Dashed arrow from PC to the Postgres box, labelled "if up".*
- *Arrows from PC and NUC down to a box "GitHub" — "Tickets, PRs, and delegated work while a machine is off (suggested)".]*

The browser reads each daemon directly, so a down machine affects only its own section of the page.

**When everything is up:**

- Each machine runs one daemon with its own repos, slots and Executor, if it has one.
- Shared state lives in Postgres on the NUC.
- A browser opens one aiur.dev page, which reads each daemon over Tailscale and combines the results.

**When the NUC or the PC is down:**

- The other machine keeps running its own repos, queue and order.
- The dashboard still loads, because neither machine hosts the page. The down machine shows as unreachable, never as zero or idle.
- Delegated work waits until the machine returns or an Executor moves it. The coding agent suggests GitHub as the waiting place, because it needs neither machine to be up.

**Delegation example:** the NUC Executor builds a queue spanning `repo-a`, which the NUC has, and `repo-b`, which only the PC has. The NUC knows only which machine serves `repo-b`. The PC takes those tickets and orders them with its other work.

**One Executor on each machine, as a default (coding agent's suggestion):**

- A local Executor can rebuild and restart its own daemon. A remote one cannot reach a dead daemon.
- It keeps deciding when the machines can't talk.
- Executors wake on events, so an idle one should cost little. This is not measured.
- A machine with no Executor keeps running, but it can't recover itself.

**The hard case:** a repo that runs on both machines, like aiur today. If the store is down and neither machine can see the other's claims, both could start the same ticket. Kevin started to discuss this and has not answered. See question 4.

**Tradeoff Kevin accepted:** with one process per machine, a crash or restart stops every repo on that machine. A restart has cost 20 or more minutes of no dispatch on the aiur repo, with about 130 tickets. See question 9.

## State and priority: the main problem

Decide where each kind of state lives, so that losing any one machine changes nothing the user sees, and how priorities compare across repos. Kevin's starting idea: repo-specific features and Build Orders live with that repo, an overarching layer ranks repos against each other, and features may also have weights across repos.

The coding agent suggests three layers. All homes in this table are suggestions, so test them with Kevin.

| State | Layer | Suggested home | How often it changes | If the NUC is down |
| --- | --- | --- | --- | --- |
| Tickets, dependencies, labels, PRs | Repo | GitHub, as today | Often | No change |
| Features and their order within a repo | Repo | A file in the repo, read from main, or GitHub | Rarely | No change |
| Settings shared by all machines for a repo | Repo | A file in the repo | Rarely | No change |
| Repo weights and cross-repo feature weights | Overarching | Question 2 | Rarely | Use the last good copy |
| Which machine serves which repo | Overarching | Same as above | Rarely | Use the last good copy |
| Slots, paths, accounts for one machine | Machine | A file on that machine | Rarely | No change |
| Live queue order on a machine | Machine | Local, as today | Often | No change |
| Agents, workspaces, logs, analytics | Machine | Local, as today | Constantly | No change |
| Ticket claims for a shared repo | Shared | Postgres on the NUC | Every dispatch and renewal | Question 4 |
| Audit log of cross-machine changes | Shared | Local, copied to Postgres when up | Rarely | Copied on return |

**Problems with "state lives in the repo":**

- **Protected main:** aiur's main goes through a merge queue, so each change needs a PR. That suits definitions but is too slow for changing the order during the day. So repo files could hold what features exist, while live order stays elsewhere.
- **Public repos:** aiur is public. Priorities and plans in the repo become public. Kevin kept an earlier two-machine plan off GitHub for this reason.
- **Mixed config today:** `.aiur/config` holds repo settings and machine settings together, and the main checkout carries local edits. It would need to split.
- **Cross-repo features:** a feature spanning two repos has no single repo to live in, so its definition must sit in the overarching layer.

**Four priority models:**

| Model | How it works | Good | Bad |
| --- | --- | --- | --- |
| A. Repo weights, then feature order | aiur 3, archon 1. Inside each repo, features run in order. | Simple. Kevin chose repo weights already. | An urgent feature can't outrank a whole repo. |
| B. Feature weights only | Every feature has one weight, whatever its repo. | Direct, and it handles cross-repo features. | Every feature needs a number. Features run at once, against the one-at-a-time rule. |
| C. One ranked feature list | All features in one list. The top gets the slots it can use, and spare slots flow down. | Extends the current rule, with no numbers. | Low-ranked repos can wait a long time. It replaces repo weights. |
| D. Repo weights plus feature boosts | Model A, with an optional weight on a feature that lifts it above its repo's share. | Simple by default, with an escape for urgent work. | Two ideas to explain, and a boost could starve other repos. |

**Coding agent's recommendation: model D.** It keeps the chosen repo weights and Kevin's feature weight idea. Most features need no number.

**Worked example, invented numbers:** the PC has 16 slots, and aiur has weight 3 and archon 1. aiur gets 12 and archon 4. aiur's focus feature can use only 5, so aiur's next feature takes the other 7. If archon has no ready work, its 4 slots go to aiur. A boost on an archon feature would raise archon's share while that feature has work.

**Consequences to check with Kevin:**

- **Weights are per machine.** No machine knows all the state, so each applies weights to its own slots and repos. The total across machines is only approximately the weights. A machine ignores weights for repos it lacks.
- **One-at-a-time versus weights:** across repos, work runs in parallel. Inside a repo, the one-at-a-time rule still holds. Kevin should confirm this.
- **Spanning queues:** if a queue spans repos, its order must reach each machine as a hint or a rule. Each machine still decides with its own weights, and the two could disagree.
- **Changes during an outage:** if the overarching layer's home is down and an Executor changes a weight, the two copies differ when it returns.

## Questions for Kevin

Ask questions 1 to 6 first, because they settle state and priority. Each suggestion is the coding agent's and is not decided.

**State and priority**

1. **Which priority model: A, B, C or D, or something else?** What does a feature weight mean: a share of slots, or a rank? Suggestion: D, with a weight as a share of slots.
2. **Where does the overarching layer live?** It holds repo weights, cross-repo features and which machine serves which repo. Each machine keeps a last good copy in every case.
   - Postgres on the NUC: one place, but it can't change while the NUC is down.
   - A small private GitHub repo: versioned and independent of either machine, but one more repo. Suggestion: this one, because it changes rarely and needs no machine up.
   - A file on each machine that Executors sync: no shared dependency, but copies can drift.
3. **What exactly lives in a repo?** Is it only feature definitions, or also their order? How does Kevin reorder features during the day without a PR? Must public repos keep priorities out of the repo? Suggestion: definitions in the repo, and live order and weights in the private layer.
4. **A repo runs on both machines and the store is down. How do they avoid starting the same ticket?** Kevin's rule is that each machine keeps working.
   - Pull while up, then a fixed split: each ticket belongs to one machine by a rule both know in advance. Suggestion: this one. A ticket assigned to a dead machine waits until an Executor moves it.
   - Always assigned lanes: no pulling at all, so a free machine stays idle until rebalanced.
   - Pull while up, then reserved tickets only: safe, but a machine can sit idle during an outage.
   - A repo runs on one machine at a time: no overlap, but aiur can't use both machines.
   - Accept occasional duplicates: the merge queue protects main, and the cost is tokens and a conflicting PR.
5. **If the store or overarching layer is down and an Executor changes a weight or rule, what happens on return?** Suggestion: the newest change wins, with both versions in the audit log and an alert when they differ.
6. **When a queue spans repos and machines, is its order a hard rule or a preference?** If the PC's weights disagree with the NUC Executor's queue, which wins? Suggestion: explicit `blocked_by` links are hard, and everything else is a preference inside each machine's weights.

**Delegation and Executors**

7. **How should delegation behave?**
   - Can a machine refuse delegated work, for example when it is at capacity?
   - Where does the work wait if the target machine is off? Suggestion: GitHub.
   - If a ticket is delegated, which Executor reviews and merges its PR: the one that asked, or the one on the machine that ran it?
   - What happens if no machine has the repo? Should Aiur clone it, or refuse?
8. **Is one Executor per machine the default, or only an option?** Does Kevin talk to all Executors, or to one that relays? Which Executor sends him questions, so he doesn't get duplicates?

**Daemon behavior**

9. **One process runs all repos, so a restart stops every repo on that machine. What must keep working?** Should agents survive a restart? Should one repo be able to pause or reload alone? When Aiur's own code changes, does every repo restart? Suggestion: agents keep running through a restart, and each repo can pause and reload its config alone.
10. **What does pause all mean?** Does it reach every machine, or only the local one? What if a machine is unreachable when it is sent? Is there a limit across all machines, or only per machine?
11. **What is the setup for a new repo or machine?** Suggestion: one command for each, and `aiur doctor` names what is missing. A single repo on one machine must need no new config and look the same as today. Kevin should confirm.

**Dashboard (these feed the Aiur Dashboard design update, before implementation)**

12. **What is the top level of the page?** Repos, machines, features, or one combined list? What should Kevin see first?
13. **How does the existing design change?** Does a selector filter the existing pages to one repo or machine, or is there a new overview page above them? Where do machine indicators appear on Home and Build Order?
14. **How is cross-repo priority shown and edited?** Can Kevin change weights and reorder features in the dashboard, or only Executors? Does he see how many slots each repo and feature gets now?
15. **How does the dashboard show state and failures?**
    - How does a down machine look? What does it show for its repos: last known data with an age, or nothing?
    - How are delegated tickets and their waiting state shown?
    - Are totals counted across machines, and how is an unknown share marked?
16. **Can Kevin act from the combined view?** Which actions work across machines: pause, change a limit, answer a Decision, talk to an Executor? Where do Executor chats appear?
17. **How does sign-in work?** The page on aiur.dev reads each daemon directly. Does Kevin sign in once, or once per machine? Is tailnet-only still fine for the phone?

**Scope**

18. **What does the first testable version do?** Which repos and machines are in it, and what would prove it works? Suggestion: PC and NUC, aiur plus one other repo, with one machine switched off during the test.
19. **What order of work?** The one-process daemon is the largest and riskiest piece. Should it come first, or should the machine-failure behavior and consolidated dashboard come first on today's daemons?
20. **What is out of scope?** Suggestion: other users and organizations, mobile, a hosted cloud instance and remote voice wait until later. Does the Stream Deck need to target other machines in the first version?

## What to write back

Write one plain-text or markdown document that the coding agent can plan from. It should stand alone, so a reader needs no transcript. Use these headings:

1. **Summary:** what is being built, in five sentences or fewer, in Kevin's terms.
2. **State map:** a table of each kind of state, its home, who may change it, and what happens if its home is down.
3. **Priority model:** how repos and features compare, what a weight means, how slots are divided, and how this works with one feature at a time. Include one worked example with Kevin's real repos.
4. **Failure behavior:** what happens with the NUC down, the PC down, the store down, and the network split, including a repo on both machines.
5. **Delegation and Executors:** how work moves between machines, and who reviews, merges and asks Kevin questions.
6. **Dashboard:** what the page shows, in order, what changes from the current design, the failure states, and the actions available. This feeds the design update.
7. **First version and order of work:** what is in, what is out, and how Kevin will know it works.
8. **Answers:** each numbered question with its answer. Mark each as `Kevin decided`, `Kevin accepted a suggestion`, or `Open`.
9. **Changed decisions:** any item in "Decisions so far" that Kevin changed, with his reason.
10. **New ideas and concerns:** anything Kevin raised that this doc does not cover.

Use Kevin's own words for the key decisions where you can. Do not invent numbers, ticket numbers or code details. Kevin will paste the result back to the coding agent, which will check it against the code and write the plan.
