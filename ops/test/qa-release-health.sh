#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
cleanup() {
  : > "$scratch/release"
  sleep 0.2
  find "$scratch" -depth -delete
}
trap cleanup EXIT
mkdir -p "$scratch/env" "$scratch/data" "$scratch/state" "$scratch/checkout"
printf 'OGM_DATA_DIR=%s\n' "$scratch/data" > "$scratch/env/api.env"
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute('create table releases (id text, game_id text, build_id text, published_at text)')
c.execute('create table games (id text, slug text, delisted_at text, release_state text, published_release_id text)')
c.execute('create table game_health_events (id integer primary key, game_id text, created_at text, game_slug text)')
c.execute('create table game_health_release_events (id integer primary key autoincrement, game_id text, release_id text, build_id text, created_at text, game_slug text)')
c.execute('create table game_health_cursors (name text primary key, value integer not null)')
c.execute("insert into games values ('g1','blobs',null,'released','r1')")
c.executemany('insert into releases values (?, ?, ?, ?)', [('r0','g1','historical','2026-01-01T00:00:00.000Z'),('r1','g1','old','2026-06-01T00:00:00.000Z')]); c.commit()
c.execute("insert into game_health_release_events values (2,'g1','r1','old','2026-06-01T00:00:00.000Z','blobs')"); c.commit()
PY
cat > "$scratch/health" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS"
if [[ -n ${HEALTH_SWITCH:-} ]]; then printf 'OGM_DATA_DIR=%s\n' "$HEALTH_SWITCH" > "$OGM_ENV_DIR/api.env"; fi
if [[ -n ${HEALTH_STARTED:-} ]]; then
  : > "$HEALTH_STARTED"
  for _ in {1..600}; do [[ -e $HEALTH_RELEASE ]] && break; sleep 0.05; done
