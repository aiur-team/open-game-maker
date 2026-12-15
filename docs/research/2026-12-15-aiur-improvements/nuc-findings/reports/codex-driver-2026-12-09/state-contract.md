# Codex driver spike: the host automation's ticket-state contract

2026-12-09. Read-only survey (no runs). Executor scripts are cited as `executor/<file>:<line>` under
`~/.aiur/repo/its-everdred/open-game-maker-2000/executor/`; meta scripts as `scripts/meta/<file>:<line>` on the
`research` checkout (origin/main's `scripts/meta/` holds only the `overlap-*` files, so these scripts are research-branch
only); the review builder is `~/.local/state/ogm/scratch/review-all-build.py` (`RAB:<line>`).

## 1. What each piece reads and writes

### The keys everything joins on (keep these or everything below silently no-ops)

- **Branch name `aiur/<n>[-suffix]`** is the only PR→ticket link: `og-batch.sh:33` `ticket()`, `og-merge.sh:22`,
  `host-steps.sh:41,67,75`, `ship-on-green.sh:13-14`, `automerge.sh:21`, `decide.sh:28,41`, `RAB:1417`. A hand-driven
  worker must push `aiur/<n>-…` branches. `gc/*` is also accepted by core sweeps (`automerge.sh:13`).
- **Draft vs ready** is the worker's "done, merge me" signal: only non-draft PRs enter og-batch (`host-steps.sh:50`),
  ship-on-green (`ship-on-green.sh:11`) and automerge (`automerge.sh:13`).
- **PR body `Closes #n`** vs `Refs/Part of/Towards #n` decides whether the merge closes the ticket
  (`og-batch.sh:159`, `og-merge.sh:22`).
- **Workspace path `~/.aiur/w/its-everdred/open-games/<n>`**: host-steps reads the worker's HEAD there for its
  per-head done keys (`host-steps.sh:17,140,163`). Hand-driven workspaces should live at the same path.
- **Workpad comment**: `## Agent Workpad` (prefix; `ticket-ledger.py:60`) or any comment containing `Workpad`
  (`host-steps.sh:131,141,277`). Lines read from it: `Executor: shell stills <dist> TAP=…` (`host-steps.sh:131`) and an
  exit code `137` (`host-steps.sh:141`).

### Open-Games merge/publish path (the one that must keep flowing)

