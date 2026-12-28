#!/usr/bin/env bash
# ogm-db (#3319): snapshot, restore, the Litestream replica to a filesystem target, and the cutover.
# The API side (maintenance 503s and the boot-and-read drill) is services/api/test/db-cutover.test.ts.

set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

ogm_db=$repo/ops/bin/ogm-db
export HOME=$scratch/home
export OGM_ENV_DIR=$HOME/.config/ogm/env
export OGM_DATA_DIR=$scratch/data
export OGM_TOOLS_DIR=$scratch/tools
mkdir -p "$OGM_ENV_DIR" "$OGM_DATA_DIR"
db=$OGM_DATA_DIR/ogm.sqlite3

sql() {
  node --no-warnings -e 'const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1]); const r = db.prepare(process.argv[2]).all();
    db.close(); if (r.length) process.stdout.write(String(Object.values(r[0])[0]));' "$@"
}

expect_fail() {
  local out=$1
  shift
  if "$@" > "$out" 2>&1; then
    fail "expected failure: $*"
  fi
}

sql "$db" 'PRAGMA journal_mode=WAL' > /dev/null
sql "$db" 'CREATE TABLE drill (n INTEGER PRIMARY KEY, label TEXT)' > /dev/null
sql "$db" "INSERT INTO drill VALUES (1, 'known row')" > /dev/null

# Snapshot: online backup with its checks recorded, and a manifest whose sha256 matches the file.
"$ogm_db" snapshot --out "$scratch/snap.sqlite3" > "$scratch/snap.json"
assert_grep '"integrityCheck":"ok"' "$scratch/snap.json"
assert_grep '"foreignKeyViolations":{}' "$scratch/snap.json"
assert_eq "$(sha256sum "$scratch/snap.sqlite3" | cut -d' ' -f1)" \
  "$(node -p 'require(process.argv[1]).sha256' "$scratch/snap.sqlite3.manifest.json")" 'manifest sha256'
[[ ! -e $scratch/snap.sqlite3-wal && ! -e $scratch/snap.sqlite3.partial-wal ]] || fail 'snapshot left WAL files'
assert_eq 'known row' "$(sql "$scratch/snap.sqlite3" 'SELECT label FROM drill WHERE n = 1')"
expect_fail "$scratch/out" "$ogm_db" snapshot --out "$scratch/snap.sqlite3"
assert_grep 'refusing to overwrite' "$scratch/out"

# Foreign-key violations do not stop a snapshot (prod has a few) but are counted, and restore insists they match.
sql "$scratch/fk.sqlite3" 'CREATE TABLE parent (id INTEGER PRIMARY KEY)' > /dev/null
sql "$scratch/fk.sqlite3" 'CREATE TABLE child (id INTEGER PRIMARY KEY, parent INTEGER REFERENCES parent(id))' > /dev/null
node --no-warnings -e 'const { DatabaseSync } = require("node:sqlite");
  new DatabaseSync(process.argv[1], { enableForeignKeyConstraints: false }).exec("INSERT INTO child VALUES (1, 99)");' \
  "$scratch/fk.sqlite3"
node --no-warnings "$repo/ops/db/ogm-db.mjs" snapshot "$scratch/fk.sqlite3" "$scratch/fk-snap.sqlite3" \
  > "$scratch/fk.json" 2> "$scratch/fk.err"
assert_grep '"foreignKeyViolations":{"child -> parent":1}' "$scratch/fk.json"
assert_grep 'warning: 1 foreign-key violation(s) child -> parent' "$scratch/fk.err"
node --no-warnings -e 'const f = process.argv[1]; const m = require(f); m.foreignKeyViolations = {};
  require("node:fs").writeFileSync(f, JSON.stringify(m));' "$scratch/fk-snap.sqlite3.manifest.json"
expect_fail "$scratch/out" "$ogm_db" restore "$scratch/fk-snap.sqlite3" --data-dir "$scratch/restore-fk"
assert_grep 'differ from its manifest' "$scratch/out"
cp "$scratch/snap.sqlite3" "$scratch/bare.sqlite3"
expect_fail "$scratch/out" "$ogm_db" restore "$scratch/bare.sqlite3" --data-dir "$scratch/restore-bare"
assert_grep 'no manifest beside' "$scratch/out"

# Restore: refuses a tampered snapshot and a non-empty directory, then copies and migrates.
cp "$scratch/snap.sqlite3" "$scratch/tampered.sqlite3"
cp "$scratch/snap.sqlite3.manifest.json" "$scratch/tampered.sqlite3.manifest.json"
printf 'x' | dd of="$scratch/tampered.sqlite3" bs=1 seek=200 conv=notrunc status=none
expect_fail "$scratch/out" "$ogm_db" restore "$scratch/tampered.sqlite3" --data-dir "$scratch/restore-bad"
assert_grep 'sha256 mismatch' "$scratch/out"
[[ ! -e $scratch/restore-bad ]] || fail 'a tampered snapshot created the data dir'
mkdir -p "$scratch/busy" && touch "$scratch/busy/keep"
expect_fail "$scratch/out" "$ogm_db" restore "$scratch/snap.sqlite3" --data-dir "$scratch/busy"
assert_grep 'refusing to restore into non-empty' "$scratch/out"

