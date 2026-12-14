#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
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
if [[ $4 == "${HEALTH_PENDING_GAME:-}" ]]; then exit 75; fi
exit "${HEALTH_RC:-0}"
SH
chmod +x "$scratch/health"
export OGM_ENV_DIR=$scratch/env OGM_QA_ROOT=$scratch/state OGM_QA_GAME_HEALTH=$scratch/health CALLS=$scratch/calls OGM_QA_ATTENTION=$scratch/attention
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
assert_eq 1 "$(wc -l < "$CALLS")" 'activation runs once after retry'
assert_grep '--game g2' "$CALLS"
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
printf 'qa-release-health: ok\n'
