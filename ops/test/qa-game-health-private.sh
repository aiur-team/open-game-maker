#!/usr/bin/env bash
# The health check opens a private game only with the accounts that may see it, and skips test games (#3749).
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/env" "$scratch/data" "$scratch/checkout"

sql() {
  python3 - "$scratch/data/ogm.sqlite3" "$1" <<'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db: db.executescript(sys.argv[2])
PY
}
sql "
create table games (id text, slug text, owner_id text, visibility text, test integer not null default 0,
  delisted_at text, release_state text, published_release_id text);
create table branches (game_id text, name text, latest_build_id text);
create table builds (id text, game_id text, status text, artifact text);
create table releases (id text, game_id text, build_id text, snapshot_id text);
create table override_snapshots (id text, game_id text, build_id text);
create table app_meta (key text, value text);
create table user (id text, email text);
create table game_access (game_id text, email text, access text);
create table game_grants (game_id text, user_id text);
create table game_early_access (game_id text, user_id text);
insert into games values
  ('g_public', 'public-game', 'u_owner', 'listed', 0, null, 'released', 'r_public'),
  ('g_private', 'private-game', 'u_owner', 'private', 0, null, 'released', null),
  ('g_test', 'leftover', 'u_maker', 'listed', 1, null, 'released', null);
insert into branches values
  ('g_public', 'main', 'b_public'), ('g_private', 'main', 'b_private'), ('g_test', 'main', 'b_test');
insert into builds values
  ('b_public', 'g_public', 'tested', 'present'), ('b_private', 'g_private', 'tested', 'present'),
  ('b_test', 'g_test', 'tested', 'present');
insert into releases values ('r_public', 'g_public', 'b_public', 's_public');
insert into override_snapshots values ('s_public', 'g_public', 'b_public');
insert into user values ('u_owner', 'owner@example.test'), ('u_player', 'qa-health-player@example.test'),
  ('u_maker', 'qa-health-maker@example.test'), ('u_admin', 'qa-health-admin@example.test');
"
printf 'OGM_DATA_DIR=%s\n' "$scratch/data" > "$scratch/env/api.env"
for role in player maker admin; do
  printf 'OGM_QA_SESSION_EMAIL=qa-health-%s@example.test\n' "$role" > "$scratch/env/qa-health-$role.env"
done