| Script | Reads | Writes | aiur calls |
|---|---|---|---|
| `host-steps.sh` (systemd `ogm-host-steps`, 2-min loop) | open PRs: number, isDraft, head sha, branch, mergeable (`:34`); ticket labels `agent:paused`, `hold:*` → PR left out of batch (`:67-71`); `agent:ci-wait`, `agent:paused/parked` on conflict (`:43-45`); `agent:rework` minus in-progress/paused/parked (`:110`); `agent:error` (`:121`); `agent:human-review`+`game:<slug>` (`:125`); `hold:bakeoff-no-merge`, `bakeoff:arm*` (`:129`); `needs-triage`+`agent:parked` (`:251`); `agent:queued` + `game:blobs` (`:273`); native `blocked_by` (`:265`) | starts `og-batch.sh` (`:105`); conflict → `og-rework.sh` (`:45`); exit-137 → comment + `-human-review -in-progress +agent:rework` (`:143-144`); error→`agent:human-review` when Kevin's Command is open (`:122`); idle human-review → rework once per head, then `HS_ATTENTION` (`:149-155`); stills ask → `decide.sh` (`:166`); triage: close, or `-parked -needs-triage +agent:queued`, add blocked_by (`:255-265`); closes finished audits (`:278`) | `aiur-main resume <n>` for every rework ticket (`:111`); `aiur-main commands --filter open` to find tickets waiting on Kevin (`:114`); `aiur-main status` for the usage-floor alarm (`:117`); `retry.sh --todo` (`:145,267`) |
| `og-batch.sh` (background, one at a time on `.og-merge.lock`, `:26`) | PR head sha/state (`:51,106,145`); ticket labels `agent:paused/parked`, `hold:*` before any rework (`:64,109`) | `gh pr merge --match-head-commit` (`:148`); `gm review close-check` → `gh issue close "Executor: PR #P merged."` or reopen (`:130-161`); publishes each merged game (`:166-181`); red-alone PR → `og-rework.sh`; done keys in `host-steps.done` (`:36`) | none directly; via `og-rework.sh` and `decide.sh` (round request, `:186`) |
| `og-merge.sh` (single PR / core bump) | same as og-batch (`:15-23`) | merge, close/reopen (`:15-23`); publish (`:27-33`); round request via `decide.sh` (`:36`) | via `decide.sh` |
| `og-publish.sh` | `main` only, `.og-checkout.lock` (`:11,25`) | games host | none |
| `og-rework.sh` | `pc:*` → `pc-rework.sh` (`:6`) | on any non-confirmed rework: comment `Executor (host-steps): <reason>`, `-human-review -in-progress -ci-wait -ci-red +agent:rework` (`:12-13`) | `retry.sh rework <n> --reason` (`:7`), then `--todo` (`:14`), then `resume` if "kept 1 in flight" (`:16`) |
| `decide.sh` | `pc:*` (`:10`); open PR by body search or `aiur/<n>` branch (`:28,41`) | comment `Executor decision …` (`:18`); removes `agent:error`, `hold:kevin-review` (`:19,21`); no PR → `+agent:todo` minus ci-wait/human-review/ci-red/rework (`:29`); fallback `+agent:rework` (`:42`) | `aiur-main message` (`:24`), `--todo` (`:30,43`), `resume` (`:31`), `rework --reason` (`:34`) |
| `auto-update.sh` (`ogm-auto-update`) | `executor/core-bump` PR state/mergeable (`:153,164`) | pushes `executor/core-bump`, runs its own og-merge | aiur release build + **swap restarts both daemons** (`:45-63`) and `aiur-ensure-up.sh` starts any stopped daemon (`:63`) |
| `og-dispatch-watchdog.sh` (`ogm-og-watchdog.timer`, every 2 min, active) | `aiur-main status` line (`:13`) | — | **starts a non-running games daemon** (`:19`) and **restarts it `--no-build`, agents not kept** after 8 "stalled/timed out" checks (`:26-36`) |

### Core (open-game-maker) merge path

| Script | Reads | Writes | aiur |
|---|---|---|---|
| `ship-on-green.sh` (`ogm-ship-on-green.timer`) | non-draft, MERGEABLE, no `hold`/`hold-for-look`/`hold:*` PR label (`:11`); ticket `pc:*` → skip (`:14`); `required` check-run conclusion (`:15`) | `gh pr merge --match-head-commit` (`:17`) | none |
| `automerge.sh` (`ogm-automerge`) | non-draft `aiur/*`/`gc/*`, MERGEABLE, `required`=SUCCESS (`:12-13`); ticket `pc:*` (`:23`); leak scan of added lines (`:25`) | merge (`:28`) or `HOLD` comment (`:27`) | none |

Both core sweeps are aiur-free. Neither closes the ticket: core closes on `Closes #n` through GitHub itself.

### Filing

`file-ticket.sh`: adds `agent:queued` (`:14`), `design:approved` unless `hold:executor-design` (`:21-33`), `--pc` →
`pc:queued`+`pc:todo` (`:38`), then loops `retry.sh --todo` until `agent:todo` appears and exits 3 otherwise
(`:39-44`). `--hold` skips the `--todo`.

### Meta / review

- `ticket-ledger.py`: open `agent:queued` tickets, skips `agent:paused` and `hold:*` (`:14,113`); state = the
  most urgent of `LIMITS` (`:16-17`); idle age = last `labeled` event for that state, newest PR activity on the
  branch, newest workpad edit (`:122-132`); open `blocked_by` excuses todo/rework/blocked (`:134-139`). aiur:
  `aiur-main agents --json` for live workers (`:25`), `status` for dispatch skips (`:37`), `commands --filter open`
  (`:73`).