fi
if [[ $4 == "${HEALTH_PENDING_GAME:-}" ]]; then exit 75; fi
exit "${HEALTH_RC:-0}"
SH
chmod +x "$scratch/health"
export OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/state OGM_QA_GAME_HEALTH=$scratch/health CALLS=$scratch/calls OGM_QA_ATTENTION=$scratch/attention
mkdir -p "$scratch/other-home" "$scratch/other-state" "$scratch/alias-env" "$scratch/data-alias"
ln -s "$scratch/data/ogm.sqlite3" "$scratch/data-alias/ogm.sqlite3"
printf 'OGM_DATA_DIR=%s\n' "$scratch/data-alias" > "$scratch/alias-env/api.env"
mkdir -p "$scratch/checkout/ops/bin"
cat > "$scratch/checkout/ops/bin/ogm-qa-release-check.ts" <<'JS'
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.SWEEP_STARTED, 'started');
JS
rc=0
(umask 022; HEALTH_RC=75 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" >/dev/null 2>&1) || rc=$?
[[ $rc == 75 && $(stat -c %a "$scratch/data/ogm.sqlite3.qa-release-health.lock") == 600 ]] || fail 'the lock must be private'
: > "$CALLS"
exec 9>"$scratch/data/ogm.sqlite3.qa-release-health.lock"
flock -n 9
rc=0
HOME="$scratch/other-home" OGM_ENV_DIR="$scratch/alias-env" OGM_QA_ROOT="$scratch/other-state" OGM_GAME_RELEASE_CHECK=1 SWEEP_STARTED="$scratch/independent-sweep" "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" || rc=$?
[[ $rc == 75 && ! -s $CALLS && -e $scratch/independent-sweep ]] || fail 'contention must leave health pending and allow the independent sweep'
flock -u 9
mkdir "$scratch/failbin"
printf '#!/bin/sh\nexit 2\n' > "$scratch/failbin/flock"
chmod +x "$scratch/failbin/flock"
rc=0
PATH="$scratch/failbin:$PATH" "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" || rc=$?
[[ $rc == 1 ]] || fail 'a broken lock command must be a failure'
assert_grep 'release health lock unavailable' "$OGM_QA_ATTENTION"
: > "$OGM_QA_ATTENTION"
HEALTH_STARTED="$scratch/started" HEALTH_RELEASE="$scratch/release" "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" >"$scratch/worker.log" 2>&1 &
worker=$!
for _ in {1..600}; do [[ -e $scratch/started ]] && break; sleep 0.05; done
[[ -e $scratch/started ]] || fail 'the health child did not start'
kill -KILL "$worker"
wait "$worker" 2>/dev/null || :
rc=0
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" || rc=$?
[[ $rc == 75 ]] || fail 'a surviving health child must keep the database lock'
: > "$scratch/release"
flock -w 30 9 || fail 'the lock must release after the health child finishes'
flock -u 9
: > "$CALLS"
mkdir "$scratch/switch-env" "$scratch/switch-data"
cp "$scratch/data/ogm.sqlite3" "$scratch/switch-data/ogm.sqlite3"
printf 'OGM_DATA_DIR=%s\n' "$scratch/data" > "$scratch/switch-env/api.env"
rc=0
OGM_ENV_DIR="$scratch/switch-env" HEALTH_SWITCH="$scratch/switch-data" "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" || rc=$?
[[ $rc == 1 ]] || fail 'a changed host configuration must leave the event pending'
[[ $(python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
print(sqlite3.connect(sys.argv[1]).execute("select count(*) from game_health_cursors").fetchone()[0])
PY
) == 0 ]] || fail 'a configuration change must not advance the cursor'
: > "$CALLS"
: > "$OGM_QA_ATTENTION"
cursor() { python3 - "$scratch/data/ogm.sqlite3" "$1" <<'PY'
import sqlite3, sys
row = sqlite3.connect(sys.argv[1]).execute('select value from game_health_cursors where name=?', (sys.argv[2],)).fetchone()
print(row[0] if row else '')
PY
}
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
assert_grep '--game g1 --build old' "$CALLS"
[[ $(wc -l < "$CALLS") -eq 1 ]] || fail 'historical releases before installation must not alert or run'
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.executemany('insert into games values (?, ?, null, ?, ?)', [('q','qa-test','released','rq'),('g2','other','released','r5')])
c.execute("update games set published_release_id='r4' where id='g1'")
c.executemany('insert into releases values (?, ?, ?, ?)', [('rq','q','qa','2026-06-01T00:00:01.000Z'),('r3','g1','superseded','2026-06-01T00:00:02.000Z'),('r4','g1','b1','2026-06-01T00:00:03.000Z'),('r5','g2','b2','2026-06-01T00:00:04.000Z')]); c.commit()
c.executemany('insert into game_health_release_events values (?,?,?,?,?,?)', [(3,'q','rq','qa','2026-06-01T00:00:01.000Z','qa-test'),(4,'g1','r3','superseded','2026-06-01T00:00:02.000Z','blobs'),(5,'g1','r4','b1','2026-06-01T00:00:03.000Z','blobs'),(6,'g2','r5','b2','2026-06-01T00:00:04.000Z','other')]); c.commit()
PY
HEALTH_RC=2 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" && fail 'an infrastructure failure must fail the sweep'
assert_eq 4 "$(cursor release)" 'ineligible release is skipped, superseded release alerted, and infrastructure failure leaves the next release pending'
assert_grep 'P0 game health: g1 release 4 was superseded before it could be checked' "$scratch/attention"
: > "$scratch/attention"
rc=0
HEALTH_RC=75 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" || rc=$?
assert_eq 75 "$rc" 'host starvation is inconclusive'
assert_eq 4 "$(cursor release)" 'host starvation retains the release cursor'
[[ ! -s "$scratch/attention" ]] || fail 'host starvation must not generate a P0'
: > "$CALLS"
HEALTH_RC=3 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
assert_eq 2 "$(wc -l < "$CALLS")" 'all appended publish and rollback rows are checked'
assert_grep '--game g1 --build b1' "$CALLS"
assert_grep '--game g2 --build b2' "$CALLS"
assert_eq 6 "$(cursor release)" 'cursor advances after both checks'
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("insert into game_health_events values (1, 'g2', '2026-06-01T00:00:05.000Z', 'other')"); c.commit()
PY
HEALTH_RC=2 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" && fail 'an activation infrastructure failure must be retried'
assert_eq '' "$(cursor activation)" 'failed activation must remain pending'
: > "$scratch/attention"
rc=0
HEALTH_RC=75 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" || rc=$?
assert_eq 75 "$rc" 'host starvation is inconclusive for activation'
assert_eq '' "$(cursor activation)" 'host starvation retains the activation cursor'
[[ ! -s "$scratch/attention" ]] || fail 'host starvation must not generate a P0'
: > "$CALLS"
HEALTH_RC=3 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
assert_eq "--repo $scratch/checkout --game g2 --since 2026-06-01T00:00:05.000Z" "$(cat "$CALLS")" \
  'activation runs once after retry, and asks for a result from after it'
assert_eq 1 "$(cursor activation)" 'activation cursor advances after a check'
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("insert into game_health_events values (2, 'gone', '2026-06-01T00:00:06.000Z', 'gone')"); c.commit()
PY
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
assert_grep 'P0 game health: gone became unavailable before its activation could be checked' "$scratch/attention"
assert_eq 2 "$(cursor activation)" 'deleted game activation is reported before acknowledgement'
cp "$scratch/data/ogm.sqlite3" "$scratch/backup.sqlite3"
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("insert into game_health_events values (3, 'g1', '2026-06-01T00:00:07.000Z', 'blobs')"); c.commit()
PY
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
cp "$scratch/backup.sqlite3" "$scratch/data/ogm.sqlite3"
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("insert into game_health_events values (3, 'g2', '2026-06-01T00:00:08.000Z', 'other')"); c.commit()
PY
: > "$CALLS"
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
assert_grep '--game g2' "$CALLS"
assert_eq 3 "$(cursor activation)" 'restored database checks newly reused event IDs'
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("insert into game_health_events values (4, 'deleted-qa', '2026-06-01T00:00:09.000Z', 'qa-fixture')"); c.commit()
PY
: > "$scratch/attention"
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
[[ ! -s "$scratch/attention" ]] || fail 'deleted QA activation must not create a P0'
assert_eq 4 "$(cursor activation)" 'deleted QA activation is acknowledged'
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("delete from releases where id='r5'")
c.execute("update games set published_release_id='r6' where id='g2'")
c.execute("insert into releases values ('r6','g2','b3','2026-06-01T00:00:10.000Z')")
c.execute("insert into game_health_release_events (game_id,release_id,build_id,created_at,game_slug) values ('g2','r6','b3','2026-06-01T00:00:10.000Z','other')"); c.commit()
PY
: > "$CALLS"
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
assert_grep '--game g2 --build b3' "$CALLS"
assert_eq 7 "$(cursor release)" 'new release is checked after the newest release row is deleted'

python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute("update games set published_release_id='r7' where id='g1'")
c.execute("update games set published_release_id='r8' where id='g2'")
c.executemany('insert into game_health_release_events (game_id,release_id,build_id,created_at,game_slug) values (?,?,?,?,?)', [
    ('g1','r7','b4','2026-06-01T00:00:11.000Z','blobs'), ('g2','r8','b5','2026-06-01T00:00:12.000Z','other')])
c.execute("insert into game_health_events values (5,'g2','2026-06-01T00:00:13.000Z','other')")
c.commit()
PY
: > "$CALLS"
rc=0
HEALTH_PENDING_GAME=g1 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" || rc=$?
assert_eq 75 "$rc" 'one title has a pending confirmation'
assert_eq 7 "$(cursor release)" 'the pending release is retained'
assert_eq 5 "$(cursor activation)" 'an independent activation runs while a release is pending'
assert_eq 3 "$(wc -l < "$CALLS")" 'the pending release, later release and activation all run'
assert_grep '--game g2 --build b5' "$CALLS"

: > "$CALLS"
rc=0
HEALTH_PENDING_GAME=g1 "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout" || rc=$?
assert_eq 75 "$rc" 'the first release stays pending on the next sweep'
assert_eq "--repo $scratch/checkout --game g1 --build b4" "$(cat "$CALLS")" 'completed independent checks do not rerun'
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
assert_eq 9 "$(cursor release)" 'the cursor includes the already completed event once the gap closes'
assert_eq '' "$(cursor release:completed:9)" 'completed event markers are removed after the cursor advances'

# A game that became Coming soon after its check was queued is closed to players on purpose: it is neither opened nor
# reported (#3766).
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute("update games set release_state='coming_soon' where id='g1'")
c.execute("insert into game_health_events (game_id, created_at, game_slug) values ('g1','2026-06-01T00:00:14.000Z','blobs')")
c.execute("insert into game_health_release_events (game_id,release_id,build_id,created_at,game_slug) values ('g1','r7','b4','2026-06-01T00:00:14.000Z','blobs')")
c.commit()
PY
: > "$CALLS"
: > "$scratch/attention"
"$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout"
[[ ! -s $CALLS && ! -s $scratch/attention ]] || fail 'a Coming soon game must be neither opened nor reported'
assert_eq 10 "$(cursor release)" 'its release check is acknowledged'
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); c.execute("update games set release_state='released' where id='g1'"); c.commit()
PY

