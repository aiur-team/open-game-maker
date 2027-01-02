# Runbook

Everything runs as `<user>` under `systemd --user`; nothing here needs sudo. Steps only Kevin can do are in
[hand-steps.md](hand-steps.md).

## Install

```
ops/bin/ogm-host-setup.sh --dry-run   # what it would do
ops/bin/ogm-host-setup.sh             # dirs, units into ~/.config/systemd/user, enable services + backup timer
ops/bin/ogm-host-setup.sh --stop      # disable and stop the units that setup enables by default
```

Units are rendered from `ops/systemd/` with this checkout's path; re-run after pulling unit changes. A service whose
build is missing runs `ops/bin/ogm-run`'s placeholder instead (see Placeholders).

Every service gets `PATH` with the directory of the `node` setup found (`OGM_NODE`, else `node` on `PATH`), because the
systemd user manager's `PATH` has no nvm or mise node. Setup stops if it finds none. Re-run it after changing node
versions.

## CPU and IO priority

Prod serving (API, games host, rooms, commit, voice host) runs in `ogm-prod.slice` (CPUWeight=10000, IOWeight=1000),
so a busy agent fleet can't starve it. systemd nests dashed slice names, so it sits inside `ogm.slice` with the
background services and `ogm-agents.slice` (builder daemons and their agents, CPUWeight=50, IOWeight=10), and wins
there. `ogm.slice` itself must outweigh `app.slice`, where terminal sessions and their builds run. A host that runs the stack from a checkout without these units starts
each service with `ops/bin/ogm-prod-start <api|games|rooms|commit>`. It installs the slice, replaces the previous
`ogm-prod-<service>` unit, and logs to `~/ogm-stack.<service>.log`. Check placement with
`systemd-cgls --user-unit ogm-prod.slice`.

The API writes `<file>.br` beside each text file a build serves right after the build goes live, so the games host
streams it instead of compressing on request.

### Install a worker capture slice

Check the fleet's actual cgroup with `cat /proc/<worker-pid>/cgroup`. Use `ogm-agents-capture.slice` for workers
under `ogm-agents.slice` and `ogm-games-capture.slice` for workers under `ogm-games.slice`. Each child caps its
captures at three CPU cores and inherits its parent's resource limits. Configure the host supervisor to put the
capture in that child before entering the worker sandbox. The supervisor owns placement so the worker can run
`gm look shell` without access to the host's user systemd bus.

Set `capture_parent` to the verified parent for the fleet and run this block from the updated checkout.

```sh
(
  set -eu
  case "${capture_parent:-}" in
    ogm-agents.slice|ogm-games.slice) capture_unit="${capture_parent%.slice}-capture.slice" ;;
    *) echo 'set capture_parent to ogm-agents.slice or ogm-games.slice' >&2; exit 1 ;;
  esac
  unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  install -d -m 0755 "$unit_dir"
  unit_tmp=$(mktemp "$unit_dir/.$capture_unit.XXXXXX")
  trap 'rm -f -- "$unit_tmp"' EXIT
  install -m 0644 "ops/patches/$capture_unit" "$unit_tmp"
  mv -f -- "$unit_tmp" "$unit_dir/$capture_unit"
  systemctl --user daemon-reload
  systemctl --user show "$capture_unit" -p FragmentPath -p CPUQuotaPerSecUSec
)
```

Confirm the printed `FragmentPath` names the installed unit and `CPUQuotaPerSecUSec` represents three CPU seconds per
second. During a real worker capture, use `/proc/<pid>/cgroup` for the worker and browser to confirm both run beneath
the selected child. Check its `cpu.max` and the applicable `memory.max` and `pids.max` values in that hierarchy.
If the host periodically moves worker processes between cgroups, confirm placement across one of those passes.

### Retire host stills

Workers run `gm look shell --dist <game-dist> --out <round-stills>` in the capped environment and attach the stills
to their review round. Blobs' `playArea.tap` supplies the default journey. For a specific mode, pass its journey
with `--tap` and use a separate output directory. For an independent production play check and its signed-in shell
stills, use `ops/bin/ogm-qa-game-play --game <slug>` on the host.

Update both fleet prompts to have workers capture and attach stills. On the Executor host, remove the dormant
stills branch, stills judge, and Blobs mode fan-out from `host-steps.sh` using the
[Executor cutover](../../ops/patches/og-retire-stills.md). Launch Codex visual work with
`codex-launch.sh --capture <og|core> <ticket>` so the supervisor places it in the capped child before sandbox entry.
The launcher retains that placement for retries and resumes.

## Start, stop, logs

```
systemctl --user status 'ogm-*'
systemctl --user restart ogm-api            # one unit
systemctl --user restart 'ogm-*'            # all of them
journalctl --user -u ogm-api -f             # follow one unit
journalctl --user -u 'ogm-*' --since -1h    # everything recent
```

Stopping or restarting the API waits up to 3 minutes for a running publish and keeps serving meanwhile. Run
`ops/bin/ogm-host-setup.sh` once after an update from before #3694, so the installed unit allows that time.

Builder daemons run as `ogm-aiur@<slug>`, one per active game, at most four live; several daemons can share one instance
repository and each checks only its own `games/<slug>/` out of it. The API's fleet manager (`@ogm/builder`) renders
`~/.local/share/ogm/daemons/<slug>/` and `~/.config/ogm/env/ogm-aiur@<slug>.env`, starts the
unit on the first admitted job and stops it after 30 min with no active job; stopping keeps `workspaces/`. Each daemon
is registered in `~/.aiur/remote-instances.yaml` with a read token, so
`~/github/aiur/scripts/aiurdev --instance <slug> status` works without the cookie.

Two launchers exist for the same daemon: `ops/systemd/ogm-aiur@.service` runs `%h/github/aiur/scripts/aiurdev run
--container` (what the fleet manager starts), and `ops/bin/ogm-run aiur <slug>` runs `~/.local/bin/aiur run --container`.
Setup step 3 links `~/.local/bin/aiur` to `~/github/aiur/scripts/aiurdev`, so both start the same checkout. Which one is
canonical is open (setup-site plan, open question 3) until Kevin answers.

### Which agent a new task gets

An admin sets this in the app under Settings > Agents: how to pick, the order of the agents, and the model for each size
of task. The API keeps the rules in its database, in the words of aiur's own config (`account_selection`, `priority`,
`routing`), and writes them to `OGM_AGENT_RULES_FILE` (default `~/.local/share/ogm/agent-rules.json`) after each change
and at its start. `codex-launch.sh` asks `ops/bin/agent-pick.py`, which also reads the launcher's own usage meters. A
task's size is its `complexity:1` to `complexity:5` label, or 3 without one. Without the file the launcher works as
before. Nothing here writes an `.aiur/config`.

The launcher needs [its patch](../../ops/patches/codex-launch-agent-rules.patch) once. Patch a copy and move it over the
live file, since bash reads a running script as it goes:

```sh
launcher="$HOME/.aiur/repo/its-everdred/open-game-maker-2000/executor/codex-launch.sh"
cp "$launcher" "$launcher.new"
patch --batch --forward --fuzz=0 "$launcher.new" ops/patches/codex-launch-agent-rules.patch
bash -n "$launcher.new" && chmod --reference="$launcher" "$launcher.new" && mv "$launcher.new" "$launcher"
```

Test the patched copy before the `mv`: `bash "$launcher.new" --dry-run core <ticket>` starts nothing. Without saved rules
its command is the same as that of `"$launcher" --dry-run core <ticket>`; once an admin has saved a change it also prints a
`rules:` line. To try rules nobody saved, put them in a file and set `OGM_AGENT_RULES_FILE` to it for that one command.

The first task the patched launcher starts leaves `agent-rules.json.launcher` beside the rules; a dry run does not. The app
shows New tasks only when that mark is there, so the page never offers rules that nothing follows. Remove the mark if you put an
unpatched launcher back.

**The rules and Build quality.** The rules win. The launcher starts a worker with its model and effort, and a worker can't
change either for itself. Build quality (Budget) is each maker's own choice and the launcher never reads it: an agent sees
it with `gm energy`, only on a job with a bundle from the app, and it then decides what the agent does, such as leaving out
optional work or asking before paid generation. So "Best" does not raise a rule's effort, and "Save" does not lower it.
From strongest to weakest: `CODEX_MODEL`, `OGM_CLAUDE_MODEL` or `OGM_CLAUDE_EFFORT` set for that one start, then the
rule, then the launcher's own default. `CODEX_EFFORT` counts only with `CODEX_MODEL` or on a `role:ui` or `role:design`
ticket.

**The rules and Stop agents.** Agent plans > Stop (Budget) is checked by the fleet tick before each start, not by the
launcher: it needs [its own patch](../../ops/patches/fleet-tick-cost-stop.patch), and a launcher run by hand still starts.

### App work while Aiur is paused