"$ogm_db" restore "$scratch/snap.sqlite3" --data-dir "$scratch/restored" > "$scratch/restore.out"
assert_grep '"migrated"' "$scratch/restore.out"
assert_eq 'known row' "$(sql "$scratch/restored/ogm.sqlite3" 'SELECT label FROM drill WHERE n = 1')"
assert_eq 1 "$(sql "$scratch/restored/ogm.sqlite3" "SELECT count(*) FROM sqlite_master WHERE name = 'games'")" \
  'restore runs the API migrations'
assert_eq 600 "$(stat -c %a "$scratch/restored/ogm.sqlite3")" 'restored database mode'

# Maintenance flag: the file the API checks beside the database.
assert_eq off "$("$ogm_db" maintenance status)"
"$ogm_db" maintenance on > /dev/null
[[ -f $OGM_DATA_DIR/maintenance ]] || fail 'maintenance on wrote no flag'
assert_eq on "$("$ogm_db" maintenance status)"
"$ogm_db" maintenance off > /dev/null
assert_eq off "$("$ogm_db" maintenance status)"

# Replica: Litestream ships the WAL to a filesystem target; a restore from it sees writes made after the first sync.
if [[ -n ${OGM_LITESTREAM_BIN:-} ]]; then
  printf 'using litestream at %s\n' "$OGM_LITESTREAM_BIN"
else
  "$ogm_db" install-litestream
  "$ogm_db" install-litestream | grep -q 'already at' || fail 'install-litestream is not idempotent'
fi
printf 'OGM_DB_REPLICA_URL=file://%s/replica\n' "$scratch" > "$OGM_ENV_DIR/db-replica.env"
"$ogm_db" replicate --once > "$scratch/replicate.log" 2>&1 || { cat "$scratch/replicate.log" >&2; fail 'replicate'; }
sql "$db" "INSERT INTO drill VALUES (2, 'after first sync')" > /dev/null
"$ogm_db" replicate --once > "$scratch/replicate.log" 2>&1 || { cat "$scratch/replicate.log" >&2; fail 'replicate'; }
[[ -n $(find "$scratch/replica" -type f) ]] || fail 'replica target is empty'
"$ogm_db" replica-restore --data-dir "$scratch/from-replica" > "$scratch/replica-restore.out" 2>&1
assert_grep '"migrated"' "$scratch/replica-restore.out"
assert_eq 'after first sync' "$(sql "$scratch/from-replica/ogm.sqlite3" 'SELECT label FROM drill WHERE n = 2')"
expect_fail "$scratch/out" "$ogm_db" replica-restore --data-dir "$scratch/from-replica"
assert_grep 'refusing to restore into non-empty' "$scratch/out"