# A refused publish changes neither the game's release nor the app, so its check must not settle for an earlier pass
# (#3766). This part runs the real health check, with a fake browser.
event() {
  python3 - "$scratch/data/ogm.sqlite3" "$1" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute("insert into game_health_events (game_id, created_at, game_slug) values ('g1', ?, 'blobs')", (sys.argv[2],)); c.commit()
PY
}
now() { date -u +%Y-%m-%dT%H:%M:%S.%3NZ; }
python3 - "$scratch/data/ogm.sqlite3" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute('create table branches (game_id text, name text, latest_build_id text)')
c.execute('create table builds (id text, game_id text)')
c.execute("insert into branches values ('g1', 'main', 'b4')")
c.execute("insert into builds values ('b4', 'g1')"); c.commit()
PY
cat > "$scratch/gm" <<'GM'
#!/usr/bin/env bash
printf '%s %s\n' "$6" "$8" >> "$CALLS"
printf -v hash '%064d' 0
case $6 in player) hash=${hash//0/b} ;; maker) hash=${hash//0/c} ;; admin) hash=${hash//0/d} ;; esac
printf '{"failures":[],"actualRole":"%s","sessionUserHash":"%s"}\n' "$6" "$hash" > "${10}/health-check.json"
GM
printf '#!/usr/bin/env bash\nprintf "%%040d %%040d %%040d\\n" 1 2 3\n' > "$scratch/identity"
chmod +x "$scratch/gm" "$scratch/identity"
export OGM_QA_GM=$scratch/gm OGM_QA_HEALTH_IDENTITY_CMD=$scratch/identity
export OGM_QA_GAME_HEALTH=$repo/ops/bin/ogm-qa-game-health
opened() { : > "$CALLS"; "$@" > "$scratch/out"; wc -l < "$CALLS"; }
assert_eq 6 "$(opened "$OGM_QA_GAME_HEALTH" --repo "$scratch/checkout" --game g1)" 'the game passes with every account and browser'
assert_eq 0 "$(opened "$OGM_QA_GAME_HEALTH" --repo "$scratch/checkout" --game g1)" 'a second check uses that pass'
refused=$(now)
event "$refused"
assert_eq 6 "$(opened "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout")" 'a publish refused after the pass opens the game again'
event "$refused"
assert_eq 0 "$(opened "$repo/ops/bin/ogm-qa-release-health" --repo "$scratch/checkout")" 'one check covers every publish refused before it'
printf 'qa-release-health: ok\n'