# Answers as the API does: a game the account may not see is a 404, whichever build it has.
cat > "$scratch/gm" <<'GM'
#!/usr/bin/env bash
game=$3 role=$6 device=$8 out=${10}
printf '%s %s %s\n' "$game" "$role" "$device" >> "$CALLS"
printf -v hash '%064d' 0
case $role in player) hash=${hash//0/b} ;; maker) hash=${hash//0/c} ;; admin) hash=${hash//0/d} ;; esac
report() {
  printf '{"failures":%s,"missingQaInvite":%s,"actualRole":%s,"sessionUserHash":"%s"}\n' \
    "$1" "$2" "$3" "$hash" > "$out/health-check.json"
}
if [[ " ${BROKEN:-} " == *" $game/$role "* ]]; then
  report '["the shell shows Try again"]' false "\"$role\""
  exit 1
fi
if [[ " ${NO_SESSION:-} " == *" $role "* ]]; then
  report "[\"missing $role session\"]" false null
  exit 1
fi
if [[ $game != g_public && $role != admin && " ${INVITED:-} " != *" $role "* ]]; then
  report "[\"session is not the requested $role for this game\",\"HTTP 404 https://app.example/api/v1/games/$game\"]" true null
  exit 1
fi
if [[ $game == g_public && ${TURNS_PRIVATE:-} == 1 && $role == player ]]; then
  python3 - "$DATABASE" <<'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db: db.execute("update games set visibility = 'private' where id = 'g_public'")
PY
  report "[\"session is not the requested player for this game\",\"HTTP 404 https://app.example/api/v1/games/$game\"]" true null
  exit 1
fi
report '[]' false "\"$role\""
GM
cat > "$scratch/identity" <<'SH'
#!/usr/bin/env bash
printf '%040d %040d %040d\n' "$(cat "$DEPLOYED")" 2 3
SH
cat > "$scratch/repair" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$REPAIRS"
SH
printf '#!/usr/bin/env bash\n' > "$scratch/systemctl"
chmod +x "$scratch/gm" "$scratch/identity" "$scratch/repair" "$scratch/systemctl"
export CALLS=$scratch/calls REPAIRS=$scratch/repairs DEPLOYED=$scratch/deployed DATABASE=$scratch/data/ogm.sqlite3
export OGM_QA_GM=$scratch/gm OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/qa OGM_QA_ATTENTION=$scratch/attention
export OGM_QA_HEALTH_IDENTITY_CMD=$scratch/identity OGM_QA_GAME_REPAIR=$scratch/repair
export OGM_SYSTEMCTL=$scratch/systemctl

# Each run follows a new deploy, so no earlier result is reused.
deploy() {
  : > "$CALLS"
  : > "$REPAIRS"
  : > "$OGM_QA_ATTENTION"
  printf '%s' "$((++deployed))" > "$DEPLOYED"
}
deployed=0
health() {
  rc=0
  "$repo/ops/bin/ogm-qa-game-health" --repo "$scratch/checkout" "$@" > "$scratch/out" || rc=$?
}

deploy
health
assert_eq 0 "$rc" 'a deploy with only healthy games ends green'
assert_eq $'g_private admin android\ng_private admin iphone' "$(grep '^g_private ' "$CALLS" | sort)" \
  'a private game is opened only with the account that may see it'
assert_eq 6 "$(grep -c '^g_public ' "$CALLS")" 'a public game is opened with every account and browser'
assert_not_grep 'g_test' "$CALLS"
assert_eq '' "$(cat "$OGM_QA_ATTENTION" "$REPAIRS")" 'healthy games report nothing and file nothing'
assert_grep 'private-game: private, opened only as admin' "$scratch/out"
assert_grep 'exit=0 qa-game-health' "$scratch/out"
"$repo/ops/bin/ogm-qa-game-health-queue" --repo "$scratch/checkout"
assert_eq 0 "$(find "$OGM_QA_ROOT/game-health-requests" -type f | wc -l)" \
  'accounts that may not see a private game leave no work behind'

deploy
BROKEN='g_private/admin' health
assert_eq 1 "$rc" 'a private game that its owner cannot open fails the run'
assert_grep 'P0 game health failed: private-game admin/iphone: the shell shows Try again' "$OGM_QA_ATTENTION"
assert_eq 'g_private private-game b_private live' "$(cat "$REPAIRS")" 'it files its repair'

deploy
BROKEN='g_public/player' health
assert_eq 1 "$rc" 'a public game that a player cannot open fails the run'
assert_grep 'P0 game health failed: public-game player/iphone: the shell shows Try again' "$OGM_QA_ATTENTION"
assert_eq 'g_public public-game b_public live' "$(cat "$REPAIRS")" 'it files its repair beside a healthy private game'

# Nobody else may see a private game, so without the admin's session nothing has opened it.
deploy
NO_SESSION=admin health
assert_eq 2 "$rc" 'a private game that no account opened leaves the run incomplete'
assert_grep 'private-game admin/iphone: check incomplete: missing admin session' "$scratch/out"
assert_grep 'public-game admin/iphone: skipped (admin QA session is not provisioned)' "$scratch/out"

# An invited account may see the game: it opens it too, and its failure counts.
sql "insert into game_access values ('g_private', 'qa-health-player@example.test', 'play');"
deploy
INVITED=player health
assert_eq 0 "$rc" 'a private game that an invited player can open stays green'
assert_eq 4 "$(grep -c '^g_private ' "$CALLS")" 'the invited player opens it beside the admin'
deploy
health
assert_eq 1 "$rc" 'a private game that an invited player cannot open fails the run'
sql "delete from game_access;"

# A private game that never had a build is still being made. A request for it by name says so instead of ending in an
# error, which would keep an activation's check in the queue for good.
sql "insert into games values ('g_unbuilt', 'unbuilt', 'u_owner', 'private', 0, null, 'released', null);"
deploy
health
assert_eq 0 "$rc" 'a private game without a build does not fail a deploy'
assert_not_grep 'unbuilt' "$scratch/out"
deploy
health --game unbuilt
assert_eq 1 "$rc" 'a request for a private game without a build is answered'
sql "delete from games where id = 'g_unbuilt';"

# Its owner can make a game private while the player's browser is on its way.
deploy
TURNS_PRIVATE=1 health --game public-game
assert_eq 75 "$rc" 'a game made private during the check is checked again'
assert_eq '' "$(cat "$OGM_QA_ATTENTION" "$REPAIRS")" 'its refusal is not a fault'
health --game public-game
assert_eq 0 "$rc" 'the next run opens it only with the account that may see it'
printf 'qa-game-health-private: ok\n'
