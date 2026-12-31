#!/usr/bin/env bash
# ogm-railway-deploy against a fake railway binary and a fake prod (#3323): the staging gate, the deploy sequence,
# the migration snapshot, the check up to playing one real game (#3308), and the rollback. Also `check`, `usage` and the
# auto-update hook patch.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
root=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
deploy=$root/ops/bin/ogm-railway-deploy
export HOME=$scratch/home OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/qa OGM_RAILWAY_STATE=$scratch/state
export OGM_RAILWAY_TOKEN_FILE=$scratch/railway.token OGM_RAILWAY_BIN=$scratch/bin/railway OGM_REPO=$scratch/stack
export OGM_RAILWAY_SMOKE_WAIT_SEC=2 OGM_RAILWAY_SMOKE_POLL_SEC=0 TMPDIR=$scratch/tmp
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
mkdir -p "$HOME" "$OGM_ENV_DIR" "$scratch/bin" "$TMPDIR"
calls=$scratch/calls

# A stack checkout whose origin/main has three commits; the second adds a migration.
git init --quiet --bare -b main "$scratch/origin.git"
git init --quiet -b main "$scratch/seed"
commit() {
  mkdir -p "$scratch/seed/$(dirname -- "$1")"
  printf '%s\n' "$1" > "$scratch/seed/$1"
  git -C "$scratch/seed" add -A
  git -C "$scratch/seed" commit --quiet -m "$1"
  git -C "$scratch/seed" rev-parse HEAD
}
sha1=$(commit services/api/a.txt)
sha2=$(commit packages/db/migrations/20261221000000_x.sql)
sha3=$(commit services/rooms/b.txt)
git -C "$scratch/seed" push --quiet "$scratch/origin.git" main
git clone --quiet "$scratch/origin.git" "$OGM_REPO"
git -C "$scratch/seed" checkout --quiet -b side
side=$(commit side.txt)

cat > "$OGM_ENV_DIR/railway.env" << 'ENV'
OGM_RAILWAY_API_ORIGIN=https://api.prod.example
OGM_RAILWAY_ROOMS_ORIGIN=https://rooms.prod.example
OGM_RAILWAY_APP_ORIGIN=https://app.prod.example
OGM_RAILWAY_CHECK_GAME=blobs
OGM_RAILWAY_CHECK_TAPS=Solo > Easy
ENV
printf 'project-token-abc\n' > "$OGM_RAILWAY_TOKEN_FILE"

# The fake CLI records argv (the up's working directory too) and answers each command the deploy uses.
cat > "$OGM_RAILWAY_BIN" << FAKE
#!/usr/bin/env bash
[[ \$RAILWAY_TOKEN == project-token-abc ]] || exit 9
case "\$1 \$2" in
  'deployment list') printf '%s\n' "\$*" >> '$calls'
    [[ ! -e '$scratch/nothing-deployed' ]] || { echo '[]'; exit 0; }
    printf '[{"id":"dep-%s-new","status":"BUILDING"},{"id":"dep-%s-old","status":"SUCCESS"}]\n' "\$4" "\$4" ;;
  'up --service') printf 'up %s in %s\n' "\$3" "\$(git rev-parse HEAD)" >> '$calls'
    [[ ! -e '$scratch/up-fails' ]] ;;
  'api mutation'*) printf 'api %s\n' "\${@: -1}" >> '$calls' ;;
  'usage --json') echo '{"currentUsage":{"totalCost":3.456}}' ;;
  *) printf 'unexpected %s\n' "\$*" >> '$calls'; exit 1 ;;
esac
FAKE
# The api container: the relay runs a node module it gets on stdin, which is either the snapshot or the QA session.
cat > "$scratch/bin/ssh" << FAKE
#!/usr/bin/env bash
module=\$(cat)
if [[ \$module == *mintQaSession* ]]; then
  [[ ! -e '$scratch/no-session' ]] || { echo 'Permission denied (publickey).' >&2; exit 255; }
  echo '{"cookie":"ogm.session=cookie-value-xyz","gameId":"g_qa"}'
else
  printf 'snapshot over %s\n' "\${*: -2:1}" >> '$calls'
  [[ -e '$scratch/ssh-silent' ]] || grep -o 'pre-deploy-[0-9a-f]*.sqlite3' <<< "\$module" | sed 's#^#/data/snapshots/#'
fi
FAKE
# The room and the game are checked by scripts with tests of their own; here only what they get and what they answer.
cat > "$scratch/bin/node" << FAKE
#!/usr/bin/env bash
case \$1 in
  */railway/smoke-client.mjs) printf 'room %s %s\n' "\$2" "\$3" >> '$scratch/checks'
    [[ ! -e '$scratch/down-room' ]] || { echo 'Error: no welcome within 10 s'; exit 1; } ;;
  */apps/web/tools/check-game.mjs) printf 'game %s as %s\n' "\${*:2}" "\$OGM_QA_SESSION_COOKIE_NAME" >> '$scratch/checks'
    [[ ! -e '$scratch/down-game' ]] || { echo 'check: FAIL the game does not open: the app says "Try again"'; exit 1; } ;;
  *) exec '$(command -v node)' "\$@" ;;