The Executor's `ogm-fleet-tick.timer` runs every ten minutes. In GitHub work runner mode, the tick discovers runnable
app tickets with `gm work ingest --state <file> --json` after processing fleet requeues and gives them first place in the
launch queue. App work starts past the PR brake, a freeze and the load limit, and may use two worker places over the cap
(#3756). The ownership, dependency, memory and Zomboid checks still hold it. Discovery-created rows carry the reserved
`--app-intake` marker, which the tick strips before launch and uses to recheck eligibility across ticks. Manual rows and
PR requeues keep their existing options.

App work doesn't wait for that tick (#3313). When the API queues a ticket or posts a message to one, it writes
`$OGM_RUN_LOGS_DIR/app-wake`. `ogm-app-wake.path` watches for that file in `~/.local/state/ogm/codex-driver` and starts
`fleet-tick.sh --app`: one launch pass over app work only, under the tick's lock and with the same checks. Fleet rows
stay in the queue for the tick. If every worker place is taken or memory is low, the pass checks the host every
15 seconds and starts the work when there is room; after nine minutes the tick takes over.

A creator's "needs changes" answer reaches an open ticket as an app message. Discovery turns new messages into an
`--app-message` row, which starts the ticket's worker again with them, ahead of new work. The row stays queued while the
ticket is running or on hold. It is dropped once a worker has read the messages. If three launches fail, or another
coordinator owns the ticket, the row is dropped and `exec-attention.txt` gets an `app-message` line. `work-ingest.json`
in the scratch directory records the messages already queued.

The load pause rule skips workers for app requests (#3756).

After a New Game's plan, its children (`ogm:planner-child`) start by themselves, in the order they were filed and within
the worker limit. The app links each child to the request issue as blocked and removes the link when it gives the child a
job slot; the tick holds a child while that link exists, even after the request closes. A test game's children stay
`agent:parked` and never start.

Stop in the app closes the ticket and labels it `agent:cancelled`. Each tick stops a worker still running on such a
ticket, including one that was still starting when Stop was pressed.

The API decides who may ask before a ticket exists. It files work only for the game's owner, a maker with Edit access or
a platform operator, and a player's bug report waits for the owner's approval. The tick trusts the `source:app` label,
which only repository collaborators can set, and drops a ticket another coordinator claimed with an `own:` label.

After the core deploy, apply the [app intake patch](../../ops/patches/fleet-tick-app-intake.patch) and then the
[app wake patch](../../ops/patches/fleet-tick-app-wake.patch) from the trusted core checkout, once each. The timer's
Python script lives in the Executor's scratch directory. Stop the timer and acquire the tick's lock to let in-flight work
finish before changing the file. If the dry run says a patch was previously applied, it is already installed. If it fails
for another reason, reconcile the patch with the current host script before installing it. The commands below install the
second; set `fleet_patch` to the first on a host without it.

```sh
fleet_state="$HOME/.local/state/ogm/scratch"
fleet_patch="$PWD/ops/patches/fleet-tick-app-wake.patch"
systemctl --user stop ogm-fleet-tick.timer
flock "$fleet_state/fleet-tick.lock" bash -s -- "$fleet_state" "$fleet_patch" <<'SH'
set -eu
patch --batch --forward --fuzz=0 --dry-run -d "$1" -p1 < "$2"
patch --batch --forward --fuzz=0 -d "$1" -p1 < "$2"
SH
systemctl --user start ogm-fleet-tick.timer
```

Then install the wake units with the tick's own environment, after the patch: without it, a wake runs a whole tick.
`ops/bin/ogm-host-setup.sh` installs them too, but on a host that runs only some OGM units it would enable the rest.

```sh
user_units="$HOME/.config/systemd/user"
grep '^Environment=' "$user_units/ogm-fleet-tick.service" |
  sed '/^\[Service\]$/r /dev/stdin' ops/systemd/ogm-app-wake.service > "$user_units/ogm-app-wake.service"
cp ops/systemd/ogm-app-wake.path "$user_units/"
systemctl --user daemon-reload
systemctl --user enable --now ogm-app-wake.path
touch "$HOME/.local/state/ogm/codex-driver/app-wake"
```

Within a minute `fleet-tick.log` has an `app wake: launched=` line.

Run `gm work ingest --ready-only --json` to inspect pending app work without changing state. On the next tick, check
`fleet-tick.log` in the scratch directory for `APP INTAKE prioritized` and a launch or a held queue line before regular
fleet work. From the signed-in preview as a QA maker, complete New Game through Make the plan. Confirm the planner gets
a worker without a queue edit, closes, leaves its children `agent:parked`, and adds the Build Order to the request parent.
File an editor-chat change and verify that the new ticket reaches a worker without a queue edit.

To roll back, run `systemctl --user disable --now ogm-app-wake.path`, stop the timer and repeat the locked patch commands with `--reverse` in place of `--forward`.
After the reverse patch succeeds, remove discovery-created rows inside the same locked block before restarting the timer.
The tickets stay available for future intake, but a removed `--app-message` row needs a manual `--resume` row. Preserve every manual and requeue row.

```sh
queue="$1/nuc-launch-queue.txt"
if [ -f "$queue" ]; then
  sed -i -E '/^(og|core) [1-9][0-9]* (--app-intake|--resume --app-message)$/d' "$queue"
fi
```

### A first build lands by itself

When the worker of a new game's first playable has ended and its pull request is ready, the studio API merges it and
publishes it to the game's own draft (#5211). It looks once a minute and merges only the exact head it checked: `required`
and, in a shared repository, `ogm/boundary` passed, every changed file is the game's own, no other check is red or
running, no conflict, no run of its worker going on, and no `hold*` label on the pull request or its ticket. The maker then opens the built game and gets "Your game is playable". Nothing goes to
players, and a game that is already listed is left alone. An approved edit is merged by the same rule.

- It is off until `OGM_LAND_FIRST_BUILDS=true` stands in `api.env` and the API has restarted. Off, nothing of a first build
  is merged or published, also one that had begun. Approved edits don't read it.
- To stop one: put a `hold` label on the pull request. Taking it off lets the merge go on.
- A merge GitHub refuses for an hour, or a publish that fails twice 20 minutes apart, files one repair ticket and the task
  says Stopped (`agent:error`). After a failed merge a new push with `agent:ci-wait` is tried again; after a failed
  publish, a build somebody publishes with the merge in it counts.
- `OGM_PUBLISH_COMMAND` in `api.env` names a host program that runs `gm` for these publishes, so the build doesn't run in
  the API's own slice. It is called with gm's path and arguments and keeps stdout for gm. Exit 75 says that another publish
  of the game ran while it waited: the API looks again. Empty: the API runs `gm` itself.

A change that the owner or an administrator asked for in the editor's chat is an approved edit too (#4981): the thumbs up on the last step of its
review track (`review/tracks/<track>.json` in the approved commit) merges, publishes and releases it. A thumbs up on an
earlier step approves a picture or a trial and sends nothing; the log says `chat_edit_not_sent`. In a private game the
change ends in the game its maker opens. A publish that ends with exit 75 is looked at again five minutes later.

An approved edit of a listed game goes out only while nobody plays it (#5324): the API asks before it publishes the edit,
and, where production is another server, once more after the build, before production gets it. `OGM_PLAY_CHECK_COMMAND` in `api.env`
names the host program that knows: **the same one the host's own release script asks**, so the two never disagree. It is
called with the game's id and short name. Exit 0 says nobody plays, 75 that somebody does, and anything else, or no answer
within a minute, that it can't tell. On everything but 0 the edit waits, the card says so, and the API asks again every
minute. After two hours the log says `promotion_still_waits` and `OGM_ASSET_CDN_ATTENTION` gets one line; the edit goes on
waiting. Empty counts as "can't tell", so set it before you release this, or no approved edit of a listed game goes out.
First builds of new games don't ask.

## Status

```
ops/bin/ogm-status            # units, placeholders, listeners, disk, sizes, backup, ingress
ops/bin/ogm-status --json
ops/bin/ogm-status --check    # exit 1 on a failed unit, a STRAY listener, a missing service build, or a backup over 48 h
```

It prints names and sizes only, never env values. A listener is `STRAY` when an OGM process (any process in an `ogm`
cgroup), or a `python3 -m http.server`, listens on anything but `127.0.0.1` or `[::1]`. Stray listeners are reported,
not killed: stop the process that owns the pid.

## Placeholders

`PLACEHOLDER <service>` in the journal means `ops/bin/ogm-run` found no build (or no setup) for that unit and is
idling. Node units run the file their package's `start` script names; `ogm-status --check` reports a missing one, and a
unit still idling after its build lands. It clears when the unit restarts. drive-sync waits for the Drive setup steps in
`~/remind.md`. `ogm-aiur@<slug>` has no placeholder: a failing preflight keeps it from starting, and the reasons
are on its `game_daemons` row.

## Env files and rotation

Each unit reads `~/.config/ogm/env/<unit>.env` (mode 0600). Create one with
`pnpm --filter @ogm/config exec ogm-env-init <unit>`. The commit unit is the exception: it reads `ogm-commit.env`,
copied from `services/commit/ops/ogm-commit.env.example` ([services/commit/README.md](../../services/commit/README.md)). Secrets shared between units (for example
`OGM_WS_TOKEN_SECRET` for api and rooms) are copied from whichever unit file already holds them.
The API file must set `OGM_APP_ORIGIN`, `OGM_COMMIT_INTERNAL_URL`, and `OGM_COMMIT_SERVICE_TOKEN`;
`OGM_GAME_TEMPLATE_REF` defaults to `game-2d@1` when left blank. Job admission defaults each member to
`OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD=5000000` and resets that allowance at midnight in
`OGM_RESET_ZONE_DEFAULT` (the host's IANA time zone when blank). The instance budget settings (Admin) override both defaults.
`OGM_CREATOR_JOB_LIMIT` sets the maximum concurrent in-flight jobs per creator across games. It defaults
to 1; set it to 0 to disable the limit. Queued jobs start when the creator has room under the limit.
`OGM_TESTER_NEW_GAMES_PER_DAY` limits each non-admin creator's game creations and New Game requests per day in the instance's
reset zone; it defaults to 1. A provisioning retry uses its existing game record and does not consume another slot.
Set it to a positive integer in `api.env` and restart the API to change it. Admins and maintainers are exempt.
Games flagged as test and their New Game jobs are excluded from this daily count, including the QA maker's viewport smoke tests.
`OGM_NEW_GAME_PLAN_TICKET_LIMIT` sets the automated planner's maximum child tickets per game, defaulting to 1 for the
starter scope. Set a positive integer in `api.env` and restart the API to change the limit for new plans.
`OGM_OFFERS_AS_COMMITS=true` lets a copy offer its scenes, presets, fights, assets and code with its design (#4912). Off until
the full run is accepted: leave it unset. Any other value is off too, and a copy then offers design changes only, as before.
Turning it off stops new offers only. One that was sent while it was on can still be taken, and what was taken still goes
into Main; its owner declines it to stop it.
Merging a taken offer in git and undoing that merge exclude each other within one API and one commit service. Run one of
each for a database: a systemd restart ends the old process before it starts the new one, so never start a second one by
hand beside it.
`OGM_GAME_CONVERSATION=on` lets a game's editor and play chats answer its owner (studio API only; off by default); an
admin or a member with edit or play access gets 403 `conversation_owner_only` and no model call. Each
message gets one tool-free turn from the signed-in CLIs in `OGM_GAME_CONVERSATION_BACKENDS` order (default
`claude,codex`; `kind:<login home>` picks a login, such as `claude:<home>/.claude-2`), so a login at its usage floor
hands the turn to the next. A `codex` entry with no home runs in `<home>/.local/state/ogm/conversation-codex`, created
at API start with only an `auth.json` link to `<home>/.codex/auth.json`: the shared `.codex` state makes Codex take
~105 s to start, past the 60 s turn. A `claude` entry runs the chats' own copy of
the CLI, `<home>/.local/state/ogm/conversation-claude/claude`, because every open Claude session updates the shared one and
leaves it missing for some seconds. The API renews a copy older than 30 days when it starts; delete the file and restart
the API to do it now. The API logs each failed backend (`conversation_backend_failed`, with its message
and `ms`) and a fallback's answer (`conversation_backend_answered`). A maker can send 60 messages and 20 pictures an
hour, and `OGM_GAME_CONVERSATION_DAILY_TURNS` (default 200) caps their answered turns per 24 hours. The instance owner
(`OGM_INSTANCE_OWNER_ID`), admins and maintainers have none of these limits (Kevin, 2026-12-22). They wait only after 20
messages in one minute, also in a task's chat, until that minute is over: nobody writes this fast, but a page that sends
by itself does. When one of them passes 500 answers in 24 hours, counted since the API started, it logs
`conversation_sender_busy` with their user id and no message text: look for such a page.
`OGM_GAME_CONVERSATION_CHANGES=on` (default off) lets the owner's editor chat on main change the game's declared settings
at once, with Undo; everything else stays a task. A wish that no setting could do is logged as
`conversation_change_missing`. While an owner has the
editor's chat open, up to two `claude` programs (about 135 MB each) wait for a message; they end 90 seconds after the last
chat closed, and none starts with less than 1.5 GB free. `conversation_model_timed` gives each answer's `ms` and how much of it was the CLI's own
start (`startMs`).
The turn's estimated cost is kept on the turn. In the owner's editor chat on main, an answer the agent marks
as a change request starts one job (`chat:<turn>`, counted against the owner's allowance); no other chat answer files
work. Images the owner attaches are re-encoded to WebP and passed to the CLI with the turn.
The same switch answers New Game's talk step without aiur. Each draft message gets one turn, and the turn that agrees the
plan stores the scope. The API checks the daily allowance, platform cap and Energy limits before every turn, reserving
$0.10 while it runs. It records the turn's reported cost (or the successful CLI's estimate when unavailable), and charges
$0.10 for an unknown failed turn. Charges remain on the day the turn started, even after a draft is abandoned. The
per-draft maximum turn count still uses $0.10 per turn. A budget refusal leaves the existing conversation available.
With the switch off, starting a New Game draft returns 503 `draft_scope_unavailable`.

While aiur is off, the owner's Executor thread (the pinned chat bar and the Executor conversation) is the app's own:
each message is stored and answered on the same backends when `OGM_GAME_CONVERSATION=on` (capped by the same
`OGM_GAME_CONVERSATION_DAILY_TURNS` value, counted separately). A message a restart left unanswered is handed over at
the next start. A pointed-element comment, an ask the answer marks for the Executor, a failed answer, or any message when
the chats are off is appended to `OGM_EXECUTOR_INBOX` (such as `<home>/.local/state/ogm/scratch/exec-attention.txt`)
as `<UTC> chat <pos> <text> [Sent from Open Game Maker: …] [attachments: sha256:…]`; attachments are blob-store hashes.
The inbox line only wakes a reader; set the variable once something follows that file. Every message handed over also
waits in the database, with or without an inbox. Without one, the chat says that the message is saved and the answer
comes later.

On the host, `gm executor waiting` lists the waiting messages with their `<pos>`, and
`gm executor answer <pos> "<text>"` puts the answer in the same chat (an open voice call speaks it). Keep
`gm executor status "<text>"` current with a few plain lines on what is being worked on: the chat answers "what are you
working on?" from that note alone and says how old it is. Until it is set for the first time, the chat says that it has
no note. Put nothing private in it. The command calls `/internal/executor-thread` on the private API port with
`OGM_INTERNAL_TOKEN` from `api.env`.

With `OGM_EXECUTOR_INBOX` set, a player's bug report that the owner approves is appended to the same file as
`<UTC> report <report id> game <game id> approved`, and no repair job starts. The line holds no player name or text; the
Executor opens the report by its id. If the file cannot be written, the card stays open and the owner sees that the answer
did not send. After a failed database commit the same report can be there twice.

Deploy the API, commit service, CLI and builder hook template together before enabling a private audience.
The API refreshes fleet-managed hooks at startup. Install the updated hook and its matching asset stager for
separately registered publishers so they use `assetVisibility` and pin all three asset inventories. Set
`OGM_INSTANCE_AUDIENCE=private` in `api.env` and restart the API. This requires scoped game grants
(`OGM_REQUIRE_GAME_GRANTS` defaults to `true`). Listed releases can include private assets
whose licences prohibit redistribution when their entries declare private rights and their manifests have private
or omitted audiences. `public` is the default when the value is blank or omitted. A public instance refuses these
assets in listed releases.

The commit file must also set the shared `OGM_INTERNAL_TOKEN` so boundary checks can read active repositories and
creator PII terms. The Aiur Executor's unit needs the same `OGM_INTERNAL_TOKEN`: it reads a New Game request's private
context through the API's `/internal/new-game` routes, can mint a scoped one-hour token for the worker it starts, and
puts neither credential in the parent issue ([New Game request parent issue](../reference/new-game-request.md)).
Before starting the API and games host, generate a separate `OGM_ARTIFACT_PROOF_SECRET` and set the same value in
`api.env` and `games.env` (mode `0600`). Each service exits at startup if its key is missing or invalid and names
its env file in the error. The key is required even while the legacy routes are enabled. Build the games host with
the frame runtime. Restart both services after changing the key, then verify signed-in play to confirm the values agree.

The service rollout preserves existing signed-in draft, preview and live links while the current web shell is deployed.
Keep `OGM_REQUIRE_GAME_GRANTS` enabled throughout. After the services update, verify signed-in play in an authorized
preview of the authenticated web shell. Include builds that load assets on demand and play media. Deploy the
verified shell and confirm its revision in `ogm-build.json`. Verify a signed-in game, preview and live build request
bytes through the app. Confirm that no [approved player-owned data adapter](../reference/owned-game-data.md) still
relies on `/d/` for its integrity-pinned script. Set `OGM_ENFORCE_FRAME_ASSET_AUTH=true` in both `api.env` and
`games.env` and restart both services. This disables the legacy grant endpoint and denies the old games-host asset URLs. Reload tabs that still
use the previous shell. Games built with an older SDK can download planned assets twice until they are rebuilt
with the current SDK.
Each proof is restricted to one method and path and expires after 30 seconds. Replay tracking is local to a games-host
process, so a captured proof could be replayed after a restart or against a second instance before it expires. Keep
service-to-service traffic private and do not log request headers.
`OGM_BLOCKLIST_FILE` defaults to `$OGM_DATA_DIR/blocklist.txt`. Set
`OGM_GITHUB_WEBHOOK_SECRET` when GitHub pull-request webhooks are exposed; the 60-second poller remains active as the
fallback when it is blank.

### Per-unit values

`ogm-env-init` generates the secrets. These are the non-secret values a new host fills in each file, from the
`[unit]` tags in `.env.example`; an optional name has a default or turns its feature off when blank. Paths are absolute (systemd does not expand
`~`).

| Unit file        | Fill                                                                                                                                                                                                                                                                                                                                                                     | Optional                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api.env`        | `OGM_API_PORT`, `OGM_PUBLIC_ORIGIN`, `OGM_APP_ORIGIN`, `OGM_GAMES_ORIGIN`, `OGM_DATA_DIR`, `OGM_BLOB_ROOT`, `OGM_ROOMS_INTERNAL_URL`, `OGM_COMMIT_INTERNAL_URL`, `OGM_INSTANCE_REPO` (`owner/repository` for creator games), `OGM_BUILDER_BOT_LOGIN`, `OGM_INTAKE_BOT_LOGIN`, `OGM_VAPID_SUBJECT`; tokens you obtain: `OGM_BUILDER_BOT_TOKEN`, `OGM_INTAKE_GITHUB_TOKEN` | `OGM_PUBLIC_ASSET_ORIGIN` ([public app origins](api-own-origin.md)), `OGM_PUBLIC_API_ORIGIN` and `OGM_AUTH_COOKIE_DOMAIN` (left empty), `OGM_INSTANCE_OWNER_ID`, `OGM_GAMES_ROOT`, `OGM_ASSETS_ROOT`, `OGM_INTAKE_DIR`, `OGM_VOICE_HOST_INTERNAL_URL`, `OGM_VOICE_WS_URL`, `OGM_BUILDER_WORKSPACES_ROOT`, `OGM_VAPID_KEY_FILE`, `OGM_GAME_TEMPLATE_REF`, `OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD`, `OGM_CREATOR_JOB_LIMIT`, `OGM_RESET_ZONE_DEFAULT`, `OGM_ANALYTICS_RETENTION_DAYS`, `OGM_REPORT_BUNDLE_MAX_BYTES`, `OGM_UPLOAD_MIN_FREE_GB` (free disk space below which `gm publish` from outside is refused, 50), `OGM_NARRATION_CONCURRENCY`, `OGM_INTAKE_SWEEP_SECONDS`, `OGM_WORK_RUNNER` (`github` default, or `aiur`), `OGM_REVIEW_CARDS_DIR` ([review cards without aiur](#review-cards-without-aiur)), `OGM_RUN_LOGS_DIR` (the worker launcher's per-ticket state folder; the owner's task chats read each run's history from it, and the task window its [stills](worker-stills.md)), `OGM_CHAT_POLL_MS`, `OGM_GAME_CONVERSATION`, `OGM_GAME_CONVERSATION_BACKENDS`, `OGM_GAME_CONVERSATION_DAILY_TURNS`, `OGM_EXECUTOR_INBOX`, `OGM_COMMAND_POLL_MS`, `OGM_DESIGN_DEFAULT_MS`, `OGM_VOICE_QUESTIONS_AT`, `OGM_AGENT_SIGN_IN` (`1` lets an agent sign in as a user; off when blank), `OGM_ALLOWED_EMAILS`, `OGM_MAINTAINER_EMAILS`, `OGM_QA_AIUR_RELEASE_DIR`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `SMTP_URL`/`SMTP_FROM`, `OGM_QA_EMAILS` |
| `rooms.env`      | `OGM_ROOMS_PORT`, `OGM_GAMES_ORIGIN`, `OGM_API_INTERNAL_URL`                                                                                                                                                                                                                                                                                                             |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `games.env`      | `OGM_GAMES_PORT`, `OGM_GAMES_ROOT`, `OGM_APP_ORIGIN`, `OGM_API_INTERNAL_URL`                                                                                                                                                                                                                                                                                             | `OGM_GAMES_SW` (defaults to the workspace's built `packages/host/dist/game-cache.js`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `voice-host.env` | `OGM_VOICE_PORT`, `OGM_VOICE_INTERNAL_PORT`, `OGM_API_INTERNAL_URL`, `OGM_VOICE_PROVIDER` (`fake`)                                                                                                                                                                                                                                                                       | Live only: `OGM_VOICE_LLM`, `OGM_VOICE_CLEANUP_ROOT`, and `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID` or `OPENAI_API_KEY`; tuning: `OGM_VOICE_MAX_SESSIONS`, `OGM_VOICE_RENDER_DIR`, `OGM_VOICE_NARRATION_ENABLED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `intake.env`     | `OGM_ASSETS_ROOT`, `OGM_STATE_DIR`                                                                                                                                                                                                                                                                                                                                       |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `drive-sync.env` | none; the worker reads `~/.config/ogm/drive-sync.toml` and `drive-sa.json` (`scripts/py/drive-sync/README.md`)                                                                                                                                                                                                                                                           |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `backup.env`     | `OGM_DATA_DIR`, `OGM_BLOB_ROOT`, `OGM_BACKUP_TARGET`                                                                                                                                                                                                                                                                                                                     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `ogm-commit.env` | `OGM_COMMIT_PORT`, `OGM_DATA_DIR`, `OGM_API_INTERNAL_URL`, `OGM_PLATFORM_ISSUE_REPO`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`, `OGM_BUILDER_BOT_LOGIN`                                                                                                                                                                                                            | `OGM_BLOCKLIST_FILE`, `OGM_GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `repair.env`     | `OGM_API_INTERNAL_URL`, `OGM_GAMES_ROOT`; no unit runs `services/repair` yet                                                                                                                                                                                                                                                                                             |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `core-bump.env`  | `OGM_CORE_BUMP_REPOS`, `OGM_CORE_BUMP_CORE_REPO`; the App credentials come from `ogm-commit.env`                                                                                                                                                                                                                                                                         | `OGM_CORE_BUMP_CORE_BRANCH`, `OGM_CORE_BUMP_WORK_DIR`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Names read by more than one unit must hold the same value in each file:

| Name                                                                         | Files                                                                 |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `OGM_DATA_DIR`                                                               | `api`, `backup`, `ogm-commit`                                         |
| `OGM_BLOB_ROOT`                                                              | `api`, `backup`                                                       |
| `OGM_GAMES_ROOT`                                                             | `api`, `games`, `repair`                                              |
| `OGM_APP_ORIGIN`                                                             | `api`, `games`                                                        |
| `OGM_GAMES_ORIGIN`                                                           | `api`, `rooms`                                                        |
| `OGM_ASSETS_ROOT`                                                            | `api`, `intake`, `ogm-commit`                                         |
| `OGM_API_INTERNAL_URL`                                                       | `rooms`, `voice-host`, `ogm-commit`, `repair` (the API's port)        |
| `OGM_BUILDER_BOT_LOGIN`                                                      | `api`, `ogm-commit`                                                   |
| `OGM_WS_TOKEN_SECRET`, `OGM_ROOMS_INTERNAL_SECRET`                           | `api`, `rooms`                                                        |
| `OGM_VOICE_TOKEN_SECRET`, `OGM_VOICE_INTERNAL_SECRET`                        | `api`, `voice-host`                                                   |
| `OGM_COMMIT_SERVICE_TOKEN`                                                   | `api`, `ogm-commit`                                                   |
| `OGM_INTERNAL_TOKEN`                                                         | `api`, `ogm-commit`, `repair`                                         |
| `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY_PATH` | `ogm-commit`, `core-bump` (the core-bump unit loads `ogm-commit.env`) |

The API's internal URLs carry the other units' ports: `OGM_ROOMS_INTERNAL_URL` uses `OGM_ROOMS_PORT`,
`OGM_VOICE_HOST_INTERNAL_URL` uses `OGM_VOICE_INTERNAL_PORT`, `OGM_COMMIT_INTERNAL_URL` uses `OGM_COMMIT_PORT`.
`ogm-env-init` writes every `[shared]` name into every file; a unit ignores the ones it does not read.
`AIUR_ERLANG_COOKIE` and `GITHUB_TOKEN` (`[aiur]`) go in `~/.aiur/.env`; the fleet writes them into each
`ogm-aiur@<slug>.env`. `AIUR_API_URL` and `AIUR_API_TOKEN` are read by no unit today, and
the `[gm]` names belong to the `gm` CLI, not a unit.

The fake voice provider is the no-spend default. Enabling ElevenLabs is an operator spending decision: dictation uses transcription credits, two-way voice uses conversational-AI credits, and separately enabled narration uses text-to-speech credits. The host sets provider audio recording off and keeps no local audio or transcript; only final text enters normal chat retention. Keep `OGM_VOICE_CLEANUP_ROOT` on durable storage so provider cleanup survives a service restart. `OGM_VOICE_PROVIDER=openai_realtime` moves dictation and two-way voice to OpenAI, billed to `OPENAI_API_KEY`; narration stays on ElevenLabs.

### Rotation

`ogm-env-init` only generates a secret no unit file holds yet, and `--force` keeps existing secrets while blanking
non-secret values. To rotate a secret, replace its value by hand in every file that has it, then restart those units:

```
grep -l '^OGM_SESSION_SECRET=' ~/.config/ogm/env/*.env   # which files
openssl rand -hex 32                                    # new value; paste it into each file
systemctl --user restart ogm-api
```

## Sign-in and users

The sign-in allow list is data, not config: table `allowed_users` holds a lowercase email, its role (`player`,
`maker`, `admin`), who added it and when. Manage it at `<app-origin>/settings/people` — add an
address with a role, change a role, remove an address (which ends its sessions) or resend the invite mail. Each
addition mails a link to the "You're invited" page through the instance's mail sender, where the person signs in, and
the one URL to share with testers is `<app-origin>/login`.

`OGM_ALLOWED_EMAILS` and `OGM_MAINTAINER_EMAILS` seed that table on the first start only: the allowed addresses
become makers and the maintainers become admins. Editing either list afterwards changes nothing.
`OGM_MAINTAINER_EMAILS` also keeps its own break-glass platform role, so a lost admin login is repaired by listing
the address there and restarting the API. An address that is not on the list gets the same neutral answer as one
that is, and no mail is sent to it.

Agent access proof follows the signed-in session, including its normal renewal. When an editor chat
session lacks proof, the composer keeps the message and offers confirmation by passkey or email code before sending.
The fixed internal QA accounts still have their 24-hour session limit.

## Ingress

See [ingress.md](ingress.md): `ops/bin/ogm-ingress.sh` mounts 8443 and 10000 on Tailscale, after Kevin's operator hand
step.

## Mock broker on the Executor host

If the Executor still starts its own `mock-broker.py`, follow the [scope patch and refusal check](../../ops/patches/ogm-mock-broker-scope.md).
Keep that broker as the only active instance until the host switches to the `ogm-mock-broker` unit.

## Run the voice host

The live stack runs its services as detached processes started by the Executor's auto-update, not as the systemd
units above, so the voice host has its own control script that follows the same pattern: env from
`~/.config/ogm/env/voice-host.env`, log in `~/ogm-stack.voice-host.log`, the browser socket on `OGM_VOICE_PORT`
(40400) and `/healthz` plus the API's internal calls on `OGM_VOICE_INTERNAL_PORT` (40401), both on `127.0.0.1`.

```
ops/bin/ogm-voice-host check-env   # names every missing or mismatched setting, never a value
ops/bin/ogm-voice-host build       # Mix deps + prod release in services/voice-host (needs mise and GitHub)
ops/bin/ogm-voice-host start       # check-env, start, wait for /healthz
ops/bin/ogm-voice-host restart     # now, cutting live calls
ops/bin/ogm-voice-host deploy      # what a deploy runs: drain, then restart, only when the voice code or env changed
ops/bin/ogm-voice-host drain       # refuse new sessions; wait for live ones to end (OGM_VOICE_DRAIN_SEC, 600)
ops/bin/ogm-voice-host ensure      # restart only when /healthz does not answer as the voice host
ops/bin/ogm-voice-host health
```

The start command creates a missing cleanup directory with mode `0700`; `check-env` reports a missing or insecure directory. Fix an existing directory with `chmod 700` before starting.

One-time host settings (`check-env` lists whichever are still missing):

- `voice-host.env`: `OGM_VOICE_TOKEN_SECRET` and `OGM_VOICE_INTERNAL_SECRET` copied from `api.env` (they must match),
  `OGM_API_INTERNAL_URL=http://127.0.0.1:<OGM_API_PORT>`, and for live voice `OGM_VOICE_PROVIDER=elevenlabs_agents`,
  `OGM_VOICE_LLM` (the agent's model), `OGM_VOICE_CLEANUP_ROOT` (a durable directory such as
  `~/.local/state/ogm/voice-cleanup`, mode `0700`) and `ELEVENLABS_AGENT_ID` (the host does not read `OGM_VOICE_AGENT_ID`).
  For OpenAI set `OGM_VOICE_PROVIDER=openai_realtime` and `OPENAI_API_KEY` instead; `ELEVENLABS_API_KEY` is then needed
  only when `OGM_VOICE_NARRATION_ENABLED=true`.
- `api.env`: `OGM_VOICE_HOST_INTERNAL_URL=http://127.0.0.1:40401` and
  `OGM_VOICE_WS_URL=wss://<tailnet-host>:8443/ws/voice`; restart the API after.
- Ingress: `ops/bin/ogm-ingress.sh` mounts `/ws/voice` on 8443 beside `/` and `/ws/rooms`.

Auto-update wiring, in the Executor's `auto-update.sh` (`$STACK` is the stack checkout):

- For gap-free API restarts, install the rollback guard and socket units in the order described in
  [API socket activation](../../ops/patches/ogm-api-socket-activation.md). The guard must be running before setup
  enables the sockets, so rollback to an older API can reclaim both ports.

- In `update_ogm`, after the `pnpm -r ... build` succeeds:
  `(cd "$STACK" && ops/bin/ogm-voice-host build > "$HOME/ogm-stack.voice-build.log" 2>&1) || log "ogm: voice host build FAILED (~/ogm-stack.voice-build.log)"`
- At the end of `restart_services` (#2285: `deploy`, not `restart`, so a deploy does not cut a creator's call):
  `"$STACK/ops/bin/ogm-voice-host" deploy >> "$HOME/ogm-stack.voice-host.log" 2>&1 || log "ogm: service voice-host DOWN after restart (~/ogm-stack.voice-host.log)"`
  It leaves the host running unless a path in `ops/voice-paths` or `voice-host.env` changed since the host started
  (recorded in `~/.local/state/ogm/voice-host/started-from`). When one did, the host stops taking new calls and the
  step waits until the live ones end, up to 10 minutes, before it restarts; the browser reconnects a call the restart
  still cuts once.
- In the main loop, once per pass:
  `"$STACK/ops/bin/ogm-voice-host" ensure >> "$HOME/ogm-stack.voice-host.log" 2>&1 || log "ogm: voice-host down and restart failed"`

## Backup

`ogm-backup.timer` runs `ops/backup/backup.sh` nightly at 03:30 (`Persistent=true`, so a missed run happens at the next
boot). It reads `~/.config/ogm/env/backup.env` (systemd does not expand `~` there, so local paths are absolute):

```
OGM_DATA_DIR=/home/<user>/.local/share/ogm/data
OGM_BLOB_ROOT=/home/<user>/.local/share/ogm/blobs
OGM_BACKUP_TARGET=ssh:<backup-host>:~/ogm-backups      # or local:<absolute path>; ~/ is the remote home
```

Each run writes, under `<target path>/ogm-backups/`:

- `db-<STAMP>.sqlite`: a `VACUUM INTO` snapshot of `$OGM_DATA_DIR/ogm.sqlite3`, safe while the API writes. Without that
  file the run still ships the blobs, then fails.
- `blobs-<STAMP>.tar.zst`: every blob and sidecar changed since the last verified run (the first run takes them all).
  Blobs never change, so this is an exact delta. The blob store also holds every game's tier-3 assets (agent-made or
  edited; game repos keep only their sha in `assets.lock.json`), so this backup is their only copy off the host.
- `manifest-<STAMP>.json`: the previous stamp, each file's size and sha256, the blob count, the host, the repo commit and
  the env file names (never their values).

The stamp (UTC `yyyymmddTHHMMSSZ`) is recorded in `~/.local/state/ogm/backup/last-stamp` and `last-ok` only after the
far-side sha256 of every file matches. A failed or interrupted run leaves them as they were, so the next run ships the
same delta again. The script never deletes anything at the target; prune old sets there by hand if space runs out.

Run one now:

```
systemctl --user start ogm-backup && journalctl --user -u ogm-backup -n 5
```

## Release changelog rollout and backfill

Pause and drain publishers, then take and verify a database backup before deploying the release-changelog changes.
Record release and tag-reservation counts and run `PRAGMA foreign_key_check` for comparison. Deploy the games host
and API first; the API applies the two `release_changelog` migrations on startup. Confirm both migration markers,
the counts, and the foreign-key check before starting the updated CLI and daemon hooks. New automatic builds without
changelog metadata are refused, so rebuild any work staged by an older daemon.

For each game, use a checkout containing its release tags and commits. Preview the last 50 releases with
`gm release changelog-backfill <slug> --checkout <game-repository> --limit 50`, review the resulting ticket wording and
links, and only then rerun the command with `--apply` when authorized. It preserves existing notes and adds a separate
supplement to the immutable release record. Do not run it against a shared database as part of development or tests.
Check the game's Versions view and published release after applying. Investigate `release_notes_missing`,
`release_notes_stale`, `release_notes_invalid`, and unclassified-change errors before resuming affected publishers.

To roll back, stop or revert updated builders before the API: an older API does not remove their internal metadata
from uploaded artifacts. The additive schema may remain, but older API versions will not show supplemented notes.
Restoring a database backup discards releases written after that backup, so coordinate that separately.

## Restore

```
ops/backup/restore.sh <stamp> --to /tmp/ogm-restore --target ssh:<backup-host>:~/ogm-backups
```

It follows the manifests back to the first full backup, checks every file's sha256 before writing, extracts the blob
tars oldest first, copies that stamp's database, checks that each restored blob's sha256 is its name, and prints the two
lines that point a service at the result:

```
OGM_DATA_DIR=/tmp/ogm-restore/data
OGM_BLOB_ROOT=/tmp/ogm-restore/blobs
```

It refuses a `--to` that is not empty. To put a restore in place: stop the units, move the old directories aside, move
the restored `data` and `blobs` to the paths in the env files, start the units. Env files are not in the backup;
recreate the ones the manifest lists with `ogm-env-init`.

`bash ops/test/backup-restore.sh` runs the same drill against a `local:` target in temp directories (CI runs it).

## Prod database: snapshot, replica and cutover

`ops/bin/ogm-db` works on `$OGM_DATA_DIR/ogm.sqlite3` (`OGM_DATA_DIR` from the environment or `api.env`):

```
ogm-db snapshot --out <file>                 # online backup, integrity_check, foreign_key_check, <file>.manifest.json
ogm-db restore <file> --data-dir <empty dir> # checks the manifest sha256, copies, runs the migrations
ogm-db maintenance on|off|status             # API writes answer 503 while on; reads are served
ogm-db install-litestream                    # pinned, sha256-checked, into ~/.local/share/ogm/bin
ogm-db replicate [--once]                    # Litestream WAL shipping to OGM_DB_REPLICA_URL
ogm-db replica-restore --data-dir <empty dir>
ogm-db railway-load [--dry-run]              # copy the database to Railway; this host keeps running
ogm-db cutover [--dry-run]                   # the switch: stop this host's API, then railway-load
```

The replica reads `~/.config/ogm/env/db-replica.env`: `OGM_DB_REPLICA_URL` (`file:///<path>` or
`s3://<bucket>/<path>?endpoint=<host>` for an S3-compatible store), `LITESTREAM_ACCESS_KEY_ID` and
`LITESTREAM_SECRET_ACCESS_KEY`. Foreign-key violations do not stop a snapshot; the manifest counts them and a restore
refuses a file whose counts differ.

`railway-load` takes a snapshot, uploads it into the running api container, compares its sha256 there and restarts the
Railway API, whose start script puts the copy in place before anything opens it. The database that was there stays in
`/data/replaced-<time>` on the volume. It needs `OGM_RAILWAY_API_ORIGIN` in `railway.env` and an SSH key
([Railway setup](#set-up-railway)). Nothing on this host stops: use it for a rehearsal, as often as you like.

`cutover` is the switch itself. It turns maintenance on and stops the NUC API units (the flag only gates requests; the
API's own loops keep writing until it stops), then does the same as `railway-load` and brings the Web Push key, so that
phones keep their notifications. A failure prints how to go back.
`--dry-run` prints every step of either and changes nothing. `bash ops/test/db-tools.sh`, `ops/test/api-docker-start.sh`
and `services/api/test/db-cutover.test.ts` run the drills (CI runs them).

## Core bump

`ogm-core-bump.timer` runs `services/core-bump` every 15 minutes (`OnBootSec=5min`, then every 15 minutes after that).
Each tick reads
the core repository's branch head and compares it with the commit an instance repository pins in its `vendor/core.json`;
when they differ it runs that repository's `scripts/bump-core.sh` in a scratch clone and opens a `core-bump/<sha>` pull
request. It never merges: the instance repository's own checks gate the merge. A repository without `vendor/core.json`,
and one that already has a core bump pull request open, are left alone.

```
systemctl --user list-timers ogm-core-bump.timer
journalctl --user -u ogm-core-bump -f
systemctl --user start ogm-core-bump        # one tick now
```

`core-bump.env` names the instance repositories (`OGM_CORE_BUMP_REPOS`, comma-separated owner/repository) and the core
(`OGM_CORE_BUMP_CORE_REPO`). The unit also reads `ogm-commit.env`, so the GitHub App installed on the instance
repositories is the same one the commit service uses. The core repository must be public: its head commit is read
without a token. Scratch clones live in `OGM_CORE_BUMP_WORK_DIR` (`~/.local/state/ogm/core-bump`). Details:
[services/core-bump/README.md](../../services/core-bump/README.md).

The same `vendor/core.json` pin supplies the version of each core package when an instance repository installs them from
a registry instead of vendoring tarballs. Publishing is prepared but switched off: see
[core-packages.md](core-packages.md).

## Register a game whose repository already exists

Every game the app creates gets a new `games/<slug>/` folder in the instance repository. A game that already has
one — a game in an Open-Games monorepo, say — is registered instead, so nothing is created and no repository or
folder is touched. Registration is an admin API call, never a hand-edited row:

```
POST /api/v1/admin/games/import   # signed in as an admin
{"title":"Blobs",
 "repo":{"owner":"<owner>","name":"<repository>","path":"games/blobs"},
 "daemon":{"port":4011,"checkoutPath":"<instance checkout>"},
 "repoVisibility":"private"}
```

`ownerId` defaults to the admin who calls it and must be a signed-up maker or admin on the allow list. `visibility` defaults to
`private`. `repoVisibility` is required and must match the repository's GitHub visibility: publish refuses
private-audience assets in a `public` game. The daemon's `unit` and `envFile` default to the builder's convention for
the instance repository — `ogm-aiur@<repository>.service` and `<home>/.config/ogm/env/ogm-aiur@<repository>.env` — so
pass them only when the instance runs under a different name.

The folder under `games/` is the game's slug: `games/blobs` registers `blobs`, so the game's folder, its `/play/<slug>`
link and its daemon key are one name. A folder already answered by another game, or a repository and folder already
registered, is refused with a conflict rather than quietly shadowing the first game. So is a slug or port a daemon row
already answers to.

The `daemon` block is the game's link to the aiur instance already building that repository: its port and its
checkout, and — when the instance runs under a different name — its systemd unit and env file. The registration
writes that row keyed by the same slug and carrying the game's repository, so the fleet's daemon, the Commands poller
and the game's inbox read that instance's aiur and no other's.
The row's `status` defaults to `running`, because the instance the game is registered against is already up. Nothing
else changes — the game appears in the games picker and opens from its play link as soon as it is registered.

## Let the daily check read a private original

The API compares each imported game with its original once a day
([Source and updates](../reference/external-game-import.md#source-and-updates-in-games)). For a private original, install the
GitHub App on the account that owns it and select that repository. The game's owner must be the instance's owner, or must
have connected that GitHub account; otherwise the original stays unread. No token is stored. The API
log has `external_update_check_failed` when a check got no answer (it is repeated after two hours),
`external_update_record_unreadable` for a damaged import record, and `external_update_check_behind` when there are more than
68 imported games, which is more than one day holds.

## Register an existing game as an operator

Run `gm games register <slug> --repo <owner>/<repo> --folder games/<slug> --title "<title>"` on the API host. It reads the API token from `api.env` and the daemon port from the checkout's `.aiur/config`; the checkout defaults to `~/games/<repo>` and can be set with `--checkout`. The repository origin must match `--repo`. Without `--owner`, a game already registered keeps its owner; a new game takes `OGM_INSTANCE_OWNER_ID` from the API environment, or the one owner of the repository's other games, and is refused when neither settles it. The owner must be a signed-up maker or admin on the allow list. Use `--visibility listed` to show the game in the picker (the default is private). The repository's visibility is read from GitHub with `gh`; when `gh` cannot read it, the command stops and asks for `--repo-visibility public|private`. Repeating the command updates the title, owner, visibility, repository visibility and daemon details for the same game; conflicting slugs or daemon registrations are refused. To change only the owner, on production too, use [`gm games owner`](../reference/cli.md#give-a-game-to-another-owner). Before you make a repository public on GitHub, run the command with `--repo-visibility public`: from then on unreleased work stays in the studio, and the command stops with the versions and draft scenes that the repository already holds. Name them to the games' owners, then repeat it with `--unreleased-named` and change the repository. When somebody makes a game's own repository public on GitHub without this command, the studio's record follows within five minutes and the owner is told what everyone can read. Making it private again on GitHub does not change the record back: run the command with `--repo-visibility private` then. Daemon endpoint changes are refused while an open or agreed New Game draft uses that repository; finish or abandon the draft before changing the endpoint.

A standalone game whose source is its whole repository (an imported fork, for example) registers with `--folder .`. Its slug is the one you pass, not a folder name; publish builds from the repository root, and the pull-request boundary lets that game's changes touch any file in the repository except protected paths such as workflows. A standalone game never shares its repository with another game: registering one into a repository that already has games is refused, and so is the reverse. Its daemon runs from the operator's full checkout; the fleet does not render a sparse `games/<slug>` profile for it.

Every repository with games must be readable for the API's GitHub identity, the account behind
`OGM_INTAKE_GITHUB_TOKEN`: add it as a collaborator, and add the repository to the token when it is a fine-grained one,
with **Issues**, **Pull requests** and **Contents**, each read and write. A private repository answers `404` until
then, and review rounds of its games wait. `gm games register` and `gm games rebind` check the issues and warn when they
can't be read. `gm games rebind` also checks
[the bot account and the GitHub App](../reference/cli.md#point-the-registration-at-the-new-repository). Later the
attention file (`OGM_ASSET_CDN_ATTENTION`) gets one line for the repository. After the access is given, the next passing play posts the waiting round; `POST .../builds/<build>/prototype-review/retry` posts it at once.

Operator publish can reuse a repository daemon checkout for multiple registered games. Those registrations do not create additional game daemon rows.

### Standalone npm builds

For a standalone fork that uses npm, commit a root `.ogm-build.json` containing
`{"version":1,"packageManager":"npm"}` and its existing `package-lock.json` or `npm-shrinkwrap.json`. The fork's `package.json` must provide
`build` and `test` scripts. Its build script must write the complete game artifact to the directory in
`OGM_BUILD_OUTPUT_DIR` (and may default to `dist` when the variable is absent). It must use relative asset URLs and
produce `index.html`, `manifest.json`, `design/design.json`, and `credits.json` there. Preview and live builds give
each invocation a fresh output directory; `gm publish` uses `dist` in a detached worktree at the selected SHA.
If the test script runs `gm test`, also provide an `ogm:test-build` script that writes that game's test-mode build to
`OGM_BUILD_OUTPUT_DIR`; the runner does not assume Vite.
The standalone publish hook uses `unshare` and `ip` on the daemon host to give `gm test` an isolated loopback interface.

The preview, live-build, and publisher paths run `npm ci --offline --include=dev --no-audit --no-fund` and the fork's
build script in a network-off sandbox; publishing also runs the test script. Provision a compatible npm and seed
`~/.config/ogm/npm-cache/<repo-hash>/<slug>` with that game's lockfile dependencies using the daemon host account.
Keep the seed directory owner-only and outside the shared pnpm store. The repository hash is the SHA-256 of the
lowercased GitHub `owner/repo` name. The trusted repository hook copies that game's cache into the worker workspace,
and the publisher uses a private copy. Move any existing seed caches from the old store path before updating the
hooks. A missing package fails the build. This recipe applies at the repository root.
Standalone pnpm previews and live builds use the same offline sandbox with already-installed dependencies. Their
build script must accept Vite-compatible `--outDir`, `--base`, and `--mode` options; a script that fixes its output
directory or ignores those options must be adapted before it can use these paths.

Review previews and the daemon's final build require committed source and refuse ignored local inputs outside their
runtime directories and dependency cache. Remove local settings and old `dist` before recording a review. Standalone
builds temporarily set aside ignored `public/a` and `public/assets` outputs and keep tracked files. Before a preview or
live build that could overwrite either, provision an owner-only, persistent directory **outside** the workspace and
asset stores, set `OGM_FORK_ASSET_HISTORY_DIR` to its absolute path in the worker environment, and grant the worker
sandbox write access, while denying other game daemons access to it. Use a separate directory for each game daemon. The
build checks ownership and permissions and refuses before changing those files when the directory is unavailable. The
pre-build copies remain in this directory and the command reports their location; regenerated output stays in place.
For the final hook, copies go under `generated-asset-history` beside the daemon hook secret before the game build starts.
Remove old copies only after confirming they are no longer needed. If tracked source changes during a build, preview and live
builds stop and keep its previous copy for recovery; the final hook refuses to upload. These checks do not serialize an
unrelated editor modifying the same files. Workspaces are temporary: commit source work, because files never captured by a
build backup still disappear when the workspace is removed, including when the publish hook cannot start. The final hook
discards its old `dist` before building.
`gm live-build` remains available for uncommitted iteration, but tracked changes under those two output paths must be
committed before it builds; this prevents a generator from overwriting edits to original source assets.

The fork must ignore files generated by its asset build under `public/a` and `public/assets`, or remove them before a
review. Commit original source assets instead; do not blanket-ignore a directory that also contains untracked source.
An unignored generated file is preserved and reported rather than treated as a completed live build.

Worker previews and live builds stage library assets permitted in public repositories when the worker can read the
configured asset root. The final hook and operator publish stage library assets for private delivery when a listed
game is on a private instance. The source repository's visibility governs repository operations. The hook pins the
game, loading and host media inventories before the sandbox runs and includes them in the release archive.
Shared blob entries require independent per-game authorization throughout the standalone build and publish flow.

For an externally registered daemon, install the trusted repository workspace hooks described in
[New Game planning](../reference/new-game-request.md#automatic-planning). Install the deployed `gm-design-loop`
skill in feature workspaces through those hooks. Give the daemon a tracker label prefix other than `game`, which
identifies the game on its tickets. Its trusted `before_remove` must also run
the whole-repository build/upload block from `renderDaemonFiles().hooks` before revoking the repository grant; configure
the daemon hook secret, internal API URL, asset stager, and asset/blob stores outside the workspace. Keep
the host's `~/.config/ogm` directory denied in the worker and build sandbox profiles. Registration does not rewrite
an existing daemon's hooks. Confirm the sandbox can start inside the worker and that the built SHA and artifact are
accepted before using the daemon for real jobs.

## Publish a build for a registered game

A game the app registered against a repository whose own tickets are not Game Maker jobs never gets a build: the
daemon's `before_remove` hook uploads a build per ticket, and those tickets never run in this instance's daemon. The
The game is playable by ordinary players only after its owner publishes a release.
The API runs the publish rights check with Node and `packages/gm-cli/dist/index.js` from the same checkout as the API.
Run `pnpm --filter @ogm/gm-cli build` on the API host before starting the API; the API does not need `gm` on PATH.

`gm publish` builds one registered game at a git SHA and registers a tested build through the same publisher the daemon's
uploads use (`ops/bin/ogm-publish` is a thin wrapper that runs it with the
same arguments):

```
gm publish [<game-slug>] [--sha <ref>] [--checkout <path>] [--api <url>] [--keep] [--dry-run] [--json] [--expected-binding <receipt>]
```

Run from a game folder, the slug defaults to that game (the folder of the nearest `gm.manifest.json`). It reads the
internal token, API port, app origin and games origin from `~/.config/ogm/env/api.env` (or `$OGM_ENV_DIR/api.env`;
`OGM_INTERNAL_TOKEN`, `OGM_API_PORT`, `OGM_APP_ORIGIN`, `OGM_GAMES_ORIGIN`; the same names in the environment win), asks the API for the game's facts — its folder in the
instance repository and the checkout its daemon row names — and checks the commit out into a scratch git worktree
under `~/.local/state/ogm/publish`. It refuses before building when the game's code names an asset its
`assets.lock.json` does not list. Without `--sha` the commit is the repository's remote `main` as fetched now, never
the checkout's own HEAD or a stale `origin/main`. It builds that folder's own build script in production mode with a
relative base (`--base=./`, so the build works under `/g/<gameId>/<buildId>/`) and `OGM_ASSETS_ROOT`, then archives
`dist/` with the repository's `manifest.json`, `design/design.json` and `achievements.json` and posts it to the API's
internal route. The build lands as the next tested build on the game's `main` branch;
the command prints the build id and the game's play link.

The [standalone release workflow](external-game-release-proof.md#executor-host-verification) supplies
`--expected-binding` to check the verified registration again at build upload. A bound pnpm publish uses a private
copy of the same repository and slug cache as local CI. It refuses an already serving commit or a commit that
precedes the latest tested or serving build in the repository's history.

It needs the host's `~/.config/ogm/env/api.env`, so run it on the host as the API's user:

```
gm publish blobs                 # build the registered game "blobs" at its repository's remote main
cd games/blobs && gm publish     # the same, from the game's folder
gm publish blobs --sha <sha>     # build a specific commit
gm publish blobs --keep          # keep the worktree and the archive for inspection
gm publish blobs --hold          # no version until gm build release <build>; its makers can play it
gm publish blobs --dry-run       # confirm registration without building or publishing
gm publish blobs --json          # one JSON line with build details, exact-build play URL and prototypeReview status
```

For an existing listed game without a release, choose a specific tested build with its owner and verify it in the
editor. In Releases, select that build and publish it; this creates the design snapshot and release record through
the normal rights and commit checks. Registration or a new build never silently promotes the latest draft. Repeat
the release step for later builds. The previous release stays playable until the published pointer moves.
Exit codes follow the gm CLI: 0 build registered, 1 the build or the upload failed (a
refused archive prints the API's reason), 2 bad usage, an unknown game, no checkout or no internal token.

To run a game's tests on a faster trusted machine, set `OGM_PUBLISH_REMOTE_TESTS` in `api.env` to a command; gm runs
it with the full commit SHA and the game's folder appended (split on spaces, no quoting). The command must print
`exit=0 <sha>` as its last line and exit 0 for a pass, or `exit=1 <sha>` and exit 1 when the tests failed: then the
publish fails without testing again. Anything else (another commit, another status, no answer within
`OGM_PUBLISH_REMOTE_TESTS_TIMEOUT_MS`, default 10 min) runs the tests on the publishing machine as before. The release
checks record `pnpm run test on <OGM_PUBLISH_REMOTE_TESTS_LABEL>`. The build, its integrity, source and artifact checks
always run on the publishing machine, and so do the tests of standalone games and of games tested on a test-mode
build, or with an npm recipe. `ops/bin/ogm-game-suite <sha> <folder>` runs on the testing machine against a checkout of
the games repository. It runs the game's code without the publish sandbox, so use it only on a machine and games
repository the operator trusts; it waits up to 5 min for a run already in progress, then answers unavailable:

```
OGM_PUBLISH_REMOTE_TESTS=ssh -o BatchMode=yes <test-host> env OGM_SUITE_REPO=<games checkout> <core checkout>/ops/bin/ogm-game-suite
OGM_PUBLISH_REMOTE_TESTS_LABEL=<test-host>
```

The two routes it calls are operator-only, reached with the internal token in `x-ogm-internal` and never with a user
session: `GET /internal/operator/games/<slug>` returns the game's facts and `POST /internal/operator/games/<slug>/builds`
takes the gzipped archive with the commit in `x-gm-sha`. The upload writes a `feature` job row that the publisher
settles — `done` for a published build, `failed` for a refused archive — so the release history reads like any other
build's.

Set `OGM_API_INTERNAL_URL=http://127.0.0.1:<api-port>` in the games service environment. After enforcement, the
published-release API returns a link to the signed-in app. The app fetches game and pack bytes through the session-bound frame endpoints and
hands them to the sandbox. The API checks the session and entitlement per request. Games-host requires a scoped proof
for the corresponding host request. Keep request headers and legacy credential paths out of proxy access logs.

After enabling `OGM_ENFORCE_FRAME_ASSET_AUTH`, purge any reverse proxy or CDN caches for `/g/`, `/a/`, `/d/`, `/p/`
and `/l/`. Verify the new game cache worker has activated and raw requests to those games-host paths return 404.
Clients can retain bytes they already downloaded.

### Card art and trailers come from the games origin

The games list and detail responses point a card's build art and trailer at
`<games origin>/m/<game>/<build>/<token>/media/…`, so the bytes never cross the app's `/api` proxy. The token stays the
same during a six-hour issuance window for one sign-in session. Browsers keep the file
(`private, max-age=31536000, immutable`). The games host asks the API about every network request, so signing out or
losing access closes the URL at the origin. A URL works for at most twelve hours and authorizes one media file. Keep
games-host media URLs out of access logs. Deploy the API and games host together.

### Verify a game-workspace publish

An agent workspace does not have the host's internal token or signed-in QA session. For a ticket that needs a merged
game published and played in the app, the operator runs the following on the API host after the merge:

1. Run `gm publish <slug> --sha <merged-sha> --json` and retain its output. Confirm the command exits 0, `state` is
   `done`, and the returned `sha` is the merged commit. Record the `buildId` and `play` link with the ticket's evidence.
2. Open the returned play link in a browser signed in as the QA account. In the browser's network panel, confirm the
   loaded game files use `/api/v1/artifacts/bytes/<gameId>/<buildId>/` with the `buildId` returned by publish.
3. Exercise the ticket's actual gameplay acceptance steps in that browser. Record the steps, results, observed build ID,
   and a screen recording in a ticket- and build-specific directory under the shared `assets-local/review/` library.
   Give the agent that evidence directory and the publish output to inspect.

Keep the API token and QA storage state on the host; do not copy either into the workspace or evidence directory.
If publishing, capture, or gameplay fails, record the failure rather than treating a local `dist/` build as a
published app check.

Do not use `gm run --frame app` as proof of the published artifact: its capture substitutes the local build for game
files in the app frame.

## QA a game's newest build

`ops/bin/ogm-qa` plays a registered game's newest build on the games origin like a player, with the four `gm qa`
commands (the `gm-qa` skill), and leaves one run directory:

```
ops/bin/ogm-qa blobs                      # the newest build on main, rooms with 2 clients
ops/bin/ogm-qa blobs --clients 4          # rooms with 4 clients (phone and desktop mixed)
ops/bin/ogm-qa blobs --build <buildId>    # a specific build
```

It reads the internal token like `ogm-publish` and the games origin from `OGM_GAMES_ORIGIN` (`games.env`), asks the
facts route for the newest build, then runs `gm qa open`, `gm qa drive` for each solo journey and `gm qa room` for each
room journey in `<game>/qa/journeys/`, `gm qa playtest . --all-modes` (every mode in `gm.manifest.json`, results in
`playtest/`), `gm qa look` and `gm qa look --report` from the game's folder in its registered
checkout. The run lands in `~/.local/state/ogm/qa/<slug>/<buildId>/` (`OGM_QA_ROOT` moves it). Answer
`look/answers.json` there after opening the stills, then `gm qa look --report --out <run>` again. Exit codes: 0 the
report passed, 1 a step failed or a look is unanswered, 64 bad usage, 65 no game, build, origin or token.

For a room hosted inside the signed-in app, give `gm qa room` one Playwright storage state per client using
`--storage-states <host-state>,<guest-state>`. The states must belong to distinct authorized users and stay outside
the repository. Use the app game URL as `--url`; the journey can read and interact with the game iframe.
The executor wrapper accepts the same list with `ops/bin/ogm-qa <slug> --storage-states <host-state>,<guest-state>`;
provide one state for each client selected by `--clients`.
For a journey using `roomClients` to verify reconnection, add `?test` to the app game URL and to the guest's
invitation navigation. The check reads the host's room test state and requires the specified number of connected members.

## Launch go/no-go

`ogm-qa launch` (`ops/bin/ogm-qa-launch`) runs every launch check and writes one pass table. Run it on the API host
from the deployed checkout (built `gm` CLI, Playwright Chromium, a QA account as below):

```
ops/bin/ogm-qa launch                     # stdout and ~/.local/state/ogm/qa/launch/<stamp>.<id>/launch.md
ops/bin/ogm-qa launch --post <issue>      # also comment it on that GitHub issue
```

It runs two parts and never creates or deletes a game on prod:

- **System (local, temporary folders):** builds the gm CLI, web app and API, then runs
  `apps/web/e2e/auth-system.spec.ts`, the New Game local-stack journey (`system.playwright.config.ts`) and the play and
  edit menu specs. The hosted Blobs tests need a built Blobs dist: `--blobs-dist <dir>` or `OGM_BLOBS_DIST`, default
  `~/games/open-games/games/blobs/dist`.
- **Deployed app and services:** the QA session, `ogm-qa-signin`, `gm qa voice-e2e` on the tailnet preview,
  `gm qa review-e2e`, `gm qa ticket-chat`,
  `qa-energy-budget`, `ogm-qa-paid-apis`, `ogm-qa-test-games`, `ogm-qa-game-boot`, `ogm-qa-game-play` and `ogm-qa-coming-soon`.

The dedicated QA creator signs in afresh through the internal endpoint. The full review and ticket-chat owner verdict checks
still require an instance-owner session with access to the QA game; without one the launch report remains NO-GO.

The table keeps app checks and game checks apart, records the checkout, where each row ran and on which surface, and
lists every prod write with its reason under Prod writes; a new check that writes to prod needs that line. GO means
every row passed: a failed or skipped test is NO-GO. Exit codes: 0 GO, 1 NO-GO, 64 bad usage. `--attention <file>`
(or `OGM_QA_ATTENTION`) appends one line on NO-GO; each check's log is in the run's `logs/`.

## Sign a QA account in

Four fixed accounts cover QA: `qa-health-maker@<app host>`, `qa-health-player@<app host>`,
`qa-health-admin@<app host>` and the read-only `qa-health-qa@<app host>`. Every other address is refused (409
`qa_email_not_fixed`). They have no magic-link,
passkey or Google sign-in: the API's internal endpoint on loopback, with the internal token, is the only way in. A
session ends 24 hours after it was minted, and every mint and refusal is logged (`qa-sign-in`,
`qa-sign-in-refused`). QA accounts appear in no other account's people lists, and their bug reports on a person's game
are stored already archived. A QA account can use Better Auth's `get-session` and `sign-out` only, and cannot add,
change or invite anyone.

Headless capture of the app shell (`gm run --frame app`, the Executor's `executor/shell-shots.mjs` with `STORAGE=…`)
needs a signed-in Playwright storage state, kept outside git at `~/.config/ogm/qa/storage.json` (directory 700, file
600). Run `ops/bin/ogm-qa-signin` (`--role maker|player|admin|qa`, default maker). `--origin http://127.0.0.1:5173` sets
the cookie for the local stack; `--out` writes elsewhere. Exit codes: 0 saved, 1 sign-in failed, 64 bad usage, 65 no
token, port or origin.

For review Play checks, use `--role qa --out <qa-state>` and a dedicated private storage file. The platform QA
session carries agent proof for preview listing and design reads. See [Review Play checks](review-play-check.md).

To remove older QA accounts, run `ops/bin/ogm-qa-accounts-purge` on the host and read its plan, then run it again with
`--apply`. It backs the database up beside itself, ends every QA session, deletes all but the four fixed accounts with their
games and play statistics (the studio deletes its copy at its next intake pull; a studio older than #4323 cannot read
that and stops pulling until it is updated), and archives the pending bug reports QA filed. It keeps maintainers, the instance owner, and any account the
operator seeded that QA code never marked. Then run `ops/bin/ogm-qa-session` and
`ops/bin/ogm-qa-health-sessions`.

## MVP check after each preview deploy

Each new automatic preview build (`ogm-web-preview ensure`) queues `ops/bin/ogm-qa-mvp <sha>` as the transient unit
`ogm-qa-mvp-<sha12>` in `ogm-games.slice`, capped at 4 GB. It runs against the tailnet preview only and covers the QA
session, catalogue browse, Blobs and Goblin Cellar play (iPhone WebKit and Android Chromium), chat replies on the
Executor, editor, game menu, finished task, ticket and New Game Talk surfaces, an editor reply slower than the public
app's 26-second proxy limit, dictation and Talk in Chromium and WebKit, two-way voice to the isolated Executor,
and New Game preflight. Release checklist cases with no check yet (create, edit and play; Blobs online after reconnect;
the first playable build) are listed as unchecked, and so is the chat of an unfinished task, which is checked by hand
(see `--open-job` below). Set `OGM_QA_MVP_CHAT_TICKET` in `qa-hook.env` to a running QA ticket for the ticket chat item.

Four items can't run by themselves: `chat-executor` and `voice-executor` belong to the instance owner, `chat-ticket`
needs a running worker, and `executor-notify` needs the aiur service. When the report lists one as unchecked, a person
checks it on the preview and records it. The deploy commands refuse the version until then:

```bash
ops/bin/ogm-qa-hand-record <sha> chat-executor --by <who> --proof <picture, recording or log>
```

A record holds for that exact SHA and ends with it. The tool refuses while the preview serves another version, and it
never covers a failed item. When a version goes out without one of these checks, say so instead of recording a check:
`--waived <reason>` in place of `--proof`, with `--by` naming who decided. The report and the deploy then print "waived,
not checked". No other item can be waived.

When auto-update is in preview-only mode (`OGM_PREVIEW_ONLY=1`), the same unit also runs
`ogm-qa-review-hook <live> <want> --preview`. It records phone performance, paid API refusal, app routes and test-game
visibility every deploy. Changes to matching paths additionally check creator review, creator ticket-chat delivery,
rooms, games cache and boot, Executor notifications, catalogue playback and published game play. Blobs and Goblin Cellar
get their device and role play matrix from the MVP checks. The hook reports checks delegated to MVP and paths that did
not change as skipped. In normal mode the service deploy hook owns these checks and the preview report records that skip.
The hourly game health and catalogue audit timers are independent of this run.

It writes `~/.local/state/ogm/qa/mvp/<sha12>/report.md` (one line per item, logs beside it, stills under
`assets-local/review/app/mvp/<sha12>/`) and appends one summary line to the Executor attention file. Each failing MVP item
comments on its open `MVP preview check fails: <item>` issue or files one with `needs-triage` and `agent:parked`;
a passing item comments "passed" on its open issue and leaves it open. When GitHub refuses, no issue is filed blindly:
the report and the attention file name the results that reached no issue.
Supplemental hook failures use the existing hook attention messages and are included in the report. Runs
take turns; a run whose SHA the preview has already replaced records a skip. A preview-only run checks everything that
changed since the version players have: the older of the public app's `/ogm-build.json` and the last Railway deploy. When
that can't be read, or is not in the checkout, it covers all paths. The report lists every skipped check with its reason
below the items, and keeps the hook's per-check exits. Rerun by hand with `OGM_PREVIEW_ONLY=1 ops/bin/ogm-qa-mvp <sha>` after
deleting that SHA's report. Follow a run with
`journalctl --user -u 'ogm-qa-mvp-*' -n 50`.

## Deploy main to Railway prod

Prod's API and rooms run on Railway (#3323). Railway's GitHub auto-deploy stays off, so prod gets only builds that
passed staging. Prod has the game versions of the copied database; the studio
[brings newer ones](#bring-a-new-version-of-a-game-to-production).

- `ops/bin/ogm-railway-deploy <sha> [--dry-run]` refuses unless the SHA is on `origin/main` and its MVP preview report
  has no failure (only the items no deploy checks by itself may stay unchecked). It notes each service's current
  deployment, snapshots the database on the api volume when the diff since the last prod SHA adds a migration, runs
  `railway up` for api and then rooms from a clean checkout, and checks prod: both `/healthz`, a QA session, the games
  list, a room that is created and joined over the public addresses, and **one real game that is opened and played in
  the app** (`apps/web/tools/check-game.mjs`). The game's files have to follow the agreed rules: none through the API,
  hashed files kept for good, a second visit downloads almost nothing. Anything red brings the noted deployments back,
  and the script waits until they answer. A failed SHA goes to `~/.local/state/ogm/railway/failed` and is not retried
  until its line is deleted. It refuses a SHA older than the live one (`OGM_RAILWAY_ALLOW_OLDER=1` overrides), a deploy
  with no earlier deployment to roll back to (except the first), and a report that a running MVP check still holds. The
  last line is `exit=<n> railway-deploy`.
- `ops/bin/ogm-railway-deploy check` runs only the checks, on what runs now.
- `ops/bin/ogm-railway-deploy rollback` goes back to what ran before the last good deploy. Railway keeps that image for
  72 hours on the Hobby plan; after that the way back is a build of the older SHA.
- `ops/patches/ogm-auto-update-railway-deploy.patch` makes `executor/auto-update.sh` queue the deploy for the
  deployed main SHA after each preview pass, in the unit `ogm-railway-deploy-<sha12>`. It does nothing until
  `~/.config/ogm/railway.token` exists. Apply it after `ogm-auto-update-web-preview.patch`, the same way as the other
  updater patches.
- `ogm-status` has a `railway` section with this month's usage (`ogm-railway-deploy usage`) and the prod SHA.
- `ops/bin/ogm-app-deploy <sha>` ships the app itself to Cloudflare Workers, by hand, after the API
  ([web deploy runbook](web-deploy.md#cloudflare-workers)).
- `ops/bin/ogm-games-upload` copies every live game to Cloudflare, and `ops/bin/ogm-games-cdn-deploy <sha>` ships the
  Worker that serves them, both by hand ([asset CDN](asset-cdn.md#published-games-from-the-cdn-3324)).

### Set up Railway

New Railway services ignore `railway.json`, so scripts make the settings. Each one can be run again.

1. In the dashboard, once: a project token, saved as `~/.config/ogm/railway.token`; a spending limit (Workspace > Usage);
   and an SSH key of its own (`ssh-keygen -t ed25519 -N '' -f ~/.config/ogm/railway_ssh`, then Account > SSH Keys). A
   project token can neither add that key nor delete a volume.
2. `ops/bin/ogm-railway-setup` creates the services `api` and `rooms`, the volume `/data` and a public address for each.
   Put the two lines it prints into `~/.config/ogm/env/railway.env`.
3. Settings come from `~/.config/ogm/env/*.env`, which stays the source of truth. `ops/bin/ogm-railway-env sync` pushes the
   names with `prod: true` in `packages/config/src/names.ts` (api from `api.env`, rooms from `rooms.env`, shared names to
   both) and adds the ports, the private addresses and the Dockerfile path. It prints names only. What must differ on
   Railway goes in `railway-api.env` and `railway-rooms.env`; a blank value there leaves the name out:
   - `OGM_GAMES_ORIGIN`: the games Worker's address, in both files;
   - `OGM_PUBLIC_ASSET_ORIGIN=`: blank, it is this host's address;
   - `RESEND_API_KEY`, with `SMTP_URL=` blank: Railway blocks SMTP below the Pro plan, so mail goes to Resend over HTTPS.
     The key is the password inside this host's `SMTP_URL` when that already uses Resend. `SMTP_FROM` stays the same;
   - `OGM_PREVIEW_ORIGINS`: a test address of the app, while one is in use.
4. First deploy, by hand from a clean checkout: `railway up --service rooms --ci`, then `railway up --service api --ci`.
   `.railwayignore` keeps the upload near 20 MB; Railway refuses large ones.
5. `ops/bin/ogm-db railway-load` puts a copy of this host's database there
   ([database tools](#prod-database-snapshot-replica-and-cutover)).
6. Add to `railway.env`: `OGM_RAILWAY_APP_ORIGIN` (an address of the app whose `/api` is this API),
   `OGM_RAILWAY_CHECK_GAME` (the id or slug of a listed game) and, if its title needs it, `OGM_RAILWAY_CHECK_TAPS`
   (`Solo > Easy`). Then `ops/bin/ogm-railway-deploy check`.

Rooms (#3309): grants send players to `OGM_ROOMS_PUBLIC_URL`, which the sync sets to `OGM_RAILWAY_ROOMS_ORIGIN` on
Railway only: the studio API keeps creating rooms on the NUC, on the Funnel route `<OGM_PUBLIC_ORIGIN>/ws/rooms`. Rooms
verify grants with the shared `OGM_WS_TOKEN_SECRET` and need nothing from the NUC.

### Bring a new version of a game to production

`gm publish` and the app's Publish, Save as default and Roll back make a version live on the studio. The studio's API then
brings it to production by itself (#4519): it looks every five seconds, uploads files that the games Worker lacks, and
sends the version. Production looks for the files first and then changes everything in one step, so players stay on the
version before until all of it is there. What players saved stays. This covers the games whose files may go to the Worker
([asset CDN](asset-cdn.md)): listed and released, or named in `OGM_ASSET_CDN_PRIVATE_GAMES`; never a coming, delisted or
test game. The Versions page shows what players have.

- A failure is tried again after 30 seconds, then ever later, at most every five minutes. `promotion_failed` in the
  studio's log says why, and the third failure of a version adds a line to `OGM_ASSET_CDN_ATTENTION`.
- `gm promote <game>` asks the studio to do it now, waits, and fails while players do not have the version. Scripts may run
  it after a publish: only the studio sends the newest version, so nothing is sent twice.
- `gm promote <game> --rollback` goes back to what production served before
  ([command](../reference/cli.md#promote-a-game-version-to-prod)), and the studio leaves it there until the next release or
  `gm promote <game> --version <v>`. A version that came with the copied database was never promoted: go back to it with `--version <v>`.
  To go back for good, use Roll back in the app.
- A studio that runs on an older copy of the database never takes players back: when production serves a version that the
  studio does not know, it sends nothing (`promotion_held`). `gm promote <game> --version <v>` sends one all the same.

Set it up once, when the API runs on Railway:

1. `systemctl --user enable --now ogm-prod-tunnel` opens this host's way to production's private routes: a port of its own
   that ends there over SSH, with the key from [the setup](#set-up-railway). It asks production for an answer once a minute
   and connects anew after three misses in a row; `journalctl --user -u ogm-prod-tunnel` then says so.
2. In `api.env`: `OGM_PROD_API_URL=http://127.0.0.1:14300`, `OGM_IDENTITY_SOURCE=prod` and an `OGM_PROMOTION_TOKEN`, which
   `ogm-railway-env sync` sends to Railway too. Then restart the API here and deploy there.

With `OGM_STUDIO_API_URL` and `OGM_STUDIO_STATEMENT_KEY` too, makers can [edit on the public address](which-server-answers.md#makers-on-the-public-address).

From then on the studio also sends production its list of games, at most a minute after a change: titles, who sees a game and
"coming soon". A new game shows up with its first version there. `game_listing_not_sent` in the studio's log says why a
list did not arrive.

The list also brings each game's card: pictures, trailer and touch controls (#3723). Production has no build folders, so
the studio makes the cards of all live and "coming soon" games (`published-card:<game>` in `app_meta`) and puts the
pictures on the games Worker. [Deploy the Worker](asset-cdn.md#deploy-the-games-worker) before the API that first sends
cards, or production lists pictures that the Worker does not know. `published_card_failed` in the studio's log names a game
whose card could not be made.

The picture for shared links is on the card too: the thumbnail with the logo, flattened. The studio makes it from the
build's own files, under an address made from its content. To bring a change in how it is drawn (`LINK_PICTURE_VERSION`)
to the games that are already live:

1. Put this host's stack on a commit with the change, install and build it.
2. `systemctl --user restart ogm-api`. Production's own API needs no deploy, and no game a promotion.
3. About seven minutes later (a minute each for the card and the list, five for the cached answer), check that
   `/api/v1/link-preview/game/<id>` on production names a new `image`.

A game whose newest release was never promoted keeps its old picture until `gm promote <game>`, and `--rollback` brings
back the picture of that version. Chats that already show the old picture keep it.

### Rehearse the whole delivery

`ops/bin/ogm-delivery-dry-run` runs production's delivery on one machine, with stand-ins for Cloudflare and Railway: a
game's files, the app, the two Railway images, one game played through all of them, sign-in mail, and the ways back. It
prints one line per layer, then what only the real thing can show, and exits 1 while a layer fails. It takes 10 to
20 minutes and most of a machine. On this host, put
`systemd-run --user --scope --slice=ogm-heavy.slice` in front.

Published designs (#3723): a game starts with the design of its live version. Prod has no build folders, so the studio
keeps that design in the `published_designs` table: at start and every minute it writes the row of each game whose live
version changed, also after a restore. Prod answers `/api/v1/games/:id/builds/:build/design?release=<release>` from it, for
the same people as the studio, and never serves a draft. Let the studio run for a minute before `ogm-db cutover`, so the
copy holds every row. A promotion brings its row in the same step that makes the version live. Two log events name a game
that prod can't open: `published_design_failed` (studio: the design could not be read; it tries again each minute) and
`published_design_missing` (prod: no row for the live version).

## Check New Game on the tailnet preview

For the launch run, use the Executor-approved tailnet preview. The preview can share the live API.
Confirm which backend serves it before changing host configuration. QA games use its `OGM_INSTANCE_REPO` under
`games/<slug>`, with the test flag and the fixed QA account as owner. Sign in with `ops/bin/ogm-qa-session`, which also
provisions the persistent QA Review game's folder if needed. Run `gm qa new-game-e2e --preflight --sha <sha>` on the host.
Preflight checks the served SHA, the loopback API's
instance repository configuration, parked-plan support, the fixed QA maker session, private repository write access, ffmpeg and the user service manager.

Read the full SHA from the preview's `/ogm-build.json`. Run `gm qa new-game-e2e --sha <sha>` on the host after
parked-plan support, scope planning and the automatic Logo request are deployed. The smoke creates one game at 390 × 844
and one at 844 × 390, visits each wizard step, selects Sound and a generated Logo, and completes Talk and Finish. It checks
the private context and privacy-safe parent issue, then waits for the planner's implementation tickets. Each test-game child
must be open with `agent:parked`, the correct game, role, parent and job labels, a filed checkpoint without a dispatch
checkpoint, and no previous dispatch label in GitHub history. The planner may run to file the plan. The implementation
children must stay parked. The smoke stops at the filed plan, without starting a game build.

The run records stills, MP4s, parked-ticket receipts, verified preview SHA and private recovery state under
`assets-local/review/app/new-game-e2e/<12-character preview sha>/`. Use `result.json` to locate both orientations' media
and `parkedPlan` receipts under `runs/`. Review both recordings and the receipts before sending the creator the phone
walkthrough. The existing `gm qa voice-e2e` also exercises New Game dictation in Chromium and WebKit. Physical phone
acceptance awaits the creator's run.

Cleanup removes only the games recorded in this run's recovery manifest and their own verified artifacts. It completes
portrait cleanup before admitting the landscape game, leaving earlier QA games alone. Cleanup requires verified fixed QA
ownership, the test flag, and the exact `games/<slug>` folder before deleting anything. Cleanup can wait up to 40 minutes
for a game daemon or create operation to stop. The commit service fences each QA game while cleanup runs. A failed or
interrupted create leaves a marker for inspection rather than assuming GitHub did nothing.
If a run fails, preserve its recovery state and retry with the same evidence directory. An ambiguous game or unexpected
repository change stops cleanup for inspection. `--out` selects another evidence directory. `--origin` verifies the
configured QA app origin and `--api` selects the loopback API. The internal QA routes accept only the internal token.

## Register an existing game and read mail

Use **Admin → Import a game** to register a game folder in an existing GitHub repository. Enter the folder as
`games/<slug>` and give the port and absolute checkout path on the server for its daemon. Game listing and repository visibility
are separate settings. The result shows the game link and the saved daemon details.

Use **Admin → Mail** to read outbox messages visible to your account. **Unopened** filters the list. Open a message
to read its recipient, sent and opened times, and body. **Mark opened** updates its status.

## Check the weekly new-game limit on prod

Settings > People sets each account’s weekly new-game limit; a blank limit is unlimited. The default is two new games per
week, with admins unlimited unless explicitly configured. Edits have no weekly limit: only Minerals and Gas limit them.
The reset is Monday in the configured reset zone. Explicit daily and overall build-budget caps still apply; scope starts
are limited separately to ten per hour. Settings shows Minerals (reported coding-provider windows) and Gas (paid-API
readings) as one meter, halfway between the two shares left; estimates are labelled. Admins also see Gas and OpenRouter
in dollars. OpenRouter is read with the `OPENROUTER_API_KEY` in `OGM_OPENROUTER_ENV_FILE` when aiur reports nothing.
The API checks resource readings every minute and emails allowed administrators and configured maintainers at 95% use,
once per resource and reset period; unavailable or stale readings do not trigger mail.

`ops/bin/qa-energy-budget` signs the dedicated creator in afresh, sets the dedicated QA account's weekly new games to zero
and verifies the draft and job routes return the personal weekly-limit refusal and reset. Its fence prevents dispatch even
if a limit check fails. The command restores the prior QA budget. If the command is interrupted, run
`ops/bin/qa-energy-budget --recover` before the next check.

## Costs per provider

Settings → Budget shows what each provider costs this billing period (#3721). The studio API reads each provider at most
once an hour and keeps the figure in `cost_readings`; opening the page reads only the database. After a failed read the
last figure stays with its age, and the next tries wait 1, 2, 4 … hours, a day at most; the API logs `cost_read_failed`
with the provider and the HTTP status. A provider with no key or no readable bill shows "No reading", never $0.

All settings are optional, belong in the studio's `api.env`, and are refused in the prod role. Give each key only what
the table names; a restart of the API picks them up.

| Line | Read from | Setting and smallest permission |
| --- | --- | --- |
| Agent plans | the monthly plan prices entered there | none |
| OpenRouter | the key's spend this UTC month | `OPENROUTER_API_KEY` in `OGM_OPENROUTER_ENV_FILE` (the key Energy reads) |
| ElevenLabs voice | the next invoice, an estimate; only for a monthly plan in dollars | `ELEVENLABS_API_KEY` in `OGM_VOICE_ENV_FILE`, with User read |
| Netlify | nothing: Netlify's public API answers no credits, invoices or spend | none |
| Railway | nothing, so the line keeps "No reading": Railway has no read-only token, and one that reads the bill can also change things | none; leave `OGM_COSTS_RAILWAY_TOKEN` and `OGM_COSTS_RAILWAY_WORKSPACE_ID` empty |
| Image generation | the calls booked in `OGM_FAL_LEDGER` this month at list price, an estimate | none |
| Cloudflare R2 and Workers | billable usage of the period, without a plan's base fee | `OGM_COSTS_CLOUDFLARE_TOKEN` with Billing Read, and `OGM_ASSET_CDN_R2_ACCOUNT_ID`. Without the token: the R2 estimate of the hourly CDN report (`docs/ops/asset-cdn.md`), with no Workers in it |
| GitHub Actions | the month's Actions charges after included minutes | `OGM_COSTS_GITHUB_TOKEN` with organization Administration read (Plan read for a user account), and `OGM_COSTS_GITHUB_ACCOUNT` as `orgs/<organization>` or `users/<user>` |

### Limits and emergency stops

Only administrators change these, on the same page; an administrator's agent can read the costs, but not change a limit
or lift a stop. A limit shown before anyone saved one is a suggestion: it alerts nobody. For a saved limit, each admin
gets one mail per period from 80 %. At the limit the provider stops by itself only where an admin turned that on.
Every change is kept in `cost_events` with who and when. A stop is kept in `cost_controls`, so it survives a restart.

The API asks the database before each paid call. Host scripts read `OGM_COST_STOPS_FILE` (default
`~/.local/share/ogm/cost-stops.json`), which the API writes at its start, after each change and every minute. If you set
that name, set it for the API, the image broker, the fleet tick and your deploy shell alike. No file means nothing was
stopped; a file that cannot be read stops everything that reads it. With the API down, a script obeys the last file.

| Stop | What it stops | What goes on |
| --- | --- | --- |
| Agent plans | job admission and filing, the fleet tick's launches, game chat, New Game talk, look checks; workers of running builds are stopped, their work is kept | workers of tickets the app did not file, until they finish |
| OpenRouter | the image bake-off, the only call to it in this repository | |
| ElevenLabs voice | new calls and dictation, new narration lines, voice samples | a call that is open now; lines made before |
| Netlify | uploads by `apps/web/tools/deploy.sh` and `apps/site/tools/deploy.sh` | the site that is live, its traffic and its bill |
| Railway | `ogm-railway-deploy <sha>` | the API and rooms that run, and their bill; `rollback` |
| Image generation | logos, backgrounds, image mocks, `fal3d.py` | pictures already queued with the provider |
| Cloudflare | uploads to R2 by builds, cards and `ogm-games-upload`; `ogm-app-deploy` and `ogm-games-cdn-deploy` | published games, the app, their reads; `rollback`. A new build plays from the studio host: run `ogm-games-upload` afterwards |
| GitHub Actions | every active workflow of the instance and core repositories is disabled, and only those are enabled again | runs that have started |

The Actions stop needs Actions write on the account of `OGM_INTAKE_GITHUB_TOKEN`. Without it that stop fails and the page
keeps the line on. Stop all still stops everything else, and logs an `admin-alert` with `cost_stop_sync_failed` each minute.

A build that was running shows "Paused by an admin". When the agents are back, the API posts one message on each ticket
whose worker it stopped, and the worker goes on from there.

The fleet tick needs [its patch](../../ops/patches/fleet-tick-cost-stop.patch) once, after the two under "App work while
Aiur is paused" and with the same commands. Without it no app work starts while agents are stopped, but rows already in
the queue do.

A host that still starts the Executor's own `mock-broker.py` instead of the `ogm-mock-broker` unit
([why](../../ops/patches/ogm-mock-broker-scope.md)) does not ask the stops there: workers' mocks, voice samples and look
checks go on. Move it to the unit, or stop that broker by hand.

## Review cards without aiur

With `OGM_REVIEW_CARDS_DIR` set in `api.env` to the host's `assets-local/review/pr-looks`, the Tasks and
Reviews screens of the instance owner and the administrators list each `<round>/card.json` changed in the last 14 days (newest 40) whose `repo` and `ticket`
are still open. The list leaves out a card the owner already answered or dismissed.
The `repo` must be one this instance knows: the core repository, the instance's own, or a game's. A round with two or more media files shows one
card per file, to like or dislike with a note. A round with one file asks its `options` (default Approve / Needs
changes). A worker's question is a card with `"kind": "question"`, a `question` and `options` as labels or
`{ "label", "file" }`; options without a file are asked in words. A named file that cannot be read keeps the card
from being answered, and the app tells the worker once. Sending the answer is final, including partial picks. It goes to the ticket as one app message
(`WorkRunner.message`, key `review-<card id>`), and `gm work ingest` resumes the ticket's worker with it, in review or at work. A dismissed card tells the worker, once the time to undo has
passed, to go on with its own recommendation; a closed ticket hears nothing. Rewriting a
`card.json` makes a new card.

## Check the review deck on prod

`gm qa review-e2e` checks a review round and a three-option Command in the deployed app. Review decisions and
Command answers require the instance owner or an administrator; the dedicated QA maker cannot perform those owner-only steps. The current QA creator is its own account: a maker
that owns one private game (`QA Review`), never a person's account. It is separate from the account used
for play checks. The QA game has no repository and no aiur instance: its rounds and Commands are seeded on the host, and what
the app sends to aiur for it is recorded on the host instead of starting an agent.

1. `ops/bin/ogm-qa-session` signs the QA maker in (creating it and its game the first time) and writes the session
   into `~/.config/ogm/env/qa.env` (mode 600). It prints the
   account, the game and the key names it wrote, never the cookie. Its default output, including with a configured
   `OGM_ENV_DIR`, also refreshes
   `~/.config/ogm/qa/storage.json` (mode 600) for signed-in browser captures. A custom `--out` does not replace that
   shared browser state. The session and its agent proof expire after 24 hours; run it again for later captures.
   `ops/bin/ogm-qa-session --second` signs in a second QA maker, for what takes two people, such as copying a test game
   and offering a change. Its session is in `~/.config/ogm/env/qa-maker-2.env` and
   `~/.config/ogm/qa/storage-maker-2.json`, and it starts without a game. Test accounts reach each other's test games by
   the rules of every other game: visibility and the access list. Nobody else finds them, administrators' lists included.
2. After obtaining a fresh instance-owner session with edit access to the QA game, run
   `gm qa review-e2e --sha <deployed sha>`, at 390×844, 844×390, 820×1180 and 1180×820: seeds a round (picture, clip,
   sound) and a Command (A picture, B clip, C sound), opens every option of both on its card and in the viewer, sends
   the round a note that asks for changes, gives the Command's B a thumbs up with a note, and checks that both
   verdicts reached the QA game's aiur boundary and that the page showed no error.
   It fails the size on what the creator would see broken: a picture with no pixels
   (`naturalWidth` 0), a clip that has not played a frame within 10 s or has an error (a looping clip drops to
   `readyState` 1 for a moment at each loop, so `readyState` alone is not the test), a sound with no length, media that is
   covered or transparent, an option that is missing, or a viewer without its votes; the failure names each element.
   It opens `/<game id>/review`, the QA game's own review page. The QA game is a test game, so no list names it, the
   owner's included; whoever may review it still reads it by id. For the same reason the next part runs only with
   `--creator-only`, as the QA maker, whose Activity does list the game.
   First, at each size, that check seeds a running and a closed ticket on the QA game (each with a summary, a picture, a clip,
   a sound and a quoted verdict), opens the hammer, taps the running ticket and then the closed one under Completed,
   and fails the size when a detail lacks its summary, its three media or the quote, scrolls sideways, or has media
   that did not load; one still per ticket.
   One run at a time per QA env dir (`~/.config/ogm/env`): a second run waits up to 30 minutes for the first,
   because each run clears the QA game's fixtures and would wipe the other's cards.
   It deletes its fixtures, saves stills per size in `assets-local/review/app/qa-e2e/<sha>/` and ends with
   `exit=<n> qa-review-e2e` (0 passed, 1 failed). `--inject-regression` hides the round's note box and
   `--break-media` answers the review picture with a 404, each to prove a broken deck fails the run.
   For the additional daemon-delivery check, use `gm qa review-e2e --daemon --sha <deployed sha>` with the same
   instance-owner session. It creates a fresh Aiur daemon for this run, makes a real ticket-scoped Command, and
   checks the answer in Aiur and the round's rework note in a scripted worker's next turn. It fails if either receipt
   is missing. The normal command remains available without a daemon; `--creator-only` cannot verify these verdicts.
3. After a service deploy, auto-update calls `ops/bin/ogm-qa-review-hook <have> <want> --attention <file>`. The
   [public app publisher](web-deploy.md) runs that hook with `--web` after uploading. Its
   `--creator-only` replacement checks ticket details at four sizes, reads the seeded review, loads and decodes its media, and confirms
   the non-owner Command feed is denied. It reports `qa-review-creator-e2e`; owner review and Command verdicts are
   unchecked. The full `gm qa review-e2e` requires a freshly signed-in instance owner with edit access to the QA game and is not claimed by this check.
   It runs when the deploy changed the review deck (`apps/web/src/**review**`,
   `apps/web/src/features/{worker-builds,commands-inbox}/`, `apps/web/src/app/StudioMenu*`) or the review API
   (`services/api/src/{review-rounds,commands,previews,qa,worker-progress,blobs,blob-proxy}/`) and appends one line to the attention file when the run fails, which wakes the Executor. Its log is
   `~/.local/state/ogm/qa/review-e2e/<sha>.log`.

   Every app deploy also runs `gm qa app-routes` with the fresh QA session. It opens `/all/activity`,
   `/settings/budget?for=me` and the QA game's review inbox, requires their reads and loaded screen states, and fails the hook for
   an error or incomplete screen. A screen that did not finish names what it waited for and the requests that were
   still open. Its log is `~/.local/state/ogm/qa/app-routes-e2e/<sha>.log`.

   Changes to room entry, the shared room shell or the rooms service run `ops/bin/ogm-qa-rooms.ts`.
   Two signed-in iPhone WebKit contexts use the QA creator and `qa-health-player.env` sessions. Both
   accounts need play access to Blobs. They verify that the invite URL and room code reach the same
   live room, both players can ready up and the host can start, and either account can host after leaving
   or following an invalid invitation.
   For the creator check, set `OGM_QA_ROOMS_OWNER_GAME=<game-id>` in `qa-hook.env` to a playable test
   game owned by the QA creator. The check uses the account's default QA game if it has a build on main.
   It fails and names the missing check if either account is unavailable or the creator has no playable
   test game. The journey creates and ends rooms under the QA accounts. Its log is
   `~/.local/state/ogm/qa/rooms-e2e/<sha>.log`.

   The same changes, every app upload and every Blobs publish also run `ops/bin/ogm-qa-blobs-online.ts`, and the
   preview's MVP check runs it as `blobs-online`. The QA maker and player play a whole online Blobs match at phone size,
   one in WebKit and one in Chromium: room and Copy link, join, start, attacks both ways, 10 seconds without a
   connection, one winner, rematch, leave and return. It takes at most about six minutes and spends one of an account's
   ten room invitations a day. Exit 75 is inconclusive (a slow machine, no session or no invitation left), never a pass.
   An attack passes when it landed, or when the other player's clear cancelled it and both pages name the same attack and
   state; `report.json` says which, and an attack that one page earned and the other never got fails as lost (#5079).
   Pictures and traces of a step that did not pass are in `~/.local/state/ogm/qa/blobs-online/`; the traces hold
   session cookies, so they stay on the host. `--public` runs it once against the public app, and `--chromium --minutes 28`
   looks into a fault on a machine too slow for the real run; no hook passes either.

   `ops/bin/ogm-qa-short.ts --app <address> [--sha <commit>]` is the short check of a version: sign in, open every
   released game, write a save and read it back, two players join a room and start a match. It is meant to take about
   five minutes and stops after ten. It runs on any machine with a built checkout, Playwright's browsers and the QA
   session files; its header lists them. It answers passed (exit 0), failed (1) or inconclusive (75): a machine that is
   too slow or too busy, a missing session or an app that does not answer is never a failure. The save goes into slot 3
   of the QA maker's own game, and each run spends one of an account's ten room invitations a day. Nothing runs it yet
   (#4132); the long checks stay with the hooks and `ogm-qa-mvp`.

   Every app deploy also measures phone performance after signing in the QA creator. The check uses a fresh Chromium
   context for each surface, an Android-sized viewport, 4x CPU slowdown and a 4G network profile (150 ms latency,
   1.6 Mbps down); it is an emulation, not a physical-phone benchmark. Service workers are blocked to prevent writes
   outside the QA save guard, so the repeat load does not measure service-worker caching. It records cold and repeat loads of the games
   list and Blobs' first frame, then samples animation-frame intervals on the list and in Blobs Endless. A Blobs load is
   timed from the game frame's navigation to its first playable frame, so the shell's own load is not in it.

   **Red means slower than the version players have** (#5052). The same run measures that version too, on the same
   machine. `ogm-web-preview ensure` keeps its build, or builds it again, and the preview serves it to a browser with
   the cookie `ogm-preview-build=<commit>`. A load fails when it is more than a quarter slower and at least 500 ms, the
   frame time when it is more than a quarter slower and at least 20 ms, each in two rounds. Exit 1 names each number
   beside the one players have; exit 2 means that a reading is missing.

   The hook prints `unchecked qa-phone-performance` with the reason when there is nothing to compare: players already
   have this version, the public app doesn't say which one they have, or the preview has no build of it. This holds no
   release up. After an update of `apps/web/tools/preview-*.mjs`, restart `ogm-web-preview.service`.

   The report also names a Blobs load above 8 seconds, or a second load above 2 seconds, as `overLimit`. No verdict hangs
   on it: this machine's speed is not a phone's. Not covered: the editor and other screens, a cost that only shows
   without a graphics card, and the API, which both versions share here.

   The report is `~/.local/state/ogm/qa/phone-performance/latest.json`, with the deploy log in
   `phone-performance-e2e/<sha>.log`. For each failure, file a performance issue with the two commits and numbers.

   The hook also runs `gm qa new-game-e2e --preflight` when game templates, the game repository template, games API routes,
   or commit service change. `ops/bin/ogm-host-setup.sh` installs and enables `ogm-qa-new-game.timer` for a daily
   preflight. The hook saves `new-game-preflight/<stack sha>.log` with the preview SHA when the checks pass.
   Run the [New Game preview smoke](#check-new-game-on-the-tailnet-preview) deliberately to create QA games and save media.
   The hook remembers the attention file passed by auto-update for the timer; alternatively set `OGM_QA_ATTENTION`
   in `~/.config/ogm/env/qa-hook.env`. Check the timer and its journal with `systemctl --user status
ogm-qa-new-game.timer` and `journalctl --user -u ogm-qa-new-game.service`.

   Changes to the games host, games/build API or games route also run `gm qa games-cache --game blobs --json` after a
   fresh QA session; its log is `~/.local/state/ogm/qa/games-cache/<sha>.log`, and a failed cache check appends an
   attention line. Add `--browser webkit` to run the same check in WebKit (the iPhone engine) with an on-disk profile;
   app API JSON such as `/api/v1/games` is reported beside the second-load budget, not counted in it. After publishing a build, compare it with its predecessor using `gm qa games-cache --game blobs
--after-publish <buildId> --json`; this compares the files by content hash and reports transferred bytes without expecting a cache hit.
   The publish comparison uses the QA account, game origin and internal operator credential.

   The host's timers and hooks set `OGM_QA_BROWSER_CACHE=1`. The Chromium runs of `gm qa health-check`, `review-e2e` and
   `app-routes` then keep their HTTP cache in `~/.cache/ogm/qa-browser/chromium-<account>` (at most 512 MB each).
   Everything else in the profile is deleted before and after each run, so the check still opens as a new player, and
   every kept file is confirmed with the server before use, so a new deploy or a missing file shows at once. Each check
   reports the bytes it downloaded as `transfer` in its JSON, or on a `network:` line. Checks in WebKit, checks that
   intercept requests (`voice-e2e`, `new-game-e2e`) and checks that time a cold load (`games-cache`,
   `ogm-qa-phone-performance`) start empty. Game files are not kept: the API sends them as `no-store`. Set
   `OGM_QA_BROWSER_CACHE=0` to turn the cache off; deleting the directory is always safe.

   `ops/bin/ogm-host-setup.sh` also installs `ogm-qa-publish-review.timer`, which runs `gm qa publish-review-check
--all` every minute. It retries queued submissions and reports each pending post or published-build gap once until it
   clears; explicit `Prototype review: none` results are recorded as complete and
   do not alert. Check it with `systemctl --user status ogm-qa-publish-review.timer` and `journalctl --user -u
ogm-qa-publish-review.service`.

   `ogm-qa-held-review.timer` retries phone checks for held reviews independently of release-health processing.
   The release sweep and this timer share a lock. Each sweep attempts up to two review plays and two stored-proof
   posts concurrently, oldest attempt first within each group, with a five-minute per-game cooldown. Held plays verify
   their exact build without repeating the global frame and card checks. The sweep stops starting work after three
   minutes and lets running checks finish within their existing timeouts. A rejected release's queued
   post is retained in the private retry directory's `rejected/` subdirectory for diagnosis.

The host routes behind it, `/internal/qa/session`, `/internal/qa/review-fixtures[/<run>]`,
`/internal/qa/ticket-fixtures[/<run>]` and `/internal/qa/voice-fixtures[/<run>]`, take only the internal
token in `x-ogm-internal`.

For `--daemon`, install bubblewrap, Git and `ip` on the API host and enable unprivileged user and network namespaces.
Build a **development** Aiur release containing the memory-issue endpoint and the control rework API; the isolated
protocol check was verified against Aiur commit `c91bfa87a1aabaa1d5649893b0a2045de668fc44`. Set
`OGM_QA_AIUR_RELEASE_DIR=<absolute path to that release>` in `api.env` and restart the API. Run the compiled API with its
compiled QA worker files; the source-mode development server cannot load those helpers. A production release without the development memory endpoint fails the
check rather than selecting another tracker.

The daemon starts only on request, in private filesystem, PID, IPC and network namespaces with an empty home, a memory
tracker, random short-lived local credentials and a scripted worker. Startup probes the host filesystem, loopback and
IPC boundaries and fails if isolation is missing. It has no provider credentials or external network and cannot reach
real tickets. Its loopback HTTP endpoint is bridged through a private Unix socket. The sandbox runs as the API user, so
other processes with that same user can inspect its files or environment; it has no separate CPU or disk quota. The check
holds the existing QA-game lock, removes the review fixtures and stops the daemon on success or failure; an abandoned
run is stopped after 45 minutes, and API termination kills the sandbox. A forced API kill can leave a directory named
`ogm-review-daemon-*` under the API service's temporary directory: after confirming no QA check is running, remove
only that abandoned directory. Do not weaken the namespace isolation if the host cannot start it.

## Check voice on preview

`gm qa voice-e2e --sha <deployed web sha>` checks New Game dictation, ticket-chat dictation and two-way voice on the tailnet
preview as the QA creator, at 390×844. Read `sha` from `/ogm-build.json` on the preview and pass the same value in both
browser runs. Omit `--sha` to use the build served when the command starts. It fails if the served SHA changes during
the run. It seeds a QA-only New Game draft and a ticket named `QA voice`. Open the ticket's
conversation from Activity. The check replaces the microphone with recorded speech from
`packages/gm-cli/qa/voice-e2e/` (4.84 s in all).

1. In New Game, tap Voice, dictate "Make the sky blue.", and tap Send. The complete phrase must reach the seeded QA
   draft and the dictation socket must close cleanly.
2. In the QA ticket conversation, repeat those steps. Both messages go to QA fixtures.
3. Tap Voice, then Talk live, which opens Live voice. Play "Hello, can you hear me?" once the call is listening. The
   check looks for the final transcript and the reply's audio on the live socket and matches it to the audio the app
   played. It waits for the reply to end. It fails if the app played less of it than arrived, if far too little arrived
   for its caption, or if the call dropped. It checks both captions in Live voice, mutes and unmutes, returns to chat,
   reopens Live voice and ends the call. Both captions remain in chat.

One run at a time per QA env dir: a second run waits up to 10 minutes, because each run replaces the voice build. It
deletes the build and its chat, and saves stills, a silent `voice-e2e.webm` clip, and `voice-e2e.json` (SHA, browser,
steps, socket tally and cost) in `assets-local/review/app/voice-e2e/<sha>/` for Chromium or `voice-e2e-webkit/<sha>/`
for WebKit. Below each failed step it prints the error codes the voice service sent during that step
(`voice service errors: <codes>`, or `none`; `voiceErrors` in the JSON). It prints `cost elevenlabs characters=<n> minutes=<m> audio_sent_s=<s>
call_s=<s>` (characters are the account's usage before and after, so another session at the same time counts too;
`unknown` without `ELEVENLABS_API_KEY`) and ends with `exit=<n> qa-voice-e2e`. Each run spends ElevenLabs
transcription and conversational-AI credits, so it runs only when voice code changes: `ogm-qa-review-hook` runs it after
a stack deploy that touches a path in `ops/voice-paths` (the list CI's voice host job also reads). The hook reports an
incomplete check if the preview does not yet contain the changed voice frontend. Run both browsers once that preview
is live. The hook names the evidence folders and logs by the 12-character preview SHA and appends the 12-character stack
SHA when it differs. Logs are in `~/.local/state/ogm/qa/voice-e2e/` and `voice-webkit-e2e/`. The hook cuts off a run that
takes longer than `OGM_QA_TIMEOUT_SEC` (3600) and appends a `qa-voice-e2e failed` line to the attention file on failure.
Run `ops/bin/ogm-voice-host build` and `restart` before it when the voice host changed. Use reports with
`deploymentVerified: true` as evidence for the marked SHA, and check all three step outcomes.

`gm qa voice-e2e --target executor --browser webkit --sha <deployed sha>` checks the pinned Executor chat. It sends
text and waits for a reply, then uses Voice and Send to send dictated speech and see its reply in the journal. It
starts a call with Voice and Talk live, delivers a spoken turn to the Executor thread, and verifies that browser
speech synthesis completes the matching journal reply. It ends the call with Close voice.
With `OGM_AIUR_ENABLED=false`, Executor dictation still transcribes directly into the composer, and live voice
delivers each spoken turn to the OGM-owned journal and its answerer, like a typed message. Leave the aiur daemons
stopped for this check; game-target voice alone does not verify the pinned chat.
Run it only on an isolated QA instance because it writes real messages and uses voice credits. Sign in as that
instance's owner and set `OGM_QA_SESSION_COOKIE_NAME` and `OGM_QA_SESSION_COOKIE` in its separate `qa.env`. The
standard QA-role session is limited to build fixtures: when the API refuses that session the Executor thread (403), the
command exits 3 before opening a browser and `ogm-qa-mvp` reports `voice-executor` as unchecked. Evidence includes
`executor-voice-e2e.json`, `executor-*.png` and `executor-voice-e2e.webm`. Check `deploymentVerified: true` and all
three step results on the served SHA. For the aiur-off check, also require `threadSource: "ogm"` in the report and
confirm the daemons remained stopped. On the shared preview, the instance owner's signed-in phone check below is
required for acceptance.

On the physical iPhone, sign in to the tailnet preview in Safari. On Games (`/all`), open the pinned Executor chat at the bottom.

1. Tap Voice, allow the microphone, dictate one line and tap Send. Confirm the full line appears in the chat.
2. Tap Voice, then Talk live. Say one sentence and confirm the reply plays aloud.
3. Tap Close voice and confirm the call ends and the reply stays in the chat. Record the result on the review card.

For the separate Point at something check, select and comment on a UI library component. Confirm the posted comment
has the component, crop, route, viewport and build SHA, and check that the bar clears the bottom safe area.

## Check the ticket chat round trip

`gm qa ticket-chat` (#1417) chats with a running QA ticket over the app API when signed in as the instance owner with edit access to the QA game. It seeds a running ticket and a worker reply on the QA game, then:

1. send: uploads a picture and posts it with words to the ticket's conversation.
2. thread: the conversation shows the message as delivered, with the picture, which loads.
3. delivered: the ticket's aiur boundary received the words and one image whose bytes match the one the thread shows.
4. reply: the worker's reply on that ticket, read by game id, is a Command whose picture loads.
5. verdict: the creator's answer to that Command reaches the boundary.

It makes no agent run and spends nothing: the QA game's aiur boundary records what a real daemon would receive (a real
daemon writes the picture into the worker's `.aiur/inbox/`). The real worker leg is checked on a phone. It shares the
review E2E's lock, because both seed and clear Commands on the QA game, and deletes its fixtures when it ends. It prints
one line per step and ends with `exit=<n> qa-ticket-chat`. The deploy hook instead runs `--creator-only`, which verifies
send, thread and delivery as the dedicated QA creator and confirms the owner-only feed rejects that creator. It reports
`qa-ticket-chat-creator`; reply and verdict are unchecked. The isolated API tests exercise the full owner flow, and
`ogm-qa launch` retains the full check rather than claiming a GO for this partial check. The hook runs after a deploy that touches the
ticket chat (`apps/web/src/features/worker-builds/`, the composer, the API's `worker-progress`, `qa`, `build-chat` or
`commands` routes, or `packages/aiur-client/`), logs to `~/.local/state/ogm/qa/ticket-chat/<sha>.log`, and appends a
`qa-ticket-chat-creator failed` line to the attention file when it fails.

## Check the whole editor on the preview

Run this on the API host from the repository root, whose approved boards it compares with. `ops/bin/ogm-qa-session` renews
the QA maker's session in `qa.env`; the game must be one that account may edit, and nobody else may have it open.

```sh
gm qa editor --game <qa-game-id>
```

Every change is undone after its step, also when the step fails or the run is stopped with Ctrl+C. `before.json` in the
output folder holds the design as it was, should a machine crash in between. Three traces stay: the game's history has
the saves and their undos, the scenes that the check made stay deleted, and a catalogue pick and a rating each leave
commits in the game's repository (the picked asset stays in its asset list). Use a QA game, not one that people play.

On a map with scenes, a card goes onto a map scene, because the level may take no pieces where the game stands. The level
itself is then "not covered". The check makes a draft scene for each chip and deletes it again, so no scene of the game
changes. A card can only stand in a scene when the game's checkout has its asset.

It walks four sizes: phone, phone sideways, iPad (1180x820) and desktop. After placing a card with a tap it moves the
thing by dragging it, takes that back with Undo, and drags another card in. The first three sizes do this with a real
finger, desktop with the mouse. The report has these rows for each place with cards: "drag the placed thing" (on a map
"piece"), "Undo puts the dragged thing back" and "drag a card in". In the running game comes
"lock a placed thing": it locks the thing, tries to drag it, checks that Delete is off, and unlocks it.

Last comes the place "Play" (`--only Play`). With a card in the arena it turns a test switch on and reads it back from the
fight, opens the settings while playing, changes one in the running game and takes it back with Discard, then pauses,
makes one step and slows the game down. While it is paused, what the game says about itself must not change, and after
Edit it runs at full speed. A game without an arena, test switches or `editor.play` has these rows as "not covered".

The game must open in the new editor by itself: the check sets no preview switch. A failure is the editor's or the
check's to fix. What a game's manifest or the editor is known to lack is "not covered"
with its ticket: chips that only the board has (its-everdred/open-games#2089) and saved arena layouts (#3717).

## Check real chat replies on the preview

Run the WebKit text checks against the private shared preview as the fixed QA maker on its own QA Review game.
`ops/bin/ogm-qa-session` renews that account's session. `ops/bin/ogm-qa-chat-session` derives a mode-0600
`qa-chat.env` from the current QA session and host preview/API configuration. The MVP post-deploy check runs
both scripts automatically. For a manual check, run both before invoking `gm qa chat-e2e`. The host needs read
access to its configured trackers through `gh`, WebKit and ffmpeg. The ticket check needs an existing QA ticket with a
worker listening for messages, a finished QA job or an unfinished one. The pinned Executor chat requires instance ownership; a refused QA
session is reported as unchecked, as is a game conversation whose answerer is explicitly unavailable.

```sh
gm qa chat-e2e editor --sha <deployed-sha> --game <qa-game-id>
gm qa chat-e2e game --sha <deployed-sha> --game <published-qa-game-id>
gm qa chat-e2e executor --sha <deployed-sha>
gm qa chat-e2e ticket --sha <deployed-sha> --game <qa-game-id> --ticket <running-issue-number>
gm qa chat-e2e ticket --sha <deployed-sha> --game <qa-game-id> --terminal-job <job-id|latest>
gm qa chat-e2e ticket --sha <deployed-sha> --open-job <job-id|latest>
gm qa chat-e2e new-game --sha <deployed-sha>
gm qa chat-e2e editor --slow-reply --sha <deployed-sha> --game <qa-game-id>
gm qa chat-e2e editor --voice --sha <deployed-sha> --game <qa-game-id>
gm qa chat-e2e game --voice --sha <deployed-sha> --game <published-qa-game-id>
gm qa chat-e2e ticket --voice --sha <deployed-sha> --game <qa-game-id> --terminal-job <job-id|latest>
```

The checks open the editor's Chat drawer, Menu → Ask for a change on the published game's Versions page (without
switching to edit), the pinned Executor chat on Games, and the ticket conversation permalink in Activity. That menu
opens the same main-branch conversation as the editor. `--terminal-job` opens the actual completed, failed or cancelled
Activity card, verifies the job belongs to the QA maker and game, and reopens that card after refresh. It checks the
task's own conversation on its original branch, including jobs with no tracker issue. `latest` picks the QA maker's newest
finished job with no tracker issue and is unchecked when there is none. `--open-job` does the same for a task that has
not finished, in any of the QA maker's games: `latest` picks the newest and is unchecked when there is none. Its question
also goes to the task's worker and starts one when none is running, so no deploy runs it by itself. Each sends one
question, waits up to 60 seconds for the unique answer in the visible part of its thread, and refreshes the page to
check that the question and answer persist. For game and ticket conversations, the work audit compares
SQLite job IDs and tracker issues associated with the QA game before opening the chat and after recording it,
including closed issues. An unexpected browser write, failed read, changed deployment or new work on the QA game
fails the check. The standard post-deploy ticket fixture still checks message and image delivery.

`new-game` opens Talk with no picks, waits for the agent's greeting, asks its question and checks that a refresh keeps
the same conversation. It compares the QA maker's games, jobs and tickets, then closes the draft it opened. The
`--slow-reply` check sends the question to the API 24 seconds after Send and gives the browser a 504 two seconds later,
or a second after a busy API has stored it, as the public app's proxy does to a slow answer. The reply must still reach
the same turn, and the app must not call the message lost while the agent is answering.

`--voice` checks a live call in the editor's chat, the chat on a game's own pages, or a finished task's chat, with the
same signed-in QA maker and work audit at 390×844 in WebKit. It opens that chat, taps Voice and Talk live, and plays the
prerecorded question into the microphone. The check waits for the private conversation's saved reply and the browser to
finish speaking that reply, ends the call, and reloads to verify the spoken turn persists. Each run spends ElevenLabs
credits. Run with aiur stopped on the deployed preview SHA. Physical microphone input and audible playback still require
the owner's iPhone check in the editor chat.

Each run writes `chat-e2e.json`, reply and history stills, and an MP4 under
`assets-local/review/app/chat-e2e/<sha>/<run>/`.
Use an empty private directory for `--out`. Inspect the evidence before posting to the ticket and keep session files
and unrelated chat history private.

## Check paid APIs stay off during gameplay

`ops/bin/ogm-qa-paid-apis` proves on prod that a played game cannot spend on a paid provider while the admin setting
"Allow paid APIs during gameplay" is off. As the QA creator (`qa.env`, from `ops/bin/ogm-qa-session`) and with the games
origin as `Origin`, it posts to `/api/v1/voice/token`, `/api/v1/voice/dictation-token` and the QA game's
`/narration/render`, and each must answer 403 `paid_apis_off_during_gameplay`. It then uploads a preview whose script
calls `api.openai.com`, with the QA game's daemon hook secret (another linked game's when the QA game has none), and it must
answer 422 `paid_integration`. When no game daemon holds a hook secret, the upload route rejects every caller before
the scan, so it prints `preview: unreachable` and does not fail. It makes no paid call and installs nothing: each request is one the route rejects right after its gate (an empty body,
no narration lines, an invalid cache plan in the preview), so a broken gate answers 400, 503 or 422 `cache_plan_invalid`
and the check fails. With the setting on it sends nothing and passes.

`ogm-qa-review-hook` runs it after every deploy, logs to `~/.local/state/ogm/qa/paid-apis/<sha>.log`, and appends a
`qa-paid-apis failed` line to the attention file when a request is not refused. It ends with `exit=<n> qa-paid-apis`
(0 refused, 1 not refused, 64 missing configuration).

The canonical app and the trusted app previews in `OGM_PREVIEW_ORIGINS` use the creator voice routes. The API still
checks the session and target. A request from the games origin, a sandboxed frame with `Origin: null`, or an unlisted
browser origin stays subject to the gameplay setting.

Nothing else on the host can reach a paid provider from a game: the games origin's CSP allows `connect-src 'self'`
only, the voice host opens a provider session only for a token from the two gated routes above, and its narration
endpoint listens on its internal port, which no ingress exposes, behind the internal secret.

## Gate game releases on a production play check

`OGM_GAME_RELEASE_CHECK=true` in `api.env` holds main builds on the existing release pointer until the host
passes the exact build and its folded design revision. This requires `OGM_ARTIFACT_RELEASE_GATE=true` in both
`api.env` and `games.env`. Provision the QA session with `ops/bin/ogm-qa-session` before running the candidate checker.
It reads the exact build's manifest and folded design revision through the header-authenticated operator API. The
deployed game shell uses the QA session to load that build and check the first frame, the manifest's play path and
input. The separate signed-in Player matrix checks the live tile, its launch permissions and release overrides. The
checker logs inconclusive host results for retry and leaves the release pointer in place.

A confirmed candidate failure or a promotion policy refusal leaves the prior release live. A confirmed live failure on the same Player device
and exact release restores the previous usable release without changing source. If no playable predecessor is
available, the failed build is withdrawn. The host opens or updates the game's one repair issue in its registered
repository and stores undelivered failures under the QA state directory for retry. Give the existing commit app
Issues write access and configure `OGM_COMMIT_INTERNAL_URL` and `OGM_COMMIT_SERVICE_TOKEN` in `api.env`.
The existing `ogm-qa-release-health.timer` retries pending candidates and repair deliveries. Use the timer's journal
and the QA evidence folders to investigate a particular build.

### Backfill and rehearse before enabling

On the deployment host, pause game publishers and the deploy reconciler until the cutover checks finish.
Deploy the code with both switches unset. Take a database backup and preserve the prior service configuration.

1. From the deployed checkout, run `node ops/bin/ogm-qa-release-check.ts --repo "$PWD" --backfill` and save the JSON.
   It inventories each non-delisted game, including private and Coming Soon games, and identifies the build its
   main branch serves. `no_playable_build` records a game with neither an eligible build nor a release. Inspect
   any such row against expected access before continuing.
2. Run `node ops/bin/ogm-qa-release-check.ts --repo "$PWD" --backfill --apply`. This creates missing or mismatched
   releases for existing playable artifacts through the normal rights and Git checks. It retains the game's
   visibility and release state. Resolve any missing artifact, unexpected release or publish refusal before
   continuing. Rerun the read-only command and confirm `ready: true` and that every playable row names the same
   build ID on both sides of the switch.
   A public game already plays its live release with the gate off. For such a game this step also publishes a newer
   build and the design changes its owner saved but did not publish, so agree those rows with the owner first.
3. Run `node ops/bin/ogm-qa-release-check.ts --repo "$PWD" --rehearse`. This rechecks the inventory and plays each
   exact backfilled build with the production candidate checker without changing a pointer or filing an issue.
   Require exit 0. In a separate rehearsal deployment, enable the artifact flag in both services and verify the
   signed-in Player goes from Games to play and pause on each previously playable release, including a permitted
   tester's Coming Soon game. Compare the build IDs to the saved inventory.
4. With production publishers still paused, repeat the read-only comparison. Set
   `OGM_ARTIFACT_RELEASE_GATE=true` in both production service env files and `OGM_GAME_RELEASE_CHECK=true` in
   `api.env`. Restart the API and games host via the host's normal service deployment. Run the signed-in smoke
   check against the backfilled releases before resuming publishing. Enable the existing release-health timer if
   it is stopped.
5. Use a disposable registered, listed QA game with a known-good release. Record its live build ID from
   `GET /api/v1/games/<id>/published`. Run `gm publish <qa-slug> --sha <broken-sha>` for a commit whose bundle
   builds and passes the game's local tests but throws during startup. Require the release check to fail and
   verify the signed-in route still serves the recorded good build. Check the registered GitHub repo for one
   repair issue. Repeat with the same broken commit and check that the issue number stays the same. Repeat with a
   fixed commit and confirm its build ID becomes live only after the play check passes.

To suspend the new checks during an incident, keep the artifact release flags enabled so players continue to use
the last release pointer. Pause publishers before altering `OGM_GAME_RELEASE_CHECK`. Rehearse serving changes
before considering a return to main-branch serving, since the branch can point to an unverified build.

## Check every game plays on prod

`ops/bin/ogm-qa-game-health --repo <checkout>` checks each released game through the real signed-in games list,
tile, published build, manifest tap path, one input and pause menu. It runs the player, maker and admin sessions
in WebKit with an iPhone profile and Chromium with an Android profile. A private game is opened only with the accounts
that may see it: the admin, and the player or maker if they were given access or the game is in `OGM_MEMBER_GAMES`.
A run over all games leaves out test games and private games that never had a build (#3749); a test game can still be
checked by name. The iPhone profile uses emulated DPR 1;
matrix output and the saved report identify the emulated DPR. Check native-DPR rendering on a physical iPhone separately.
The checker uses live launch and artifact requests and verifies each session's identity and relationship to the game
before play. A missing path, wrong or expired session, bridge error, Try again, game asset 403/404 or browser error
prevents a passing check.
The player leg then opens the game a second time through its link (`/g/<id>`), as a player does who was sent one, in a
page that opens before the running game closes. `Try again` there is a game failure, also when the API refused the
request (401 or 403); a 429 or a 5xx leaves the check incomplete, as on the way through the list. A link whose game
never starts is a failure only on a healthy host: the frame controls, and the game frame's own rate, are read again
first, and a starved host is inconclusive (exit 75). An unprovisioned maker or admin session is reported as a skipped leg,
except the admin's for a private game that no other account may see: nothing would open it. That, session setup errors,
capture-slot timeouts and browser deadline timeouts report an incomplete check (exit 2). A game that starts directly
in play declares `"playArea": { "tap": "" }`. An absent tap path is a failure.
Blank-page and rendered-page frame controls check the host before each leg and again after a first-frame or tap
timeout. A failed control or a rate below 20 fps reports host starvation as inconclusive (exit 75); other observed
game failures remain failures. The report retains the measured frame rates and any original timeout.
A leg that fails while the API restarts (a deploy drops prod for seconds) is `inconclusive-host` (exit 75), not a P0
(#2377): when a leg fails, the check reads the API's `/healthz` uptime on `OGM_API_PORT`, waiting 2, 5 and 15 s for an
API that is still starting, and a process started from 30 s before the leg began onward marks the restart window. Its
first failure names the restart; the original failures follow it. The request stays queued and the retry timer runs
it again a minute later. An API that never answers, or that has been up since before the window, fails as before.
The report records every HTTP error URL with grants and query strings redacted. A request that fails without a
response is recorded with its Chromium `net::ERR_*` code or as `cancelled`, `timeout`, `connection`, `other` or
`unknown`, never with the browser's error text. Expected read-only denials for
owner, player, maker and admin sessions remain in the report without failing the check; unexpected errors still fail it.
For the owner, maker and admin these include `401 fresh_sign_in_required` on the background reads that need agent proof,
which no health session has. A plain `401 unauthenticated` on the same reads still fails.
An explicit missing game grant for an authenticated, verified player, maker or admin session is reported once per game as
`skipped (no QA invite)` and leaves the matrix incomplete (exit 3), without repeatedly alerting or holding the queue.
The notice rearms after all player, maker and admin legs pass. Unrelated failures and unverified identities are still reported;
a 404 alone does not establish a missing invite.
Canvas-only title controls can use `@x,y` in the tap path, where each coordinate is a fraction from 0 to 1 of the
visible canvas (for example, `@0.5,0.8`). A game that asks for a name adds `host:done` after the step that opens OGM's
text entry, with `type:<text>` in between to type something. The same path works for an account whose save shows Continue
instead (see the [CLI reference](../reference/cli.md)).
Signed-in game-list media uses the app's API origin, which forwards media to the games host with its existing grant.
The game frame remains on the separate games origin.

Run `ops/bin/ogm-qa-health-sessions` on the host to provision the three QA health matrix roles: player,
maker and admin. It writes the session files with mode `0600` and never prints cookies; `qa-health-owner.env` holds the
admin session, for `gm qa catalogue-check` and `--role owner`. Run it once. The hourly and publish drain then runs it
with `--renew`, which re-signs existing session files within a day of expiry (so every run, with 24-hour sessions) and
never writes a new one; a failed renewal adds one Executor attention line. The maker and admin legs must not own the
game. The health report
records the role actually used for each leg. A shared `qa-health-owner.env` takes precedence over older per-game
owner files. Install the hourly timer with
`ops/bin/ogm-host-setup.sh`. Deploy runs the matrix; game-publish queues it. Failures append P0 lines to the
configured Executor attention file and retain a still, console and network log in a unique run directory under
`assets-local/review/app/game-health/`. A missing player session leaves the check incomplete, and so does a missing admin
session when there is a private game that only the admin may see; otherwise missing maker and admin sessions are reported as skipped until an
operator provisions them.
Set `OGM_QA_ATTENTION` in `qa-hook.env` to the writable Executor attention file, or configure the remembered
`attention-path` under the QA state directory. Without a writable destination, requests stay pending and cannot
alert the Executor.
For a game whose launch is on hold, set `OGM_QA_HEALTH_HOLDS` in `qa-hook.env` to a comma-separated list of game
slugs or IDs. The check reports each skip and does not treat it as a failure. Remove the entry when the hold ends.
`OGM_QA_HEALTH_TIMEOUT_SEC` in `qa-hook.env` limits the deploy hook's matrix in seconds (default 0, no overall limit;
each individual check remains bounded).
The release-health timer consumes committed publish, rollback, activation and relisting events, retaining its cursor in
the database when a check cannot start. A publish to main of a public game that has a release, and that released nothing
(mostly a refused one), queues the same check as an activation (`game_health_events`). Its check does not use a pass from
before the publish. A Coming soon, private, test or delisted game queues none, and a queued check of a game that has
become Coming soon is dropped without a report. A separate retry timer drains retained hourly requests after the worker exits.
The first sweep checks release events committed since the monitoring migration was applied.
It skips ineligible rows and reports a P0 if a release was superseded before it could be checked.
On mobile, the check uses a visible game
button or a game-owned tap; a game offering only a host stick fails as unsupported because WebKit cannot drive a touch
drag through Playwright. It never substitutes a mouse or keyboard gesture for that phone interaction.
The health check verifies that the game stays running after input and that pause opens. Games may expose
`window.__ogmHealth.inputRevision` and increment it after an input changes game state; when present it must advance.
Without that optional signal, the check confirms input was sent but cannot verify its effect on game state.
One publish costs, with all three health accounts provisioned: a released one, one matrix (6 game openings) plus the
link in its 2 player legs; a refused one, which had no check before, the same 6 openings plus 2. Every other sweep of
the matrix, the one after a deploy included, now also opens each game's link twice.

To protect existing progress, the browser blocks service workers and save and play-lease writes while leaving their
reads and launch authorization real. This does not verify a returning player's service-worker cache or save writes.
A game that cannot reach play without those writes fails the check rather than modifying a save.

Before any play, every app domain (`OGM_PUBLIC_APP_ORIGIN` and `OGM_APP_ALIAS_ORIGINS` in `web.env`) frames the first
game's build in WebKit with `gm qa frame-check <frame url> --app <origin>...` (#1297). It fails when a domain does not
load, the browser logs a refused frame (`frame-ancestors`, `frame-src`, `X-Frame-Options`), the frame stays empty, or
an alias does not redirect to the app origin; a failure is checked once more, then appends one `qa-frame-check failed`
line to the attention file and fails the run. A missing `OGM_PUBLIC_APP_ORIGIN` or `OGM_GAMES_ORIGIN` fails it too;
only an instance with no tested build skips it. WebKit comes from the setup's
`playwright install --with-deps chromium webkit`. `apps/web/tools/deploy.sh` runs `ogm-qa-game-play --frames-only`
after every upload.

`gm qa catalogue-check [--app <app origin>]` uses the provisioned `qa-health-owner.env` session in 390 × 844 WebKit.
It opens Catalogue, Visual and Low poly, applies the SIDEKICK Goblin Fighters pack filter, checks that the displayed
asset count falls, and opens the pack to check its thumbnail and up to three model previews. The check uses Load more
to look through up to three pages of each category when the first page has no rendered model.
Both modes require generated covers for the visited category and pack cards. The full audit records any cover failure
and continues the listing and audio checks. Run `gm qa catalogue-check --browse-only` to check just the phone journey.
The owner fixture uses the same session as game health. Provision it with `ops/bin/ogm-qa-health-sessions` and refresh it with
`ops/bin/ogm-qa-health-sessions --renew`. The full audit checks each asset kind's authenticated listing with the regular
QA session even when the owner fixture is unavailable, and records an incomplete verdict until the owner journey passes.
It reads every audio listing page and checks playback for 3 evenly spaced items per category plus items changed since
the last pass; a failed or unreached item counts as changed until it passes. After 5 minutes it stops with a
`sampled audit: ...; partial: ...` line, which is not a failure. An item with no audio preview at all fails at once as
"no audio preview (catalogue data)"; a collection card is checked by playing its pack's first sound.
`ogm-qa-catalogue-full.timer` (Sundays 11:00 UTC) runs `ops/bin/ogm-qa-catalogue-full`, which calls
`gm qa catalogue-check --full` (every item, no time limit), logs to `catalogue/full-DATE.log` and appends a failure to
the attention file. A final failure appends one
`qa-catalogue-check triggered by ... failed or needs retry` line to the attention file. After catalogue changes, the post-deploy review hook queues a
durable `ogm-qa-catalogue.service` request after the time-sensitive checks; the web upload also queues an audit after the
new payload is live. Neither waits for the audit. The retry
timer restarts retained infrastructure failures, refreshing the QA session on each attempt, up to three attempts per deployment event. An exhausted event is reported once and is not retried; a later API deployment or web upload has its own event. The audit has no overall deadline by default.
An inactivity watchdog stops a silent worker after 15 minutes; set `OGM_QA_CATALOGUE_IDLE_SEC` or
`OGM_QA_CATALOGUE_TIMEOUT_SEC` to change the idle or overall limit. The audit reads the deployed build marker before,
during, and after the walk, along with the API process and catalogue generation; a changed or unavailable identity makes it incomplete and keeps the request for retry. Install
the service and timer with host setup before relying on this check; logs under the QA root's `catalogue/` directory append
each attempt under its trigger commit, with the actual audited identities recorded in the output.
Configure the QA attention file so a failed audit can be reported and removed from the queue.
If reporting fails, the request remains queued for the retry timer.

Next, `gm qa cards-check --app <app origin> --out <dir>` opens the games list in WebKit at 390x844 with the QA session,
showing every game's real card (the API's internal `/internal/qa/cards`, QA and delisted games left out), and requires
each card's thumbnail and logo to load within 30 s and stay visible for 5 s (#1312). It visits twice, as a returning
phone does: first with the cards' originals only, then a reload that shows that cached list until the live list (with
its display variants, images slowed to a phone's pace) lands, so a card that blanks while its art changes fails. It runs in every mode, including
`--frames-only`; a failure is checked once more, then appends one `qa-cards-check failed` line naming the card, the
image and what it did, with `cards-check.json` and a still under `assets-local/review/app/cards-check/`.

The full play check and web-deploy `--frames-only` check also run `gm qa resume-check --app <app origin> --out <dir>`
with the QA session and real network; targeted game-publish checks skip its long wait.
Phone and tablet WebKit simulate visibility changes after 30 seconds and five minutes and record selected-game timings,
request categories, service-worker control, image decode samples and stills. This does not simulate physical iOS suspension; check that on a device.
Before each sample, a blank-page WebKit control below 20 fps reports an inconclusive check/host problem (exit 75); retry on a host with capacity. After a failed sample, a neutral rendered-page control also checks for browser starvation that a blank page may miss. The report identifies each control by viewport, background interval and kind. If a games or deploy request fails during resume, a slow rendered control does not mask that independent failure. Neither control waives the one-second resume threshold; a healthy control cannot rule out starvation affecting the loaded page alone.

`ops/bin/ogm-qa-game-play` is a diagnostic replay of each published game (#1272). It plays the version the game's
players get: a public game's live release, even when a newer version on main was refused, and for any other game, or a
public one without a usable release, main's newest tested build. With `OGM_ARTIFACT_RELEASE_GATE` on it always plays
the release. For each game it runs `gm qa play-check <game id> <build id>`: production's app shell at 390×844 and 844×390, signed in as
the QA creator (`qa.env`), waits for the bridge handshake and the game's `load.frame`, takes the game's first tap path
from its hosted `manifest.json` (the first mode's `tap`, else `playArea.tap`), and makes one input: a drag on the
host's move stick, else a key bound to `move.right`, else a swipe. It fails when the bridge is not ready, the shell
shows Try again, no first frame arrives, a tap never appears, the frame is blank, or the input changes the frame no
more than waiting does (it needs 2% more of the frame, or at least 0.5% and four times the most any of three idle
windows changed, so one small puzzle piece moving counts but a piece falling on its own does not, #2131). Idle is
measured once the picture has stood still for about 1 s (up to 6 s, else the result says "never still"), so a fade-in is
not idle change. Ten shots taken while the input is held also count a compact patch of change that keeps travelling one
way, however small (a hero walking), unless a patch travels as far in ten idle shots. A change of nearly the whole frame
is a flash, not movement, unless the view keeps scrolling through the input's shots and not the idle ones (a camera
following the player). In a scene that flashes, a held shot is compared with every idle shot and counts by its nearest
one, and about two thirds of the held shots must differ, so a flash in one shot is not movement (#4400). In those ten shots, a pixel whose new colour lies within its neighbours' colours is a camera
nudge, not a change (#4382). The frame is measured without OGM's own buttons and stick. A game that reports its state must change that too. The frame alone decides
for a game that reports none or only its save as one string (#3727), and after OGM's text entry was open, which ends the
replay that the state is read from. Where the stick did nothing, the game may wait at its own prompt ("A: FIGHT"): the
check then presses the on-screen buttons until one goes on in the game, with the code of the
[input check](../reference/input-check.md), and tries the stick again, up to four times and only while time is left
(#3151). Only a stick that then moves the game passes; a button that opens a menu, where the stick moves a highlight, does
not count. The path in the report says `press "a" in the game's prompt`. A missing or empty tap path is unchecked. Games that start in play can declare
`playArea.directToPlay: true`; they must still pass the frame and input checks. An uncaught page error fails. A swipe
that moves nothing is reported as unchecked instead, unless the host should have drawn the game's declared `move`
stick. One game plays at a time, in the capture slot, and
each play has a load-adjusted wall-time budget capped at 340 s; capture-slot waiting is capped at 90 s. Operator JSON reads retry transient failures and report their final cause. Transport, access and temporary server failures are inconclusive. A release check treats a 404 as a missing artifact only when games-host confirms the file is missing. Invalid build JSON fails the check. A boot timeout is inconclusive. After a failure, a shell frame probe below 10 frames in 3 s, or one that cannot run, makes the result inconclusive (exit 75), but not after a failed tap, a game page error or a replay mismatch: those stay game failures (#2118). A tab crash or page over 4 GB is a game failure after navigation completes; before that, the host could not open the game. Before each tap, and again when a tap times out, the check waits up to 20 s for two animation frames within 1 s; a timed-out tap without them is `inconclusive: renderer starved (software compositing)` with the measured frame gaps (exit 75), since Playwright's tap needs consecutive frames to settle and software WebKit drawing `backdrop-filter` can fire one every ~10 s (#2124). The check's browser also turns `backdrop-filter` off in the shell and the game (an init script), because software WebKit drawing it on a loaded host starved every Blobs play (#2131); the published game is unchanged, its stills show the glass flat, and `play-check.json` records `backdropFilter: "off"`. A game that fails is played once more and fails only when both plays fail: a loaded host
can miss one boot, a broken game misses both.

The check pins the app's game metadata and design to the selected build and absorbs its writes. It uses the deployed
shell and real QA authentication for frame and asset access. Stills (`play.png`, `ingame.png`, `input.png`, `end.png`)
and `play-check.json` (verdict, bridge trace, page errors) land in `assets-local/review/app/play-check/<build>/`.
Per-orientation evidence goes in `phone/` and `phone-landscape/`.

Every `play-check.json` carries a verdict of `pass`, `fail` or `inconclusive-host` (#2150), the build it played (game id,
build id, and the core pin from the build manifest's `sdk`), the device (viewport, size, device scale, WebKit, touch)
and the path: the steps it actually ran (`open the game`, `tap Play`, `stick right`). An `inconclusive-host` run (a
starved renderer, a starved shell, a capture slot or browser the host could not give, exit 75) adds the host evidence:
load average, CPUs, the shell's frame count and the WebGL renderer. A `fail` adds the game evidence: the step that failed
and the stills. With the internal API configured, the command records the combined result on the API
(`POST /internal/operator/games/<id>/builds/<build>/play-checks`). The API keeps a record only when a viewport failed or
the phone portrait play passed, so a run the host could not play never replaces the build's last pass or failure. A
pass the API did not record exits 75 with a `check/host problem` line. A recorded pass whose held round could not post yet
is a pass: the command prints why the round waits, and the next passing play posts it.

A published build's prototype review round posts only once its build passed on the phone portrait profile with no
viewport failing (a landscape play the host could not run does not hold it back): without that pass, `gm publish` reports `prototype review waits: <reason>` and the API holds the round; the next passing play posts
it, with a first Works line naming the build, device and path that passed. `gm qa publish-review-check` reports a held
round as held, not missing, until its build has a phone pass; after that a round that still has not posted is a gap. `ogm-qa-game-play` plays an `inconclusive-host` build once more when the 1-minute load per
CPU falls to `OGM_QA_LOAD_MAX` (default 1.0) within `OGM_QA_LOAD_WAIT_SEC` (default 600 s), counts inconclusive plays
per build in `<OGM_QA_ROOT>/play-inconclusive.json`, and the second one writes a single
`qa-game-play inconclusive-host` attention line for that build; the review hook adds no line of its own for it.
The wrapper also treats a missing, invalid or mismatched play report, a missing phone orientation on a passing report,
and a browser setup failure before a game opens as host problems rather than game failures. A confirmed game failure
still takes precedence when another check is inconclusive.

`ogm-qa-review-hook` plays the build just published after every publish (`--game <slug> --build <id>`; `gm publish`
allows the hook 150 minutes for review and replay, and queues game health), and every game after a deploy that touches the boot path
(`apps/web/src/{routes/game,features/editor,features/room}/`, `apps/web` build files,
`packages/{contracts,host,iframe-bridge,sdk}/`, `services/games-host/`, `services/api/src/{games,builds}/`). A game that
fails appends one `qa-game-play failed` line to the attention file with its failures, the bridge messages it got, the
host's load average and its stills folder, and fails the hook; a crash of the check itself exits 70 and the hook writes
the line instead. Replay a build against an older shell with `--web-dist <web build>`; `--stall <seconds>` holds the
game's load reports that long after the first, the silence that left the shell on Try again (#1267).

## Crash and app-open telemetry

The app shell posts to `POST /api/v1/telemetry/client-events` (#1318), signed in, at most 240 batches an account an
hour. It sends an app open on load (and again on return after 10 minutes hidden), a session end when hidden or closed,
first-frame and in-world heartbeats per game build, and crashes: the Try again overlay, a bridge timeout, a save that
could not be restored, a failed lazy chunk, a shell error, and what the game frame relays over the bridge's `fault`
message (uncaught error, unhandled rejection, CSP block, failed asset, lost WebGL context). Games relay faults once
their SDK has this change (a core bump). Each event carries the account id, a per-load session id, the origin domain,
the user agent, the app version (`VITE_APP_VERSION`, the commit `deploy.sh` built) and, for a crash, the step reached
(`loading`, `title`, `play`, `in-world`) with the last 20 breadcrumbs. The API stores events in `client_events`
(pruned after 30 days) and groups crashes in `crash_groups` by game, build and signature (crash kind, normalised
message, top stack frame, game).

`ogm-telemetry-listen` (unit `ogm-telemetry-listen`) reads the database read-only every 15 s and appends one line to
the Executor's attention file (`HS_ATTENTION`, else `OGM_QA_ATTENTION` from `qa-hook.env`; put overrides in
`~/.config/ogm/env/telemetry.env`) for each new crash group and each app open. App opens from a headless browser (the
play check below) are skipped. The first new crash of a signature opens an issue on `OGM_TELEMETRY_REPO` (default
`its-everdred/open-game-maker`, label `priority:1`, since the repository has no P0 label) with the build, the release,
tag and merged PR that published it, the message, stack, breadcrumbs and a repro path. The same signature in a new build
comments on that issue. GitHub failures are retried on later passes. State (cursor, filed issues) is in
`~/.local/state/ogm/telemetry-listen.json`; without it the listener starts from now. The post-deploy play check below
drives the production shell, so its Try again failures reach the same crash groups.

```bash
ogm-telemetry-listen stats --days 7   # per game and build: sessions, crashed sessions, crashes, first frames, in-world rate
```

## Prove the instance monorepo flow

Creator games live in the repository named by `OGM_INSTANCE_REPO`: `games/<slug>/` per game and
`packages/` for components the instance's games share. No repository is created per game. This run proves that flow on
the deployed app from a phone, so it happens after a deploy and needs the operator's sign-in. It covers acceptance
checks 3, 4, 7, 11 and 18 in [acceptance.md](../plans/ogm-v1-build/acceptance.md); record the results in the pull
request, since the planning pack is frozen.

1. Sign in at `<app-origin>/login`: the age screen, then passkey or magic link, then the games picker.
2. New game: complete "Talk it through" until the job is admitted. Note the game's slug.
3. In a clone of the instance repository, confirm `games/<slug>/` is on `main`, and that creating the game added no
   repository to the account.
4. Open the game and ask build chat for a change. When the build is tested, confirm the edit landed as commits under
   `games/<slug>/` and that nothing outside that folder changed.
5. Play the draft on the phone and tap once so sound starts.
6. Publish from Releases; confirm the `<slug>/v<version>` tag and the pointer move.
7. Roll back to the previous version; confirm a second release and its own `<slug>/v<version>` tag.

Save the phone screen recording under `~/.local/share/ogm/acceptance/<date>/` with a `SHA256SUMS`, as
[acceptance.md](../plans/ogm-v1-build/acceptance.md) describes. The helper reads the folder, the commits and the release
tags a run left in that clone and prints one record to paste into the pull request; it needs no token and writes
nothing to the repository. Its exit code names the step that did not land: 2 no `games/<slug>/`, 3 no `<slug>/v*`
release tag, and 4 fewer than two releases with `--expect-rollback`.

```
ops/bin/ogm-proof --repo <clone> --slug <slug> --expect-rollback [--out <dir>]
```

## Disk and journal

`ogm-status` shows the sizes of `~/.local/share/ogm`, `~/.local/state/ogm`, `~/.aiur`, `~/.local/share/aiur` and the
user journal. `~/.aiur` grows with agent workspaces and their `.claude/worktrees`; `git worktree prune` in a checkout
drops worktree entries whose directories are gone. A permanent journal cap (`SystemMaxUse`) is a sudo hand step.

### Storage retention

`ops/bin/ogm-retention` reports what it would remove (path, size, rule, reason) and changes nothing; `--apply` moves the
selections to `~/.local/state/ogm/purge/quarantine/<UTC stamp>/` and removes quarantine batches older than 48 hours.
Each run appends to `~/.local/state/ogm/purge/retention-<date>.log`.

- **Review media:** `assets-local/review/<ticket>[-…]/` for tickets closed 14+ days (`gh issue view`, repo from
  `OGM_RETENTION_GH_REPO`, default `its-everdred/open-game-maker`). Game folders such as `review/blobs/`, date-named
  folders and symlinked folders are never selected. Kept: open tickets, tickets labelled `keep`, `.keep` subtrees,
  tickets and `<n>-auto/` folders whose number is on a `judged:<n>@<sha>` or `judgedskip:<n>@<sha>` line of
  `OGM_HOST_STEPS_DONE` (default `ops/executor/host-steps.done`), and paths printed by `OGM_RETENTION_PROTECT_CMD` (one
  path per line, absolute or repo-relative, for open review cards). An unreadable judged list, a `judged` line in
  another format, a failed protect command or an unknown ticket state keeps everything it covers. Without
  `OGM_RETENTION_PROTECT_CMD`, `--apply` skips review media; set it to `true` to protect no card paths.
- **Package caches, at most monthly:** `npm cache verify`, `pnpm store prune`, and Playwright browser directories older
  than 30 days that no package's `playwright install --dry-run` lists. A failed listing keeps every browser and retries
  next run. The low-space run cleans caches every time: quarantined files free space only when the batch expires.
- Never selected: pack originals, `sets`, published builds, logs and analytics. No rule reaches them, and a selection
  that resolves outside `assets-local/review` or the Playwright cache, or into `packs` or `sets`, is refused.

Install on the NUC only. Run `ops/bin/ogm-host-setup.sh` to render the units, put any overrides in
`~/.config/ogm/env/retention.env`, review one dry run, then run `systemctl --user enable --now ogm-retention.timer
ogm-retention-low-space.timer`. The units run dry: the creator allows no deletions yet, quarantine moves included. Add
`--apply` to both `ExecStart` lines only when he says so. The nightly timer runs at 03:30 Pacific. The hourly timer runs
only when free space on the repo's filesystem is below 150 GB. Both run in `ogm-heavy.slice` at idle IO priority. Host
setup renders the units but does not enable them.

### Daily purge

`ops/bin/ogm-purge [dry|run]` (default `dry`) frees disk space every night: aiur trash older than a day, workspaces of
tickets closed 3+ days ago (`keep` label skips one), idle agent tmp, our `/tmp` scratch older than 3 days, old `~/.cache`
logs, and, on Sundays, the npm and pnpm caches. Old release copies and executor logs are archived to
`~/.local/share/ogm/archive`. Each run writes `~/.local/state/ogm/purge/<date>.<mode>.log`, last lines `TOTAL` and `DF`.

A closed workspace is deleted only after `ops/purge/cli.ts` clears it. Every file git does not vouch for (untracked,
ignored, changed, or hidden from git) must have its content in pushed git (a blob reachable from a remote-tracking ref),
in the asset library (a hard link, or the same sha256 for files of 1 MiB and up), or in a copy listed as verified in a
`manifest.tsv` under the saved-files folder that still matches when re-read. A changed tracked file is always judged. Media is judged everywhere; other files are skipped in build output, `node_modules`, agent scratch
and `logs/`. The rest is copied to `<saved>/purge-<UTC stamp>/<repo>-<ticket>/files/`, and commits that no remote ref
reaches (branches, stashes, reflog) are written as patches to `commits/`. Each copy is re-read and its sha256 checked.
The folder is kept, with the reason on a `KEEP` line, when its `logs/` cannot be archived, git cannot read it, it holds another git repository outside
agent scratch, a mount is under it, more than `OGM_PURGE_MAX_SAVE_GB` (default 5) would be saved, or any copy fails.
The log lists `SAVE <bytes> <file>`, `PATCH <workspace> <commit>`, then `OK` or `KEEP` per workspace.

Settings (in `~/.config/ogm/env/purge.env`): `OGM_PURGE_SAVED` (default `~/.local/state/ogm/cleanup-saved`),
`OGM_ASSET_LIBRARY` (default the repo's resolved `assets-local`; set it when the library moves), `OGM_PURGE_MAX_SAVE_GB`.

Before any delete or move, `ops/purge/library-guard.ts` compares where the files really lie (drive and place on it, from
the mount table) with `OGM_ASSET_LIBRARY` and `OGM_LIBRARY_FOLDERS`. A path in the library, above it, reached through a
link, or with a mount under it is refused with a `REFUSED` line.

#### Folders agents create

Step 9 (`ops/purge/folders.ts`) judges every folder named in `ops/purge/rules.ts`, which gives each an owner and an idle
limit. It deletes one only when nothing changed in it within the limit, no process, unit or script uses it, and every file
is proved: in a commit the remote has as it answers now, in pushed git, a library file read again with the same sha256
(`OGM_LIBRARY_LISTS`), or a saved copy. `node_modules` beside a `package.json` and a checkout's untracked build output need
no copy, because `pnpm install` and `pnpm build` write them again; the log says how many MB of a folder that is.

What has no second copy is saved first, up to 200 MB per folder and 5 GB per run, and read back: files, uncommitted edits
and staged changes under `<saved>/purge-folders-<UTC stamp>/<folder>/`, commits the remote lacks as `commits/*.bundle`
(restore with `git fetch <bundle> HEAD`), commits only in a reflog as patches. Above the limit, or when a file or commit
looks like it holds a key (`ops/purge/secrets.ts`), the folder stays with the reason. `--max-save-mb 0` saves nothing and
keeps all of these. A folder in `~/.cache` that no rule names is listed as `NORULE` and never deleted: give it a rule.
`--only <file>` limits a run to an approved list. Output: `<date>.folders-<mode>.log`.

It only reports until `OGM_PURGE_FOLDERS=run` is set, after the creator has approved the first week's lists. More settings:
`OGM_LIBRARY_FOLDERS`, `OGM_LIBRARY_LISTS`, `OGM_PURGE_REPOS` (checkouts whose remotes prove a file),
`OGM_PURGE_FOLDER_PATTERNS` (more folders to clean, for names that do not belong in this repository), colon separated.
Published builds are left to the API's own collection; review media is part of the library, so nothing here deletes it.
Do not enable `ogm-retention`'s `--apply`: its review rule would.

Install on the NUC only: run `ops/bin/ogm-purge dry`, read the log, then run `ops/bin/ogm-host-setup.sh` (it replaces the
hand-made `ogm-purge.service`) and `systemctl --user enable --now ogm-purge.timer`. Tests: `ops/test/purge.sh`.

### Disk watch

`ops/bin/ogm-disk-watch` runs hourly and sends one line to the coordinator's chat when a drive in `OGM_DISK_DRIVES` has less
than `OGM_DISK_FLOOR_GB` (100) free or is not mounted. Once a day it measures the home folder without `OGM_DISK_SKIP` (the
library and published games) and says which folders grew when the total rose by more than `OGM_DISK_GROWTH_GB` (20) a day.
Each cause is said at most once a day. Set `OGM_DISK_SAY` to the command that delivers the line in
`~/.config/ogm/env/disk-watch.env`, run `ops/bin/ogm-host-setup.sh`, then `systemctl --user enable --now
ogm-disk-watch.timer`. Test: `ops/test/disk-watch.sh`.

### Set creator names

`set-creators` writes the display names in `OGM_CREATOR_NAMES` to the database. Put the setting in `api.env`, never in the
repository: `OGM_CREATOR_NAMES={"accounts":{"<account id>":"<name>"},"games":{"<game id>":"<name>"}}`. A game without a name of
its own shows its owner's. Stop the API, back up the database, run
`node --env-file=$HOME/.config/ogm/env/api.env services/api/dist/operator/set-creators.js`, and start the API again. Don't
source the file in a shell, which takes the quotes out of the JSON. The command writes all names or, when an ID is unknown,
none. Without the setting it changes nothing. Names written before stay as they are.

### Coordinate web and API releases

The API must remain compatible with the deployed web bundle during the web deployment interval. Keep existing
routes and response fields through at least the next web deployment. For a new authentication restriction, ship its
web handler and dormant server logic first, then activate only that restriction once trusted deployment state confirms
the handler is live. Other API releases keep moving. Prefer a new versioned route for a stricter operation and retain
the old route's security baseline through the compatibility window. Once active, do not bypass a restriction for
older or missing client versions: `x-ogm-web-build` is a caller-supplied compatibility hint, never proof of identity or
permission. Older bundles and event streams may omit it; a cached older client may still need to sign in after activation.
Remove the legacy media URL fields added for web SHA `719be06d6` only after the public `ogm-build.json` marker reports a
web SHA beyond that build. This applies to chat `url`/`poster`, catalog `thumbnailUrl`, narration `audio_url`/
`alignment_url`, review-round `url`, and worker detail/sent-message `url` fields.
Use the [nightly public app runbook](web-deploy.md) for the app timer and its separate deploy gate.
Keep `ops/patches/ogm-auto-update-web-gate.patch` off the updater so the app cap and quiet hours leave API releases moving.
The non-blocking `ops/patches/ogm-auto-update-web-lag.patch` reports the services and deployed web SHAs and the
elapsed time since lag was first observed. It reads the public build marker and never holds service updates. A marker
or ancestry error is logged separately; it does not establish that the builds are compatible. Install the patch on the
Executor's updater only after checking it applies to the current host script. Stage the update so a patch mismatch never
partially edits the live updater: save a mode-preserving backup and copy it to a staging directory, then perform all
patch operations there. For example: `cp -p "$E/auto-update.sh" "$E/auto-update.sh.1909-backup"`,
`mkdir -p "$E/web-patch-staging"`, and
`cp -p "$E/auto-update.sh" "$E/web-patch-staging/auto-update.sh"`. If the earlier blocking patch was installed, reverse
its hunks on the staged copy with
`git -C "$STACK" show 4367cd704:ops/patches/ogm-auto-update-web-gate.patch > "$E/web-gate-reversal.patch"` and
`patch --reverse --batch --fuzz=0 -d "$E/web-patch-staging" -p0 < "$E/web-gate-reversal.patch"`. Confirm the old gate
markers are absent, then dry-run and apply the observer patch with
`patch --dry-run --batch --fuzz=0 -d "$E/web-patch-staging" -p0 < "$STACK/ops/patches/ogm-auto-update-web-lag.patch"` and
`patch --batch --fuzz=0 -d "$E/web-patch-staging" -p0 < "$STACK/ops/patches/ogm-auto-update-web-lag.patch"`. Run
`bash -n "$E/web-patch-staging/auto-update.sh"` and replace the live updater with
`mv "$E/web-patch-staging/auto-update.sh" "$E/auto-update.sh"` only after every step succeeds. Retain the backup until
a normal update completes.

After a web or API deployment, an operator with a signed-in admin account opens `/settings/people` and confirms the user list loads.
If the session predates agent proof, sign in again and confirm the browser returns to Users. Do not invite users or
change roles during the check.

#### Short links (rooms, builds, sharing)

1. The API (`ogm-railway-deploy`). It hands out `/<game>/join/<code>` only to an app that asks for it, so the live app
   goes on with `/join/<token>` links. A six-character code can be typed only in the new app: do step 2 soon.
2. The edge worker and the web app, which `ogm-app-deploy` ships together.
3. The games that show the code, Blobs first.

To go back, go in the opposite order. While the app or the API is from before the short links, codes and short links that
somebody already sent do not work; `/join/<token>` and `?build=` links go on.

### Published screenshot evidence

See [Published screenshot evidence](published-screenshots.md) for the release QA timer, site inventory and capture commands.

## Invite requests on the marketing site

"Request an Invite" at the end of the home page (`apps/site/factory/index.html`, `src/page/invite.ts`) sends an email
address to Netlify Forms, the form `invite-request` of the marketing project. There is no key and no endpoint of ours.
Submissions are free on Netlify's credit plans; only the web request counts, as for any page. Nobody gets a mail or an
invitation from it: the instance's allow list ([Sign-in and users](#sign-in-and-users)) stays a step by hand.

Read the list: Netlify > the marketing project > **Forms** > `invite-request`, with **Download as CSV**. Akismet sorts
spam out, so look at **Spam submissions** too before saying that a request is missing. From a shell, signed in with
`netlify login`:

```sh
site=$(<apps/site/.netlify-site-id)
form=$(netlify api listSiteForms --data "{\"site_id\":\"$site\"}" | jq -r '.[] | select(.name == "invite-request") | .id')
netlify api listFormSubmissions --data "{\"form_id\":\"$form\",\"per_page\":100}" | jq -r '.[] | [.created_at, .data.email] | @tsv'
```

That lists the verified requests, at most 100 a page; add `"page":2` for the next ones. An address can be there more than
once. Spam is listed only on the page above.

Switch it on, once: Netlify > the marketing project > **Forms** > **Enable form detection**. Netlify looks for forms
while it deploys, so a deploy must follow, and `apps/site/tools/deploy.sh` refuses to ship the form while detection is
off. A deploy with `--draft` proves a changed form first: send one request from the page and find it in the list.

Turn it off: remove the section `#invite` from `apps/site/factory/index.html` and deploy. To stop requests at once,
delete the form in Netlify after downloading the CSV, because its submissions go with it; the page then answers "Not
sent. Try again."
