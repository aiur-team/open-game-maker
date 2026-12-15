# Core batch pilot on the NUC

**Activation is on hold.** Discovery passed on core main `1c608ab7062f16d813b62f551fe89071a6b9325e`. Activation needs an enforced cap and a protected PR merge with server-enforced base freshness. The current revision has neither. The commands below are for the Executor after that code is on core main. Keep the hosted `required` check and the empty bypass list. The pilot targets 3–4 reviewed PRs, with a hard maximum of 4 and the existing review, conflict and hold filters.

## Preparation findings

| Prerequisite | Result | Read-only evidence |
| --- | --- | --- |
| Node 24 | PASS | `node --version` returned `v24.14.0`. The installed ship service PATH includes this installation. |
| Pinned pnpm | PASS | `pnpm --version` returned `10.33.0`, matching core main's `packageManager`. |
| Bubblewrap and unprivileged user namespaces | PASS | `/usr/bin/bwrap` 0.12.0 completed a namespace probe as the host user with the runner's `--unshare-all --unshare-user --disable-userns --cap-drop ALL` flags. |
| GitHub CLI auth and repository access | PASS | `gh auth status --hostname github.com` reported active `its-everdred`. The repository API reported `permissions.push=true` for that credential. The trusted origin is HTTPS and the host has a GitHub credential helper configured. |
| Core Aiur queue | PASS | From `~/games/open-game-maker-2000`, `aiur-main queue show --json` returned schema 1, `writes_paused` and ranked queue items. Core batch accepts that status. The same call in `~/ogm-stack` could not find the instance, which is why the env sets `CORE_BATCH_AIUR_ROOT`. |
| pnpm store | PASS | `/home/orangekid/.local/share/pnpm/store/v10` has readable, populated `files` and `index` directories. The deployed SHA has a successful pnpm 10.33.0 install log. An isolated candidate install remains a first-batch check. |

`/home/orangekid/ogm-stack` qualifies as the trusted checkout. Its tracked tree was clean and detached `HEAD` matched fetched core main. The installed updater at `~/.aiur/repo/its-everdred/open-game-maker-2000/executor/auto-update.sh:132–146` fetches core `main` and checks out `FETCH_HEAD` there. It can restore a prior deploy, so compare `HEAD` with remote main immediately before activation. Git 2.47.3 and `flock` 2.41.5 are present, and the default NUC gate at `~/.local/state/ogm/scratch/heavy-run.sh` is executable. The staged env selects the NUC and uses the existing service PATH.

At `2026-12-15T07:09:22Z`, `executor/core-batch.sh --dry-run` from `~/ogm-stack` exited `0` and returned **#3004 → #3056**. The command exported the staged env and used temporary state for the lock and `logs/` directory created even in dry-run mode. Production state was absent. Discovery used 15 `gh` invocations. The budget precheck, auth check and repository-permissions read brought the total to 18 GitHub-facing CLI invocations. The dry-run output precedes the actual review and ancestry checks. Two candidates are below the target for a representative first batch.

### Protected landing