esac
FAKE
# The fake prod: /healthz and the API answer 200 unless a marker file names the endpoint as down.
cat > "$scratch/bin/curl" << FAKE
#!/usr/bin/env bash
printf '%s\n' "\$*" >> '$scratch/curl-argv'
out= cookie= url=
while ((\$#)); do
  case \$1 in --output) out=\$2; shift 2 ;; --header) cookie=\$(cat "\${2#@}"); shift 2 ;; --max-time | --write-out) shift 2 ;; -*) shift ;; *) url=\$1; shift ;; esac
done
name=\${url##*/}
[[ -e '$scratch/down-'\$name ]] && { echo '{}' > "\$out"; printf 500; exit 0; }
case \$url in
  */auth/get-session) [[ \$cookie == 'cookie: ogm.session=cookie-value-xyz' ]] && echo '{"user":{"id":"qa"}}' > "\$out" ;;
  */healthz) printf '{"ok":true,"uptimeSec":%s}\n' "\$(cat '$scratch/uptime' 2> /dev/null || echo 0)" > "\$out" ;;
  *) echo '{"ok":true}' > "\$out" ;;
esac
printf 200
FAKE
chmod +x "$scratch"/bin/*
export PATH=$scratch/bin:$PATH

run() {
  set +e
  "$deploy" "$@" > "$scratch/out" 2>&1
  code=$?
  set -e
  tail -n 1 "$scratch/out" > "$scratch/last"
}
report() {
  mkdir -p "$OGM_QA_ROOT/mvp/${1:0:12}"
  touch "$OGM_QA_ROOT/mvp/.lock"
  { printf '# MVP preview check\n\nPreview `%s`, checks from `x`.\n\n' "$1"; cat; } > "$OGM_QA_ROOT/mvp/${1:0:12}/report.md"
}

# Not on main, then no MVP report, then a failed item, then an unchecked item that has a check: refused, no CLI call.
run "$side"
assert_eq 3 "$code" 'a SHA off main is refused'
assert_grep 'is not on origin/main' "$scratch/out"
run "$sha2"
assert_eq 3 "$code" 'no MVP report is refused'
assert_eq "exit=3 railway-deploy" "$(cat "$scratch/last")" 'the last line names the exit'
printf -- '- pass qa-session: -\n- fail catalogue: broken\n' | report "$sha2"
run "$sha2"
assert_eq 3 "$code" 'a failed MVP item is refused'
assert_grep 'MVP item catalogue: fail' "$scratch/out"
printf -- '- pass qa-session: -\n- unchecked chat-delayed-reply: host busy\n' | report "$sha2"
run "$sha2"
assert_eq 3 "$code" 'an unchecked automated item is refused'
[[ ! -e $calls ]] || fail 'a refused deploy called the CLI'

# Staging passed (manual-only items may stay unchecked), but an MVP run holds its lock: wait for it.
printf -- '- pass qa-session: -\n- pass blobs-play: -\n- unchecked create-edit-play: no automated check\n- unchecked chat-open-task: by hand\n' |
  report "$sha2"
flock "$OGM_QA_ROOT/mvp/.lock" "$deploy" "$sha2" > "$scratch/out" 2>&1 && fail 'read a report under a running MVP check'
assert_grep 'an MVP check is running' "$scratch/out"
# Dry run: the plan, no CLI call.
run "$sha2" --dry-run
assert_eq 0 "$code" 'the dry run passes'
assert_grep 'staging passed' "$scratch/out"
assert_grep '[dry-run] would snapshot the api database' "$scratch/out"
assert_grep '[dry-run] would note the current rooms deployment, then: railway up --service rooms --ci' "$scratch/out"
assert_grep '[dry-run] would check prod, up to playing one real game' "$scratch/out"
[[ ! -e $calls ]] || fail 'the dry run called the CLI'

# An admin paused Railway, or the file of the stops cannot be read: no CLI call. The dry run still plans.
stops=$HOME/.local/share/ogm/cost-stops.json
mkdir -p "$(dirname "$stops")"
for written in '{"stopped":["railway"]}' 'half a fi'; do
  printf '%s\n' "$written" > "$stops"
  run "$sha2"
  assert_eq 3 "$code" 'a paused Railway is refused'
  assert_grep 'paused by an admin' "$scratch/out"
  [[ ! -e $calls ]] || fail 'a paused deploy called the CLI'
done
run "$sha2" --dry-run
assert_eq 0 "$code" 'the dry run passes while Railway is paused'
printf '{"stopped":["netlify"]}\n' > "$stops"

# The very first deploy: there is no container to take a snapshot in and nothing to go back to.
touch "$scratch/nothing-deployed" "$scratch/down-game"
run "$sha2"
assert_eq 2 "$code" 'a red first deploy has no way back'
assert_not_grep 'snapshot' "$calls"
assert_grep 'api has no earlier deployment to go back to' "$scratch/out"
rm "$scratch/nothing-deployed" "$scratch/down-game" "$calls" "$scratch/checks" "$OGM_RAILWAY_STATE/failed"

# A snapshot that does not report its file stops the deploy before any up.
touch "$scratch/ssh-silent"
run "$sha2"
assert_eq 1 "$code" 'a silent snapshot stops the deploy'
assert_not_grep 'up ' "$calls"
rm "$scratch/ssh-silent" "$calls"

# After a deploy by hand: the rollback targets noted, a snapshot (no earlier prod SHA), api then rooms from a clean
# checkout of the SHA, a green check that ends with a real game.
run "$sha2"
assert_eq 0 "$code" "a green deploy exits 0: $(cat "$scratch/out")"
assert_eq "deployment list --service api --json --limit 20
deployment list --service rooms --json --limit 20
snapshot over api.prod.example@ssh.railway.com
up api in $sha2
up rooms in $sha2" "$(cat "$calls")" 'notes deployments and takes a snapshot, then api before rooms, from the SHA'
assert_grep "/data/snapshots/pre-deploy-${sha2:0:12}.sqlite3" "$scratch/out"
assert_eq "room https://api.prod.example https://rooms.prod.example
game https://app.prod.example blobs --tap Solo > Easy --delivery --picture $OGM_RAILWAY_STATE/failed-check.png as ogm.session" "$(cat "$scratch/checks")"
assert_grep 'smoke: PASS a room, created and joined over the public addresses' "$scratch/out"
assert_grep 'smoke: PASS a real game' "$scratch/out"
assert_eq "$sha2" "$(cat "$OGM_RAILWAY_STATE/deployed")" 'records the prod SHA'
assert_not_grep 'cookie-value-xyz' "$scratch/out"
assert_not_grep 'cookie-value-xyz' "$scratch/curl-argv"
assert_eq '' "$(git -C "$OGM_REPO" worktree list | sed 1d)" 'the clean checkout is removed'

# `check` alone: the same steps on what runs now, however long it has run, and no CLI call.
rm "$calls"
echo 99999 > "$scratch/uptime"
run check
assert_eq 0 "$code" "a green check exits 0: $(cat "$scratch/out")"
assert_grep 'smoke: PASS a real game' "$scratch/out"
touch "$scratch/no-session"
run check
assert_eq 1 "$code" 'a check without a QA session fails'
assert_grep 'smoke: FAIL QA session: Permission denied (publickey).' "$scratch/out"
rm "$scratch/no-session" "$scratch/uptime"
[[ ! -e $calls ]] || fail 'the check called the CLI'

# An older SHA than the live one is refused.
run "$sha1"
assert_eq 3 "$code" 'an older SHA is refused'
assert_grep 'is older than the live' "$scratch/out"

# The same SHA again: nothing to do.
run "$sha2"
assert_eq 0 "$code" 'a live SHA exits 0'
assert_grep 'already live' "$scratch/out"
[[ ! -e $calls ]] || fail 'a live SHA called the CLI'

# Next SHA: no migration in the diff, so no snapshot. No game opens (#3723), so both services go back to the noted
# deployments, although everything else answers.
printf -- '- pass qa-session: -\n' | report "$sha3"
touch "$scratch/down-game"
run "$sha3"
assert_eq 1 "$code" 'a game that does not open exits 1 after the rollback'
assert_grep 'smoke: PASS games list' "$scratch/out"
assert_grep 'the game does not open: the app says "Try again"' "$scratch/out"
assert_grep 'smoke: FAIL a real game' "$scratch/out"
assert_not_grep 'snapshot' "$calls"
assert_eq 'api id=dep-api-old
api id=dep-rooms-old' "$(grep '^api' "$calls")" 'rolls api and rooms back to their previous deployments'
assert_grep 'rollback: api answers from deployment dep-api-old again after' "$scratch/out"
assert_eq "$sha2" "$(cat "$OGM_RAILWAY_STATE/deployed")" 'the prod SHA stays on the last good one'
assert_eq "exit=1 railway-deploy" "$(cat "$scratch/last")"
run "$sha3"
assert_eq 3 "$code" 'a SHA that failed is not retried on its own'
rm "$scratch/down-game"

# The old instance still answering /healthz is not the new deployment: the smoke check fails and rolls back.
rm -f "$calls"
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"
echo 99999 > "$scratch/uptime"
run "$sha3"
assert_eq 2 "$code" 'an old instance fails the check, and a rollback that brings up no new instance is not done'
assert_grep 'rollback: api went back to deployment dep-api-old but does not answer' "$scratch/out"
assert_grep 'smoke: FAIL healthz https://api.prod.example' "$scratch/out"
rm "$scratch/uptime"
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"

# Each other red step rolls back too.
for step in games room; do
  rm -f "$calls"
  touch "$scratch/down-$step"
  run "$sha3"
  assert_eq 1 "$code" "a red $step step exits 1 after the rollback"
  assert_grep "smoke: FAIL $step" "$scratch/out"
  assert_eq 2 "$(grep -c '^api' "$calls")" "a red $step step rolls both back"
  rm "$scratch/down-$step"
  sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"
done

# No earlier deployment to roll back to (after a first deploy): refuse before any up.
rm -f "$calls"
sed -i 's/"status":"SUCCESS"/"status":"FAILED"/' "$OGM_RAILWAY_BIN"
run "$sha3"
assert_eq 2 "$code" 'no rollback target refuses'
assert_not_grep 'up ' "$calls"
sed -i 's/"status":"FAILED"/"status":"SUCCESS"/' "$OGM_RAILWAY_BIN"

# A failed `railway up` rolls back what it started; a failed rollback exits 2.
rm -f "$calls"
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"
touch "$scratch/up-fails"
run "$sha3"
assert_eq 1 "$code" 'a failed up exits 1 after the rollback'
assert_eq 'api id=dep-api-old' "$(grep '^api' "$calls")" 'only the service that was deployed rolls back'
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"
sed -i "s/'api mutation'\*) /'api mutation'*) exit 1; /" "$OGM_RAILWAY_BIN"
run "$sha3"
assert_eq 2 "$code" 'a failed rollback exits 2'
assert_grep 'FAILED to go back' "$scratch/out"

# rollback by hand: nothing is noted after the first good deploy; after the second one it goes back to the first, and the
# updater does not bring the second one back.
sed -i "s/'api mutation'\*) exit 1; /'api mutation'*) /" "$OGM_RAILWAY_BIN"
rm -f "$scratch/up-fails" "$calls"
run rollback
assert_eq 2 "$code" 'no version before the first'
assert_grep 'no version before this one is noted here' "$scratch/out"
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"
run "$sha3"
assert_eq 0 "$code" "the second deploy is green: $(cat "$scratch/out")"
rm "$calls"
run rollback
assert_eq 0 "$code" "a rollback exits 0: $(cat "$scratch/out")"
assert_eq 'api id=dep-api-old
api id=dep-rooms-old' "$(cat "$calls")"
assert_grep "back on ${sha2:0:12}" "$scratch/out"
assert_eq "$sha2" "$(cat "$OGM_RAILWAY_STATE/deployed")"
run "$sha3"
assert_eq 3 "$code" 'the version somebody left is not deployed again on its own'

# usage: this month's cost and the live SHA.
run usage
assert_eq 0 "$code"
assert_grep 'railway usage this month: $3.46' "$scratch/out"
assert_grep "railway prod: $sha2" "$scratch/out"

# The auto-update hook: the patch applies to the updater's web-preview tail and queues the deployed SHA in its own unit.
cat > "$scratch/auto-update.sh" << 'SCRIPT'
log() { :; }
update_web_preview(){
  if ! false; then
    log "ogm: could not queue web preview for ${deployed:0:9}; retrying on the next pass"
  fi
}

update_ogm(){
  :
}
update_web_preview
SCRIPT
patch --quiet --batch --fuzz=0 -d "$scratch" -p0 < "$root/ops/patches/ogm-auto-update-railway-deploy.patch"
bash -n "$scratch/auto-update.sh"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" > %q\n' "$scratch/systemd-run" > "$scratch/bin/systemd-run"
chmod +x "$scratch/bin/systemd-run"
export E=$scratch/executor STACK=$root EN=$OGM_ENV_DIR LOG=$scratch/au.log
mkdir -p "$E"
printf '%s\n' "$sha3" > "$E/.stack-deployed"
mkdir -p "$HOME/.config/ogm" && touch "$HOME/.config/ogm/railway.token"
bash "$scratch/auto-update.sh"
assert_grep "--unit=ogm-railway-deploy-${sha3:0:12} --setenv=OGM_ENV_DIR=$OGM_ENV_DIR --setenv=PATH=$PATH $deploy $sha3" \
  "$scratch/systemd-run"
rm "$scratch/systemd-run" "$HOME/.config/ogm/railway.token"
bash "$scratch/auto-update.sh"
[[ ! -e $scratch/systemd-run ]] || fail 'the hook ran without a Railway token'
echo 'railway-deploy: ok'