# The database on Railway (#3308). The container is a folder: the fake relay runs each line with /data pointing there, and
# a redeploy does what services/api/docker-start.sh does with an incoming database.
mkdir -p "$scratch/bin" "$scratch/container"
export RELAY_LOG=$scratch/relay.log CONTAINER=$scratch/container SYSTEMCTL_LOG=$scratch/systemctl.log
export OGM_SYSTEMCTL=$scratch/bin/fake-systemctl OGM_RAILWAY_TOKEN_FILE=$scratch/railway.token
export OGM_RAILWAY_LOAD_WAIT_SEC=3 OGM_RAILWAY_LOAD_POLL_SEC=0
cat > "$scratch/bin/ssh" << 'FAKE'
#!/usr/bin/env bash
printf 'ssh %s\n' "${*: -2}" >> "$RELAY_LOG"
sh -c "$(sed "s#/data#$CONTAINER#g" <<< "${*: -1}")"
FAKE
cat > "$scratch/bin/scp" << 'FAKE'
#!/usr/bin/env bash
printf 'scp %s\n' "${*: -1}" >> "$RELAY_LOG"
to=${*: -1}
cp -- "${*: -2:1}" "$CONTAINER${to#*:/data}"
[[ -z ${RELAY_CORRUPT:-} ]] || printf x >> "$CONTAINER${to#*:/data}"
FAKE
cat > "$scratch/bin/railway" << 'FAKE'
#!/usr/bin/env bash
printf 'railway %s token=%s\n' "$*" "$RAILWAY_TOKEN" >> "$RELAY_LOG"
[[ -n ${OLD_IMAGE:-} ]] || mv -- "$CONTAINER/incoming/ogm.sqlite3" "$CONTAINER/ogm.sqlite3"
FAKE
cat > "$scratch/bin/curl" << 'FAKE'
#!/usr/bin/env bash
printf '{"ok":true,"uptimeSec":%s}\n' "${UPTIME:-0}"
FAKE
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "$SYSTEMCTL_LOG"\n' > "$scratch/bin/fake-systemctl"
chmod +x "$scratch"/bin/*
export PATH=$scratch/bin:$PATH
printf 'project-token-abc\n' > "$OGM_RAILWAY_TOKEN_FILE"
: > "$SYSTEMCTL_LOG"
: > "$RELAY_LOG"

expect_fail "$scratch/out" "$ogm_db" railway-load --dry-run
assert_grep 'set OGM_RAILWAY_API_ORIGIN in' "$scratch/out"
printf 'OGM_RAILWAY_API_ORIGIN=https://api.up.example\n' > "$OGM_ENV_DIR/railway.env"

expect_fail "$scratch/out" "$ogm_db" cutover --dry-run
assert_grep 'no Web Push key at' "$scratch/out"
printf 'OGM_VAPID_KEY_FILE=%s/push.json\n' "$scratch" >> "$OGM_ENV_DIR/api.env"
echo push-key > "$scratch/push.json"

before=$(cd "$OGM_DATA_DIR" && find . -print0 | LC_ALL=C sort -z | xargs -0 stat -c '%n %s %Y')
"$ogm_db" cutover --dry-run > "$scratch/dry.out"
for n in 1 2 3 4 5 6; do assert_grep "[dry-run] step $n:" "$scratch/dry.out"; done
assert_grep 'dry run: nothing was changed.' "$scratch/dry.out"
assert_grep 'To go back:' "$scratch/dry.out"
assert_eq "$before" "$(cd "$OGM_DATA_DIR" && find . -print0 | LC_ALL=C sort -z | xargs -0 stat -c '%n %s %Y')" \
  'a dry run changed the data dir'
[[ ! -e $scratch/cutover ]] || fail 'a dry run wrote a snapshot'
[[ ! -s $RELAY_LOG && ! -s $SYSTEMCTL_LOG ]] || fail 'a dry run called Railway or stopped the API'

# railway-load: the copy arrives under another name, is compared, then put in place by the restart. This host is left alone.
before=$(sha256sum "$db" "$db-wal")
"$ogm_db" railway-load --out "$scratch/load" > "$scratch/load.out"
assert_eq 'ssh api.up.example@ssh.railway.com mkdir -p -m 0700 /data/incoming
scp api.up.example@ssh.railway.com:/data/incoming/upload
ssh api.up.example@ssh.railway.com sha256sum /data/incoming/upload
ssh api.up.example@ssh.railway.com mv /data/incoming/upload /data/incoming/ogm.sqlite3
railway redeploy --service api --yes token=project-token-abc
ssh api.up.example@ssh.railway.com test ! -e /data/incoming/ogm.sqlite3' "$(cat "$RELAY_LOG")"
assert_eq 'known row' "$(sql "$CONTAINER/ogm.sqlite3" 'SELECT label FROM drill WHERE n = 1')" 'Railway has the rows'
assert_grep 'the Railway API runs on ogm-' "$scratch/load.out"
assert_eq "$before" "$(sha256sum "$db" "$db-wal")" 'railway-load changed the database'
assert_eq off "$("$ogm_db" maintenance status)" 'railway-load leaves maintenance off'
[[ ! -s $SYSTEMCTL_LOG ]] || fail 'railway-load stopped the API'
[[ ! -e $CONTAINER/ogm-api.vapid.json ]] || fail 'railway-load sent the push key: a rehearsal could notify people'

# A damaged upload is never put in place; an old API still answering, or an image that ignores the copy, is not success.
: > "$RELAY_LOG"
expect_fail "$scratch/out" env RELAY_CORRUPT=1 "$ogm_db" railway-load --out "$scratch/load1"
assert_grep 'Railway still has its old database' "$scratch/out"
assert_not_grep 'redeploy' "$RELAY_LOG"
expect_fail "$scratch/out" env UPTIME=99999 "$ogm_db" railway-load --out "$scratch/load2"
assert_grep 'did not come back within 3 s' "$scratch/out"
expect_fail "$scratch/out" env OLD_IMAGE=1 "$ogm_db" railway-load --out "$scratch/load3"
assert_grep 'did not take the copy' "$scratch/out"

# cutover: maintenance and the stop come first, and a failure says how to go back.
"$ogm_db" cutover --out "$scratch/cutover" > "$scratch/cut.out"
assert_eq on "$("$ogm_db" maintenance status)" 'cutover leaves maintenance on'
assert_grep '--user stop ogm-api.socket ogm-api-public.socket ogm-api.service' "$SYSTEMCTL_LOG"
assert_grep 'the Railway API runs on ogm-' "$scratch/cut.out"
assert_eq push-key "$(cat "$CONTAINER/ogm-api.vapid.json")" 'cutover brings the push key'
expect_fail "$scratch/out" env RELAY_CORRUPT=1 "$ogm_db" cutover --out "$scratch/cutover2"
assert_grep 'ogm-app-deploy rollback' "$scratch/out"

printf 'PASS db-tools\n'