`ops/executor/core-batch.ts:228–236` opens the synthetic PR. `:238–253` gates on hosted `required`, and `ops/executor/core-batch-github.ts:203–227` requires a successful GitHub Actions `required` check for its exact head. `core-batch.ts:254–269` verifies ancestry and refs, then attempts a direct fast-forward to `main` with a lease. Expect GitHub to refuse that direct update under the active PR requirement. The lease guards the old base SHA. The Git error propagates through `:45–50` to `exit=2` at `:548–555`. No normal PR merge fallback is implemented. `:181–198` only observes a merge or a change that already happened. This conclusion is from the read-only ruleset and source inspection. [Ruleset 26376924](https://github.com/its-everdred/open-game-maker/rules/26376924) · [GitHub ruleset documentation](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#require-a-pull-request-before-merging)

The repo allows merge commits and has GitHub auto-merge disabled. The verified ruleset has `strict_required_status_checks_policy=false`. For a normal merge of the synthetic PR, use a merge commit and pin the tested head SHA. With the normal endpoint, turn on strict freshness or ship an equivalent server-enforced guarantee with the landing implementation. This preserves member ancestry and lets the server refuse a change in base. Rebuild if the base or any member head moves. Test landed tree and parent identity after the merge. [GitHub merge API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request) · [GitHub indirect merges](https://docs.github.com/en/pull-requests/reference/pull-request-merges#indirect-merges)

There is **no cap variable in this revision**. `core-batch.ts:298–311` ranks every discovery candidate and `:505` sends all approved candidates to bisection. The staged `core-batch-cap.patch` proposes `CORE_BATCH_MAX_SIZE`, caps the ranked reviewed list before bisection, and blocks an existing oversized receipt. `CORE_BATCH_MAX_SIZE=4` in the env takes effect after that patch or equivalent code ships. The upstream `core-batch-gm-skill.patch` still describes a direct fast-forward. Keep it out of this install until its landing description matches the reviewed implementation.

## Cutover commands

Run as `orangekid` in an Executor Bash shell with access to the user systemd manager. The prep sandbox could read the unit files and enabled links, and could not reach the user manager. The commands record the live states before touching them. Confirm that no PC emergency train, standalone core lander, or manual core merge is active for the pilot window. The timed batch service should be the sole core writer during the pilot.

For a pre-activation discovery rerun, use the configured state directory so any same-base red receipts are respected. Avoid running discovery or other API reads in a polling loop.

```bash
(
  set -euo pipefail
  set -a
  source "$HOME/games/open-game-maker-2000/.codex-staging/core-batch.env"
  set +a
  cd "$CORE_BATCH_CHECKOUT"
  ./executor/core-batch.sh --dry-run
)
```

Run this block after the reviewed protected merge implementation and cap are on core main. The ruleset check below is for the normal PR merge endpoint with strict freshness. If the reviewed implementation uses another server-side base guard, substitute its verified readiness check before proceeding. Rerun discovery and wait for at least three suitable candidates before using the block for the first measured batch.

```bash
set -euo pipefail
stage="$HOME/games/open-game-maker-2000/.codex-staging"
unitdir="$HOME/.config/systemd/user"
dropin="$unitdir/ogm-ship-on-green.service.d/core-batch.conf"
envfile="$HOME/.config/ogm/env/core-batch.env"
pilot="$HOME/.local/state/ogm/core-batch-pilot-cutover"
repo=its-everdred/open-game-maker
timer=ogm-ship-on-green.timer
ship=ogm-ship-on-green.service
sweep=ogm-automerge.service
set -a
source "$stage/core-batch.env"
set +a

read -r -p 'Reviewed core main SHA with protected landing and cap: ' reviewed_sha
[[ $reviewed_sha =~ ^[0-9a-f]{40}$ ]]
test "$reviewed_sha" = "$(git -C "$CORE_BATCH_CHECKOUT" rev-parse HEAD)"
test "$reviewed_sha" = "$(git -C "$CORE_BATCH_CHECKOUT" ls-remote --refs origin refs/heads/main | cut -f1)"
git -C "$CORE_BATCH_CHECKOUT" grep -q CORE_BATCH_MAX_SIZE "$reviewed_sha" -- ops/executor/core-batch.ts
test "$CORE_BATCH_MAX_SIZE" -eq 4
test -x "$HOME/.local/state/ogm/scratch/heavy-run.sh"
test ! -e "$CORE_BATCH_STATE_DIR/pending.json"
gh api "repos/$repo/rulesets/26376924" | jq -e '
  .enforcement == "active" and (.bypass_actors == []) and
  any(.rules[]; .type == "pull_request" and (.parameters.allowed_merge_methods | index("merge") != null)) and
  any(.rules[]; .type == "required_status_checks" and .parameters.strict_required_status_checks_policy and
      any(.parameters.required_status_checks[]; .context == "required"))
' >/dev/null

systemctl --user cat "$ship" "$timer" "$sweep" ogm-startup.target
test "$(systemctl --user show -p FragmentPath --value "$sweep")" = "$unitdir/$sweep"
[[ ! -e $dropin && ! -L $dropin ]]
[[ ! -e $envfile && ! -L $envfile ]]
manager_keys=$(systemctl --user show-environment | cut -d= -f1)
if [[ $manager_keys =~ (^|[[:space:]])CORE_BATCH_PC_(HOST|RUNNER)($|[[:space:]]) ]]; then
  printf '%s\n' 'Clear the PC runner setting from the user manager before this NUC pilot.' >&2
  exit 1
fi
mkdir -m 0700 "$pilot"
cp -p -- "$unitdir/ogm-startup.target" "$pilot/ogm-startup.target"
sed -E '/^Wants=/ s/(=|[[:space:]])ogm-automerge\.service([[:space:]]|$)/\1/' \
  "$pilot/ogm-startup.target" > "$pilot/ogm-startup.target.during-pilot"
for unit in "$timer" "$sweep"; do
  enabled=$(systemctl --user show -p UnitFileState --value "$unit")
  active=$(systemctl --user show -p ActiveState --value "$unit")
  [[ $enabled == enabled || $enabled == disabled ]]
  [[ $active == active || $active == inactive || $active == failed ]]
  printf '%s\n' "$enabled" > "$pilot/$unit.enabled"
  printf '%s\n' "$active" > "$pilot/$unit.active"
done

systemctl --user stop "$timer"
while :; do
  ship_state=$(systemctl --user show -p ActiveState --value "$ship")
  case "$ship_state" in
    inactive|failed) break ;;
    activating|active|deactivating|reloading) sleep 2 ;;
    *) printf 'Unexpected ship service state %s\n' "$ship_state" >&2; exit 1 ;;
  esac
done
systemctl --user stop "$ship"

# KillMode=process is configured for the sweep. Let its GitHub work drain first.
while :; do
  sweep_pid=$(systemctl --user show -p MainPID --value "$sweep")
  if [[ $sweep_pid == 0 ]]; then break; fi
  child=$(ps --ppid "$sweep_pid" -o args= || true)
  age=$(ps --ppid "$sweep_pid" -o etimes= || true)
  if [[ $child =~ ^[[:space:]]*sleep[[:space:]]180[[:space:]]*$ && $age =~ ^[[:space:]]*[0-9]+[[:space:]]*$ ]] && (( age < 150 )); then break; fi
  sleep 2
done
systemctl --user disable --now "$sweep"
test "$(systemctl --user show -p MainPID --value "$sweep")" = 0
mv -- "$unitdir/$sweep" "$pilot/$sweep"
systemctl --user mask "$sweep"
cp -- "$pilot/ogm-startup.target.during-pilot" "$unitdir/ogm-startup.target"

install -D -m 0644 "$CORE_BATCH_CHECKOUT/ops/patches/ogm-ship-on-green.service.d/core-batch.conf" "$dropin"
install -D -m 0600 "$stage/core-batch.env" "$envfile"
systemctl --user daemon-reload
test "$(systemctl --user show -p UnitFileState --value "$sweep")" = masked
sweep_state=$(systemctl --user show -p ActiveState --value "$sweep")
[[ $sweep_state == inactive || $sweep_state == failed ]]
systemctl --user cat "$ship"
date -u +%FT%TZ > "$pilot/started-at"
systemctl --user enable --now "$timer"
systemctl --user list-timers "$timer" --all --no-pager
```

## First-batch evidence

Capture the first batch's receipt while its synthetic PR is open. The service removes `pending.json` when it retires the batch. Take a journal snapshot after landing and read the GitHub results once the runs have completed.

```bash
receipt="$pilot/first-batch.json"
install -m 0600 "$CORE_BATCH_STATE_DIR/pending.json" "$receipt"
jq -e '{pr, branch, base, head, members: [.members[] | {number, sha, owningTicket}], localLog}' "$receipt"
journalctl --user -u "$ship" --since "$(cat "$pilot/started-at")" -o short-iso --no-pager

batch_pr=$(jq -er '.pr' "$receipt")
checked_head=$(jq -er '.head' "$receipt")
checked_base=$(jq -er '.base' "$receipt")
gh pr checks "$batch_pr" -R "$repo" --required
pr_json=$(gh pr view "$batch_pr" -R "$repo" --json number,state,headRefOid,mergeCommit,createdAt,mergedAt,body,url)
jq -e --arg head "$checked_head" '.state == "MERGED" and .headRefOid == $head' <<< "$pr_json"
jq . <<< "$pr_json"
landed=$(jq -er '.mergeCommit.oid' <<< "$pr_json")
checked_git=$(gh api "repos/$repo/git/commits/$checked_head")
landed_git=$(gh api "repos/$repo/git/commits/$landed")
test "$(jq -er '.tree.sha' <<< "$checked_git")" = "$(jq -er '.tree.sha' <<< "$landed_git")"
jq -e --arg base "$checked_base" --arg head "$checked_head" '[.parents[].sha] == [$base, $head]' <<< "$landed_git"

members=$(jq -r '.members[] | "p\(.number):pullRequest(number:\(.number)){number state mergedAt headRefOid}"' "$receipt")
gh api graphql -f query="{repository(owner:\"its-everdred\",name:\"open-game-maker\"){$members}}" |
  jq -e --slurpfile receipt "$receipt" '
    [.data.repository[]] as $actual | $receipt[0].members as $expected |
    if all($expected[]; . as $member | any($actual[]; .number == $member.number and .state == "MERGED" and .headRefOid == $member.sha))
    then $actual else error("missing or mismatched member merge receipt") end
  '
gh run list -R "$repo" --workflow ci.yml --event pull_request --commit "$checked_head" --limit 5 \
  --json databaseId,status,conclusion,createdAt,startedAt,updatedAt,url
gh run list -R "$repo" --workflow ci.yml --event push --commit "$landed" --limit 5 \
  --json databaseId,status,conclusion,createdAt,startedAt,updatedAt,url
```

With the run ID for the synthetic PR and the run ID for its landed main commit, read each run's job timings once. Add `?per_page=100` to get the full job list in one call per run.

```bash
read -r -p 'Synthetic PR CI run ID: ' batch_run
read -r -p 'Landed main CI run ID: ' main_run
gh api "repos/$repo/actions/runs/$batch_run/jobs?per_page=100" --jq '.jobs[] | [.name,.conclusion,.created_at,.started_at,.completed_at] | @tsv'
gh api "repos/$repo/actions/runs/$main_run/jobs?per_page=100" --jq '.jobs[] | [.name,.conclusion,.created_at,.started_at,.completed_at] | @tsv'
```

- Record discovered, attempted and landed counts and the ordered heads. Compare the synthetic PR body with the receipt and verify linked Aiur tickets closed or woke as expected.
- Record selection-to-merge time, NUC CI duration from the journal and `logs/`, hosted queue and execution time, and hosted completion-to-merge time. Count bisections, stale-base or head retirements, offline misses and `exit=2` deferrals. For a failing member, check the isolated CI evidence on its ticket.
- Sum runner job durations and divide by landed members. Report synthetic CI alone and synthetic CI plus main confirmation. Track any member CI already spent so the comparison includes redundant runs. Count jobs without execution separately.
- Record the hosted `required` result, the next `main` CI verdict and red/green time with the same method as the research report. Compare against the study baselines of 54.5% red time, 63.9 landed PRs/day and the sampled 126 runner-minutes per successful PR.

## Rollback commands

Use an Executor Bash shell. Stop both timer and service before restoring either legacy writer. The rollback restores the recorded enablement and active states. The synthetic PR is closed only when the saved branch and head match. Its branch and hosted run are retained for evidence. If the GitHub lookup or close fails, finish that cleanup before restarting the old timer. The old `ship-on-green.sh` can select a green synthetic PR. If the startup target was edited independently during the pilot, reconcile that edit with the saved original while the writers are stopped, then continue at the unmask step.

```bash
set -euo pipefail
unitdir="$HOME/.config/systemd/user"
dropin="$unitdir/ogm-ship-on-green.service.d/core-batch.conf"
envfile="$HOME/.config/ogm/env/core-batch.env"
pilot="$HOME/.local/state/ogm/core-batch-pilot-cutover"
state="$HOME/.local/state/ogm/core-batch"
repo=its-everdred/open-game-maker
timer=ogm-ship-on-green.timer
ship=ogm-ship-on-green.service
sweep=ogm-automerge.service
test -d "$pilot"
systemctl --user stop "$timer" "$ship"

if [[ -f $state/pending.json ]]; then
  branch=$(jq -er '.branch | select(startswith("executor/core-batch/"))' "$state/pending.json")
  head=$(jq -er '.head | select(test("^[0-9a-f]{40}$"))' "$state/pending.json")
  open=$(gh pr list -R "$repo" --state open --base main --head "$branch" --limit 2 --json number,headRefName,headRefOid,isCrossRepository)
  if [[ $(jq 'length' <<< "$open") != 0 ]]; then
    number=$(jq -er --arg branch "$branch" --arg head "$head" '
      select(length == 1) | .[0] | select(.headRefName == $branch and .headRefOid == $head and (.isCrossRepository | not)) | .number
    ' <<< "$open")
    gh pr close "$number" -R "$repo"
  fi
  mv -- "$state/pending.json" "$pilot/pending.at-rollback.json"
fi

if ! cmp -s -- "$unitdir/ogm-startup.target" "$pilot/ogm-startup.target"; then
  cmp -- "$unitdir/ogm-startup.target" "$pilot/ogm-startup.target.during-pilot"
  cp -p -- "$pilot/ogm-startup.target" "$unitdir/ogm-startup.target"
fi
if [[ -f $pilot/$sweep ]]; then
  systemctl --user unmask "$sweep"
  cp -p -- "$pilot/$sweep" "$unitdir/$sweep"
fi
if [[ -f $dropin ]]; then mv -- "$dropin" "$pilot/core-batch.conf.removed"; fi
if [[ -f $envfile ]]; then mv -- "$envfile" "$pilot/core-batch.env.removed"; fi
systemctl --user daemon-reload
for unit in "$timer" "$sweep"; do
  case "$(cat "$pilot/$unit.enabled")" in
    enabled) systemctl --user enable "$unit" ;;
    disabled) systemctl --user disable "$unit" ;;
  esac
  if [[ $(cat "$pilot/$unit.active") == active ]]; then systemctl --user start "$unit"; fi
done
systemctl --user show -p ActiveState -p UnitFileState "$timer" "$sweep"
systemctl --user cat "$ship"
```
