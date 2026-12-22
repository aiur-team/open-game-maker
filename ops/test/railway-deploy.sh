#!/usr/bin/env bash
# ogm-railway-deploy against a fake railway binary and a fake prod (#3323): the staging gate, the deploy sequence,
# the migration snapshot, the smoke check and the rollback. Also the auto-update hook patch and `usage`.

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
OGM_RAILWAY_SMOKE_ROOM_ID=room-1
ENV
printf 'OGM_QA_SESSION_COOKIE_NAME=ogm.session\nOGM_QA_SESSION_COOKIE=cookie-value-xyz\n' > "$OGM_ENV_DIR/railway-qa.env"
printf 'project-token-abc\n' > "$OGM_RAILWAY_TOKEN_FILE"

# The fake CLI records argv (the up's working directory too) and answers each command the deploy uses.
cat > "$OGM_RAILWAY_BIN" << FAKE
#!/usr/bin/env bash
[[ \$RAILWAY_TOKEN == project-token-abc ]] || exit 9
case "\$1 \$2" in
  'deployment list') printf '%s\n' "\$*" >> '$calls'
    printf '[{"id":"dep-%s-new","status":"BUILDING"},{"id":"dep-%s-old","status":"SUCCESS"}]\n' "\$4" "\$4" ;;
  'up --service') printf 'up %s in %s\n' "\$3" "\$(git rev-parse HEAD)" >> '$calls'
    [[ ! -e '$scratch/up-fails' ]] ;;
  'ssh --service') printf 'ssh %s\n' "\$3" >> '$calls'; last=\${@: -1}
    [[ -e '$scratch/ssh-silent' ]] || echo "/data/snapshots/pre-deploy-\${last##* }.sqlite3" ;;
  'api mutation'*) printf 'api %s\n' "\${@: -1}" >> '$calls' ;;
  'usage --json') echo '{"currentUsage":{"totalCost":3.456}}' ;;
  *) printf 'unexpected %s\n' "\$*" >> '$calls'; exit 1 ;;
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
  */api/v1/rooms/room-1/grant) printf '{"roomId":"room-1","grant":"jwt","roomsUrl":"%s"}\n' \
    "\$(cat '$scratch/rooms-url' 2> /dev/null || echo https://rooms.prod.example)" > "\$out" ;;
  *) echo '{"ok":true}' > "\$out" ;;
esac
printf 200
FAKE
chmod +x "$OGM_RAILWAY_BIN" "$scratch/bin/curl"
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
[[ ! -e $calls ]] || fail 'the dry run called the CLI'

# A snapshot that does not report its file stops the deploy before any up.
touch "$scratch/ssh-silent"
run "$sha2"
assert_eq 1 "$code" 'a silent snapshot stops the deploy'
assert_eq 'ssh api' "$(cat "$calls")" 'nothing deployed after a silent snapshot'
rm "$scratch/ssh-silent" "$calls"

# First deploy: a snapshot (no earlier prod SHA), the rollback targets noted, api then rooms from a clean checkout of
# the SHA, a green smoke check.
run "$sha2"
assert_eq 0 "$code" "a green deploy exits 0: $(cat "$scratch/out")"
assert_eq "deployment list --service api --json --limit 20
deployment list --service rooms --json --limit 20
up api in $sha2
up rooms in $sha2" "$(grep -v '^ssh' "$calls")" 'notes deployments, then api before rooms, from the SHA'
assert_eq 'ssh api' "$(head -n 1 "$calls")" 'the snapshot comes first'
assert_grep 'smoke: PASS room grant' "$scratch/out"
assert_grep 'smoke: PASS grant roomsUrl' "$scratch/out"
assert_eq "$sha2" "$(cat "$OGM_RAILWAY_STATE/deployed")" 'records the prod SHA'
assert_not_grep 'cookie-value-xyz' "$scratch/out"
assert_not_grep 'cookie-value-xyz' "$scratch/curl-argv"
assert_eq '' "$(git -C "$OGM_REPO" worktree list | sed 1d)" 'the clean checkout is removed'

# An older SHA than the live one is refused.
run "$sha1"
assert_eq 3 "$code" 'an older SHA is refused'
assert_grep 'is older than the live' "$scratch/out"

# The same SHA again: nothing to do.
rm "$calls"
run "$sha2"
assert_eq 0 "$code" 'a live SHA exits 0'
assert_grep 'already live' "$scratch/out"
[[ ! -e $calls ]] || fail 'a live SHA called the CLI'

# Next SHA: no migration in the diff, so no snapshot; a red smoke check rolls both back to the noted deployments.
printf -- '- pass qa-session: -\n' | report "$sha3"
touch "$scratch/down-games"
run "$sha3"
assert_eq 1 "$code" 'a red smoke check exits 1 after the rollback'
assert_grep 'smoke: FAIL games list' "$scratch/out"
assert_not_grep 'ssh' "$calls"
assert_eq 'api id=dep-api-old
api id=dep-rooms-old' "$(grep '^api' "$calls")" 'rolls api and rooms back to their previous deployments'
assert_eq "$sha2" "$(cat "$OGM_RAILWAY_STATE/deployed")" 'the prod SHA stays on the last good one'
assert_eq "exit=1 railway-deploy" "$(cat "$scratch/last")"
run "$sha3"
assert_eq 3 "$code" 'a SHA that failed is not retried on its own'

# The old instance still answering /healthz is not the new deployment: the smoke check fails and rolls back.
rm -f "$scratch/down-games" "$calls"
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"
echo 99999 > "$scratch/uptime"
run "$sha3"
assert_eq 1 "$code" 'an old instance fails the smoke check'
assert_grep 'smoke: FAIL healthz https://api.prod.example' "$scratch/out"
rm "$scratch/uptime"
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"

# A grant that still sends clients to the Funnel /ws/rooms route (OGM_ROOMS_PUBLIC_URL unset) fails and rolls back.
rm -f "$calls"
echo 'https://api.prod.example/ws/rooms' > "$scratch/rooms-url"
run "$sha3"
assert_eq 1 "$code" 'a grant off the Railway rooms origin fails the smoke check'
assert_grep 'smoke: FAIL grant roomsUrl' "$scratch/out"
assert_eq 'api id=dep-api-old
api id=dep-rooms-old' "$(grep '^api' "$calls")" 'a Funnel roomsUrl rolls both back'
echo 'https://rooms.prod.example.evil' > "$scratch/rooms-url"
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"
run "$sha3"
assert_grep 'smoke: FAIL grant roomsUrl' "$scratch/out"
rm "$scratch/rooms-url"
sed -i "/^$sha3\$/d" "$OGM_RAILWAY_STATE/failed"

# No earlier deployment to roll back to (after a first deploy): refuse before any up.
rm -f "$calls"
sed -i 's/"status":"SUCCESS"/"status":"FAILED"/' "$OGM_RAILWAY_BIN"
run "$sha3"
assert_eq 2 "$code" 'no rollback target refuses'
assert_not_grep 'up ' "$calls"
sed -i 's/"status":"FAILED"/"status":"SUCCESS"/' "$OGM_RAILWAY_BIN"

# A failed `railway up` rolls back what it started; a failed rollback exits 2.
rm -f "$scratch/down-games" "$calls"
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