- `baseline-metrics.py`: label events, `agent:`/`pc:` state regex, `hold:`/`paused`/`blocked`/`parked` as held, WAIT =
  human-review/ci-wait/merging/merge-queued (`:26-31`); reads aiur `ticket-events/*.events.log` (`:23-25,148`).
- `review-loop-metric.py`: aiur `decisions.json`/`decisions.ndjson` and `ticket-events` (`:30-34,242`).
- `host-pipeline-health.sh`: `agent:error` minus `agent:paused` (`:46,67`), `aiur-main commands --filter open` (`:65`).
- `silent-misses.py`, `prod-freshness.py`, `core-bump-metrics.py`: no tracker labels.
- Review builder: cards come from `aiur-main commands --filter open` + `commands <dec> --json` (`RAB:453,469`, with a
  disk cache fallback). `uncarded_reviews()` (`RAB:1386-1427`) lists open tickets with `hold:kevin-review` or
  `agent:human-review`, minus `agent:paused`/`hold:after-monday` (`:1405`), skips any other `hold:*` (`:1416`) and
  human-review tickets that have an open `aiur/<n>` PR (`:1417`); reports the rest as UNCARDED-REVIEW. `parity_gate()`
  reads `role:design` and reworks via `decide.sh` (`RAB:1357-1383`).

## 2. What breaks with both daemons paused

Keeps working (pure gh + git): og-batch/og-merge merge, close-check, publish; ship-on-green and automerge; conflict and
red detection in host-steps; uncarded_reviews; ticket-ledger's label/PR/workpad ages.

Breaks or misleads:

1. **Every rework/decision delivery.** `og-rework.sh:7` `rework` fails (paused daemon or RPC timeout), falls to comment
   + `agent:rework` + `--todo` + `resume` (`:12-16`): the label lands, but nothing starts a worker. Same for
   `decide.sh` (`message`, `rework`, `--todo`, `resume`). Net: the reason is on the ticket; the driver must pick up
   `agent:rework` (and `agent:todo`) itself.
2. **host-steps' per-loop aiur calls** (`:111` resume per rework ticket, `:114` commands, `:117` status) each wait up to
   60-70 s against a paused daemon: with N rework tickets, a loop slows by ~N minutes, delaying batches. The
   `$kevin` list comes back empty, so the error→human-review rescue (`:121-122`) never fires and Kevin-waiting tickets
   get idle reworks (`:148`).
3. **`file-ticket.sh` exits 3** (no `agent:todo` after `--todo`): filing still creates the issue but callers see
   failure. Use `--hold` or add `agent:todo` by hand.
4. **No new Commands → no review cards.** Cards are built from aiur Commands; hand-driven workers cannot raise them.
   Only `uncarded_reviews()` surfaces their rounds, and only as a relay report, not a card. The relay's
   `operator-relay-answer` path has nothing to answer.
5. **ticket-ledger.py**: `agents --json` empty → hand-driven live workers show as STUCK (`:25-30,113`); it is the
   "stale worker" detector, so it needs a non-aiur liveness source.
6. **Daemon un-pause risk.** `og-dispatch-watchdog` (timer active) restarts the games daemon when `status` times out
   or says stalled (`:26-36`), and `auto-update.sh` swaps releases and restarts/starts both daemons (`:45-63`).
   Unverified: whether a global pause survives a restart. If it does not, the daemon resumes dispatching on
   `agent:todo` labels and races the driver. Stop `ogm-og-watchdog.timer` and set `.aiur-safe` to the running sha (or
   otherwise hold swaps) for the trial, or confirm the pause persists.
7. Metrics that read aiur files (`baseline-metrics`, `review-loop-metric`) stop seeing worker events; label events
   still count.

## 3. Minimal state model for hand-driven workers

Keep the existing `agent:*` labels (every script above already speaks them; new names would need edits to all of
them). Branch `aiur/<n>-…`, workspace `~/.aiur/w/its-everdred/<repo>/<n>`, `## Agent Workpad` comment edited in place.

