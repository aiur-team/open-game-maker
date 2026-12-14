# External patterns for a one-host agent fleet

> Tools named here are consolidated, with their verdicts, in the one external resources list: core main `skills/gm-core/references/external-resources.md` (2026-12-14). Add new tools there.

Failure classes used below:

- **F1 stale code:** long-running loops keep old script copies, releases not swapped, deploys lag main.
- **F2 hangs and leaks:** waiters, locks held across long jobs, retries with no cause check.
- **F3 finished work redone:** agents keep working tickets that are already done.
- **F4 duties lost on compaction:** background loops and obligations die with the Executor's context.
- **F5 unnoticed stalls:** stuck for hours and nobody notices.

Each section gives what the pattern is and the evidence for it (Cited Findings), how it maps onto F1–F5 and the minimum one-host version (Inferences), and what could not be confirmed (Gaps). Local incidents are quoted from this repo's CLAUDE.md and are not external evidence.

## 1. Level-triggered reconciliation (controllers) versus edge-triggered scripts

### Takeaway
A controller loops forever, reads the full desired state and the observed state, and acts on the difference. Missed events, restarts and partitions heal by themselves on the next pass. Edge-triggered scripts ("on merge, publish") drift for good when one event is lost.

### Cited Findings
- Kubernetes defines a controller as "control loops that watch the state of your cluster, then make or request changes where needed. Each controller tries to move the current cluster state closer to the desired state." The desired state is a `spec` field. — [Kubernetes: Controllers](https://kubernetes.io/docs/concepts/architecture/controller/)
- The same page: "It's useful to have simple controllers rather than one, monolithic set of control loops that are interlinked. Controllers can fail, so Kubernetes is designed to allow for that." It also says the cluster may never reach a stable state, and that this is fine "as long as the controllers … are running and able to make useful changes." — [Kubernetes: Controllers](https://kubernetes.io/docs/concepts/architecture/controller/)
- The official page does not use the words "level-triggered"; the argument comes from community writing. James Bowes (2018) quotes Joe Beda: "If you are level triggered the pattern is very forgiving", while edge-triggered designs "run risk of compromising your state". His worked example: scaling 1→5→2 with a missed event can leave an edge-triggered system at 0 replicas, while a level-triggered one compares full desired and actual state and lands on 2. — [Hackernoon: Level Triggering and Reconciliation in Kubernetes](https://hackernoon.com/level-triggering-and-reconciliation-in-kubernetes-1f17fe30333d)
- In practice controllers are hybrids: they react to events for speed and also re-read full state periodically to stay correct (ReplicaSet example). — [GoLinuxCloud: The Kubernetes Reconcile Loop Explained](https://www.golinuxcloud.com/kubernetes-reconcile-loop-explained/) (tutorial source, secondary); Kopf frames reconciliation as bringing "the actual state of a system to a desired state" — [Kopf docs: Reconciliation](https://docs.kopf.dev/en/latest/_sources/reconciliation.rst.txt)

### Inferences
- **F1:** "running code ≡ main" is a desired-state statement. A reconciler that every N minutes compares `git rev-parse origin/main` with the sha each service and each game build reports, and redeploys or restarts on mismatch, cannot be defeated by a missed merge hook or a loop that kept an old copy (the Nov 11–14 auto-update case, the 4 h of unapplied host-steps edits on 2026-11-23).
- **F3:** "ticket is open and needs work" should be derived from observed facts (PR merged? ticket closed? prod build contains the commit?) on every pass, not from a label set by a past event. A reconciler that parks or closes any running ticket whose PR is merged removes the whole class.
- **F5:** a reconciler naturally emits "diff not converging for X minutes", which is the stuck-period alarm.
- **Minimum version:** one small idempotent program per resource kind (deploys, tickets, listeners), each `observe → diff → act → log`, run from a systemd timer (section 2) and also kicked by events for speed. No step depends on having seen the previous event. Replace edge chains ("og-merge then publish") with "publish whatever main has that prod lacks".

### Gaps
- No primary Kubernetes doc found that uses the term "level-triggered"; the framing rests on the Bowes/Beda article and tutorials.

## 2. Process supervision: systemd units, timers, watchdogs, restart policy, crash-only software

### Takeaway
Put every long-lived duty under a supervisor that restarts it, kills it when it stops making progress, and caps its runtime. Design the jobs so that killing them at any point is safe (crash-only), so the supervisor's blunt tools are always safe to use.

### Cited Findings
- `Restart=` "Configures whether the service shall be restarted when the service process exits, is killed, or a timeout is reached"; "Setting this to "on-failure" is the recommended choice for long-running services". — [systemd.service(5)](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
- `WatchdogSec=`: "The service must call sd_notify(3) regularly with "WATCHDOG=1" (i.e. the "keep-alive ping")." If it misses the deadline the unit is marked failed and killed (SIGABRT by default); the timeout reaches the service as `WATCHDOG_USEC=`. — [systemd.service(5)](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
- `RuntimeMaxSec=` stops a service that runs longer than the limit and marks it failed; `Type=notify` waits for `READY=1` before dependents start; `TimeoutStartSec=` fails a unit that never reports ready. — [systemd.service(5)](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
- Timers: `Persistent=true` stores the last trigger time on disk so a run missed while the host was down is caught up; `OnUnitActiveSec=` gives a fixed interval from the last activation; `OnCalendar=` gives wall-clock schedules. — [systemd.timer(5)](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)
- Crash-only software (Candea and Fox, HotOS 2003): "stop=crash and start=recover". Requirements: "All important non-volatile state is managed by dedicated state stores"; "All interactions between components have a timeout"; "All resources are leased"; requests are "entirely self-describing" and carry idempotency and time-to-live, so a fresh instance can pick up where the old one left off. — [Candea & Fox, Crash-Only Software](https://www.usenix.org/legacy/events/hotos03/tech/full_papers/candea/candea_html/)

### Inferences
- **F1:** a `systemctl restart` (or a timer-started oneshot that exits each pass) always runs the file currently on disk. A forever-loop in bash cannot reload itself reliably; a oneshot unit fired by a timer re-reads the script every run, which ends the "old copy keeps running" class outright.
- **F2:** `RuntimeMaxSec=` / `TimeoutStartSec=` bound every job; `WatchdogSec=` with a heartbeat written only when real progress happens turns a silent hang into a restart plus a visible failure. Leases (a lock file holding owner pid and expiry, broken when expired) replace locks held across long jobs. `flock` on a held fd is already lease-like because it dies with the process.
- **F4:** listeners kept as background shells of an LLM session die at compaction or login switch (the repo has hit this repeatedly). As user units with `Restart=on-failure` and `loginctl enable-linger`, they outlive any session.
- **Minimum version:** (a) every recurring duty is a `.timer` + oneshot `.service` with `Persistent=true`, never a `while true; sleep` loop; (b) every daemon is `Restart=on-failure` with a `WatchdogSec=` fed by a progress heartbeat (`systemd-notify WATCHDOG=1` works from shell with `NotifyAccess=all`); (c) every job unit has `RuntimeMaxSec=`; (d) jobs write state only to files/DB and are safe to kill at any line (write to temp then `mv`, idempotent steps).

### Gaps
- No quantitative study of crash-only outcomes was retrieved; the paper is a design position with prototypes.
- Socket activation was not researched in depth; it helps on-demand daemons but none of F1–F5 depend on it.

## 3. Durable workflow engines (Temporal and similar)

### Takeaway
Model a long multi-step job (merge → CI → publish → verify) as a workflow whose progress is persisted after each step, where each step has its own timeouts, a heartbeat, and a retry policy that refuses to retry error types that retrying cannot fix.

### Cited Findings
- Temporal separates four activity timeouts: Schedule-To-Close ("the maximum amount of time allowed for the overall Activity Execution"), Start-To-Close ("the maximum time allowed for a single Activity Task Execution", applied per retry), Schedule-To-Start (time waiting in the queue; "non-retryable by design"), and Heartbeat Timeout ("the maximum time between Activity Heartbeats"; missing it fails the attempt). — [Temporal: Detecting Activity failures](https://docs.temporal.io/encyclopedia/detecting-activity-failures)
- Default activity retry policy: initial interval 1 s, backoff 2.0, max interval 100× initial, unlimited attempts, no non-retryable types. Non-retryable errors are matched by the failure's `type`; code can also raise an error flagged non-retryable, which is never retried. Activities are expected to "re-execute upon failure", so they must be safe to repeat. — [Temporal: Retry Policies](https://docs.temporal.io/encyclopedia/retry-policies)
- Crash-only design reaches the same rule from first principles: retries only for idempotent, self-describing requests with a time-to-live. — [Candea & Fox](https://www.usenix.org/legacy/events/hotos03/tech/full_papers/candea/candea_html/)

### Inferences
- **F2:** the three-way split answers "retries without a cause check": classify each failure (transient: 504, timeout, queued runner; permanent: test red, conflict, "Head branch was modified", missing file) and retry only the transient class with backoff and a total deadline. Schedule-To-Start maps onto "PR queued 30+ min" and "ticket awaiting dispatch", which should alarm, not retry.
- **F1/F5:** a heartbeat timeout on publish/merge steps turns "merge stuck 20+ min" into an automatic failure with a reason instead of a human lock hunt.
- **F3/F4:** a persisted step ledger (step name, input sha, status, attempt, error class) means a restart resumes at the right step and never re-runs a finished one.
- **Minimum version:** Temporal itself is a server plus a DB, probably too heavy for one host's shell pipeline. The minimum is a SQLite (or JSONL) ledger table `jobs(id, kind, key, step, status, attempt, error_class, heartbeat_at, deadline_at)`, a shell/python helper `step <name> -- cmd` that records start/finish, writes heartbeats, enforces `timeout`, and retries only listed transient classes; the reconciler from section 1 restarts any job whose `heartbeat_at` is stale. Idempotency key = (kind, PR, head sha).

### Gaps
- Lighter durable-execution options (e.g. DBOS, Restate, Inngest, SQLite-backed queues) were not researched here; whether one fits a single host better than a hand-rolled ledger is open.

## 4. Deploy hygiene: immutable releases, atomic symlink swaps, canaries, observable running version

### Takeaway
Build each release once into its own directory keyed by sha, switch traffic by atomically repointing one `current` symlink, keep the previous release for instant rollback, and have every running process report the sha it runs so "running ≡ main" is a query, not a belief.

### Cited Findings
- Capistrano layout: `releases/` (one timestamped dir per deploy), `current` (symlink to the newest release), `shared/` (state persisted across deploys, symlinked in), `revisions.log` (timestamped deploy/rollback entries with user and revision). `current` is repointed only "at the end of a successful deployment"; on any failure it still points at the previous release. — [Capistrano: Structure](https://capistranorb.com/documentation/getting-started/structure/)
- Google defines canarying as "a partial and time-limited deployment of a change in a service and its evaluation", comparing canary against control on the same metrics, starting from SLIs, "perhaps no more than a dozen" metrics, preferring metrics attributable to the change, one canary at a time, lasting at least one unit of work; on divergence "pause and roll back the deployment, or perhaps contact a human". — [SRE Workbook: Canarying Releases](https://sre.google/workbook/canarying-releases/)

### Inferences
- **F1:** a release dir per sha plus a symlink swap makes "which code is live" a single `readlink`. Long-running processes still hold the old inode, so the swap must be paired with a restart (section 2) and a reported version (`/version` endpoint or a `RUNNING_SHA` line in each unit's status) that the reconciler compares to main.
- **F1 (CLAUDE.md local):** the "only aiur main runs here" rule and the PC-soak SAFE sha are a hand-run canary; a minimal automated soak gate is "new release runs N minutes or N tickets with no new error class in its logs before the swap is final".
- **Minimum version:** `~/.ogm/releases/<sha>/`, `current -> releases/<sha>`, `ln -sfn` into a temp name then `mv -T` (atomic rename), keep the last 3; every service prints its sha at start and on a status endpoint; one freshness check (the existing `prod-freshness.py` style) alarms when any running sha ≠ main for more than X minutes outside deploy caps.

### Gaps
- `rename(2)` atomicity is standard POSIX behaviour but no primary man page was fetched in this pass.
- Blue/green as a separate pattern was not researched; on one host it reduces to the symlink swap plus keeping the old process until the new one reports ready.

## 5. SRE practice: symptom alerts, staleness, dead-man's switches, toil, postmortems

### Takeaway
Alert on what the user feels (here: queue age, time since last progress, review loop time, prod staleness), not on causes; have every recurring job check in to a dead-man's switch so silence itself alerts; count manual Executor steps as toil to automate; make each postmortem produce an action item that removes a class, and review that it did.

### Cited Findings
- Monitoring answers "what's broken, and why?" (symptom vs cause); the four golden signals are "latency, traffic, errors, and saturation"; "Every page should be actionable", and "If a page merely merits a robotic response, it shouldn't be a page." Black-box monitoring "is symptom-oriented and represents active—not predicted—problems". — [SRE Book: Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/)
- SLO alerting: "Burn rate is how fast, relative to the SLO, the service consumes the error budget"; multiwindow, multi-burn-rate alerts (e.g. page at 2 % of budget in 1 h checked against a 5-min window) are "the most appropriate approach". Alerts are judged on precision, recall, detection time and reset time. For low-traffic services, a single failure can page; options include synthetic traffic and combining services. — [SRE Workbook: Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/)
- Dead-man's switch (Healthchecks.io): jobs ping a URL; a check is late when its period passes with no ping and down (alert sent) after period + grace. Optional `/start` pings bound job runtime: no success ping within grace after start counts as failure; `/fail` and `/<exitcode>` report failures. — [Healthchecks.io docs](https://healthchecks.io/docs/)
- Toil is manual, repetitive, automatable, tactical, without enduring value, and scales with growth; Google's goal keeps it "below 50% of each SRE's time". — [SRE Book: Eliminating Toil](https://sre.google/sre-book/eliminating-toil/)
- Postmortems follow "any significant undesirable event", including a monitoring failure (incident found manually) or resolution time over a threshold; criteria are set in advance. Blameless: "You can't 'fix' people, but you can fix systems and processes." Reviews check that the root cause was "sufficiently deep" and the action plan fits; "An unreviewed postmortem might as well never have existed." — [SRE Book: Postmortem Culture](https://sre.google/sre-book/postmortem-culture/)

### Inferences
- **F5:** this fleet is low-traffic, so rate-based SLO alerts will be noisy; the matching signals are age-based: oldest `agent:todo` age, oldest open Command age, time since last merge on main, time since each listener's last heartbeat, running sha vs main age. Each gets a threshold and a page (push notification to Kevin or a wake of the Executor).
- **F4/F5:** every timer job and listener pings a local dead-man's switch at the end of each run. The local CLAUDE.md lists many "every audit, check X" duties; each is a candidate to become a check that pings, so the duty survives the session and its absence alerts.
- **Toil:** the Executor's per-incident manual recoveries (resume after `max_agent_duration`, swap `ci-wait` for `rework`, kill stale workers, reopen PRs) fit the toil definition exactly; the SRE answer is to automate them in the reconciler, not to add a rule.
- **Postmortems:** the record shows prose rules as the usual action item. The SRE bar is an action item that removes the class (a reconciler, a timeout, a gate), tracked as a ticket and reviewed later for whether the class recurred.
- **Minimum version:** a self-hosted Healthchecks (or a 50-line local equivalent: a table of `check, period, grace, last_ping`, scanned by a timer that is itself watched by a second, independent check, e.g. a free hosted Healthchecks ping, so the watcher has a watcher); five age SLIs with thresholds; a postmortem template whose action-item field must name the mechanism class (reconcile / supervise / timeout / gate / alert), not a rule.

### Gaps
- No external source gives benchmarks for agent-fleet SLIs (acceptable ticket queue age, review loop time); thresholds must come from this repo's own history (`review-loop-metric.py`).

## 6. LLM-agent practice: state outside the context, event-driven wakeups, code for routing, handoffs

### Takeaway
Both Anthropic and OpenAI report that long-running agents work when the state of the work lives in files the agent rereads (spec, plan, feature list with pass/fail, progress log, git), each session starts by re-establishing ground truth and ends clean, and deterministic code handles fixed paths while the model handles judgment. Compaction alone was not enough.

### Cited Findings
- Anthropic, "Effective harnesses for long-running agents": compaction alone was not enough to build a production-quality app across sessions. An initializer session writes `init.sh`, a progress log (`claude-progress.txt`), an initial git commit and a feature list (200+ features, all initially failing) in JSON, because the model is "less likely to inappropriately change or overwrite JSON"; later sessions may only flip a feature's `passes` field. Each session runs `pwd`, reads git log and progress, picks the top unfinished feature, starts the app and runs a basic end-to-end test before new work, and ends with a commit and progress update. Named failure modes: declaring victory too early, leaving undocumented progress, marking features done prematurely. — [Anthropic: Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- Anthropic, "Effective context engineering for AI agents": compaction summarises a near-full context; structured note-taking is "a technique where the agent regularly writes notes persisted to memory outside of the context window" (Claude playing Pokémon kept progress notes across thousands of steps and context resets); sub-agents explore in clean contexts and return 1,000–2,000-token summaries. — [Anthropic: Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Anthropic, "Building effective agents": workflows are "LLMs and tools … orchestrated through predefined code paths"; agents "dynamically direct their own processes"; prefer "the simplest solution possible, and only increasing complexity when needed"; agents must "gain 'ground truth' from the environment at each step", pause at checkpoints or blockers, and have stopping conditions such as a maximum number of iterations. — [Anthropic: Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
- OpenAI, "Run long-horizon tasks with Codex": a ~25-hour run was held together by `prompt.md` (frozen target, non-goals, "Done when"), `plans.md` (milestones small enough for one loop, each with acceptance criteria and validation commands; "if validation fails, repair before moving on"), `implement.md` (plan is the source of truth) and `documentation.md` (status and audit log the author could read after stepping away for hours). The page calls it an experiment, not a production rollout. — [OpenAI Developers: Run long-horizon tasks with Codex](https://developers.openai.com/blog/run-long-horizon-tasks-with-codex)
- OpenAI cookbook: "The most important technique was durable project memory" (spec, plan, constraints and status in markdown files). — [OpenAI Cookbook: long horizon tasks](https://developers.openai.com/cookbook/examples/codex/long_horizon_tasks/) (quoted from the search result snippet; page not fetched)
- OpenAI "Codex-maxxing for long-running work" (dated 2026-06-22 per search results) describes durable threads for work you will revisit and memory as "a notebook for daily notes, project state, and details that would otherwise get lost between threads". — [OpenAI: Codex-maxxing for long-running work](https://openai.com/index/codex-maxxing-long-running-work/) (from search snippet; not fetched)

### Inferences
- **F4:** the Executor's duties are today largely prose in CLAUDE.md plus background shells owned by the session. The harness pattern says the session should be disposable: duties live in systemd timers (section 2) and a duty ledger (JSON, like the feature list: duty, owner unit, last run, last result), and a resumed session's first step is to read that ledger and the alerts, like the "read progress, run a smoke test" boot sequence. Losing the context then loses no duty.
- **F3:** the feature-list rule (the agent may only flip `passes`, and only after an end-to-end check) maps onto tickets: "done" is a fact recorded by code from ground truth (PR merged and prod sha contains it), and the worker's first action each turn is to check that ledger; if done, it exits. This is the agent-side half of the section 1 reconciler.
- **F5 and token cost:** event-driven wakeups (a timer or alert wakes the Executor only on a threshold breach) replace polling turns; this matches the repo's own Rule 5 ("If code can answer, code answers") and Anthropic's workflows-vs-agents split.
- **Minimum version:** (a) a machine-readable duty ledger and a fleet state file regenerated by code each pass; (b) a boot checklist the session runs first (load /gm, read ledger, read open alerts, verify listeners are active units, not shells); (c) the LLM is woken only by alerts or judgment items (picks, reviews, postmortem drafting), never to run a fixed check; (d) handoff files (`executor/handoff.md`) written by code from the ledger, with LLM notes added, not hand-maintained.

### Gaps
- Neither vendor publishes guidance found here on a supervising "executor" LLM session over a fleet; the published material covers a single agent across many sessions. The mapping to an executor is our inference.
- Publication dates for the Anthropic articles were not confirmed in the fetched text.