| State | Meaning | Set by |
|---|---|---|
| `agent:todo` | ready to start | Executor (filing, `decide.sh` with no PR) |
| `agent:in-progress` | a driven Codex process owns it | driver on launch |
| `agent:ci-wait` | ready PR open, waiting on og-batch / required check | reconciler |
| `agent:human-review` | round posted, waiting on Kevin (draft or no PR) | worker (workpad/comment) or reconciler |
| `agent:rework` | reason posted, needs a new turn | og-rework, decide.sh, reconciler |
| `agent:error` | driver process died twice / exited nonzero with no PR | reconciler |
| closed | merged (`Closes #n`) or Executor closed | og-batch/og-merge/GitHub |
| overlays: `agent:paused`, `hold:*` (`hold:kevin-review`, `hold:after-monday`, …), `pc:*`, `design:*`, `priority:*`, `game:*`, `role:*` | unchanged; `agent:paused`/`hold:*` freeze the reconciler on that ticket exactly as host-steps and og-batch already do | Executor |

`pc:*` tickets stay with the PC (skip them). `agent:queued` stays on as a marker (ledger and baseline read it).

### Transitions the 10-minute reconciler does in code

For each open `agent:queued` ticket without `agent:paused`/`hold:*`/`pc:*`:

1. `todo` and a free slot (cap, `free -g` ≥ 8 GB, load) → launch Codex in the workspace, `+in-progress −todo`.
   Order: `priority:*`, then age; skip tickets with an open native `blocked_by` (same check as `ticket-ledger.py:136`).
2. `in-progress`, worker process exited:
   - ready (non-draft) `aiur/<n>` PR open → `+ci-wait −in-progress` (host-steps/ship-on-green take it from here).
   - draft PR or none, workpad says round posted / asks Kevin → `+human-review`.
   - otherwise → relaunch once with "continue" (`+rework`); second time → `+error` and an HS_ATTENTION line.
3. `in-progress`, process alive but no commit, PR push or workpad edit for 45 min (ledger's movement signals,
   `ticket-ledger.py:127-132`) → kill by pid and relaunch on the same thread once; then `error`.
4. `ci-wait`:
   - PR merged → nothing (og-batch closes it, or `Refs #n` keeps it open: then `+human-review` for the round).
   - PR closed unmerged → `+todo`.
   - PR `CONFLICTING` or reworked by og-batch → already `agent:rework` via og-rework; leave it.
   - core: `required` red on the head → `+rework` with the failing check name.
5. `rework` → launch with the newest `Executor` comment as the prompt (this replaces `aiur-main resume`), `+in-progress −rework`.
6. `human-review` with an open ready PR → `+ci-wait` (mirrors `RAB:1417`).
7. Every run: write one line per action to a log ending `exit=<n> reconcile`; emit `STUCK`/HS_ATTENTION per the
   ledger limits; never touch a ticket whose PR has an og-merge in flight (`procs.sh '^bash .*og-merge\.sh <pr>$'`).

### Left to the Executor (judgment)

- Whether a round is good enough / which option ships; writing the rework reason (`decide.sh` text).
- Answering Kevin's picks and card content (no Commands exist; the Executor cards `uncarded_reviews` output).
- Triage of `needs-triage` follow-ups, whether a ticket is still relevant, priorities and holds.
- `error` tickets: read the rollout and decide restart vs rewrite vs close.
- Whether a merged `Refs #n` ticket is finished.

### Changes needed before the trial (small, in order)

1. Hold the daemons down: stop `ogm-og-watchdog.timer`; block aiur swaps in `auto-update.sh` (or confirm pause survives
   restart).
2. Make `og-rework.sh`/`decide.sh` skip their aiur calls when a flag file (e.g. `executor/.aiur-paused`) exists: the
   label + comment fallback is already the right behaviour; the driver reads it.
3. Same flag in host-steps for `:111`, `:114`, `:117` (avoid per-loop timeouts), and in `file-ticket.sh` (treat
   `agent:todo` added by `gh` as success).
4. Give `ticket-ledger.py:running()` a driver source (pidfile per ticket) instead of `aiur-main agents`.
