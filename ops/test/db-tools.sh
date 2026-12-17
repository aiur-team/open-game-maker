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

# Cutover: fake Railway and systemctl CLIs record each call. Like the real Railway CLI (5.71), the fake takes --volume
# only before the `upload`/`download` subcommand; its download returns what was uploaded unless told to corrupt it.
mkdir -p "$scratch/bin"
cat > "$scratch/bin/railway" << 'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$RAILWAY_LOG"
[[ "$1 $2 $3" == 'volume files --volume' ]] || { printf "error: unexpected argument '%s'\n" "$3" >&2; exit 2; }
case "$5" in
  upload) cp -- "${@: -2:1}" "$RAILWAY_VOLUME" ;;
  download) cp -- "$RAILWAY_VOLUME" "${@: -1}"; [[ -z ${RAILWAY_CORRUPT:-} ]] || printf 'x' >> "${@: -1}" ;;
  *) exit 2 ;;
esac
FAKE
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "$SYSTEMCTL_LOG"\n' > "$scratch/bin/fake-systemctl"
chmod +x "$scratch/bin/railway" "$scratch/bin/fake-systemctl"
export PATH=$scratch/bin:$PATH RAILWAY_LOG=$scratch/railway.log RAILWAY_VOLUME=$scratch/volume.sqlite3
export OGM_SYSTEMCTL=$scratch/bin/fake-systemctl SYSTEMCTL_LOG=$scratch/systemctl.log
: > "$SYSTEMCTL_LOG"
: > "$RAILWAY_LOG"

before=$(cd "$OGM_DATA_DIR" && find . -print0 | LC_ALL=C sort -z | xargs -0 stat -c '%n %s %Y')
"$ogm_db" cutover --volume prod-data --dry-run > "$scratch/dry.out"
for n in 1 2 3 4 5; do assert_grep "[dry-run] step $n:" "$scratch/dry.out"; done
assert_grep 'railway volume files --volume prod-data upload --overwrite' "$scratch/dry.out"
assert_grep 'dry run: nothing was changed.' "$scratch/dry.out"
assert_grep 'Rollback:' "$scratch/dry.out"
assert_eq "$before" "$(cd "$OGM_DATA_DIR" && find . -print0 | LC_ALL=C sort -z | xargs -0 stat -c '%n %s %Y')" \
  'a dry run changed the data dir'
[[ ! -e $scratch/cutover ]] || fail 'a dry run wrote a snapshot'
[[ ! -s $RAILWAY_LOG ]] || fail 'a dry run called railway'
[[ ! -s $SYSTEMCTL_LOG ]] || fail 'a dry run stopped the API'

# Without a flag: maintenance on, the API stopped and a snapshot taken; Railway is not called.
"$ogm_db" cutover --volume prod-data --out "$scratch/cutover0" > "$scratch/snap-only.out"
assert_grep 'Steps 4 and 5 were not run' "$scratch/snap-only.out"
assert_eq on "$("$ogm_db" maintenance status)" 'snapshot-only cutover turns maintenance on'
assert_grep '--user stop ogm-api.socket ogm-api-public.socket ogm-api.service' "$SYSTEMCTL_LOG"
[[ -n $(find "$scratch/cutover0" -name 'ogm-*.sqlite3') ]] || fail 'snapshot-only cutover took no snapshot'
[[ ! -s $RAILWAY_LOG ]] || fail 'snapshot-only cutover called railway'
"$ogm_db" maintenance off > /dev/null

"$ogm_db" cutover --volume prod-data --out "$scratch/cutover" --upload > "$scratch/up.out"
assert_eq on "$("$ogm_db" maintenance status)" 'cutover leaves maintenance on'
assert_grep 'verified: the volume holds' "$scratch/up.out"
assert_grep 'volume files --volume prod-data upload --overwrite' "$RAILWAY_LOG"
assert_grep 'volume files --volume prod-data download /ogm.sqlite3' "$RAILWAY_LOG"
assert_eq 'known row' "$(sql "$RAILWAY_VOLUME" 'SELECT label FROM drill WHERE n = 1')"

"$ogm_db" maintenance off > /dev/null
expect_fail "$scratch/bad.out" env RAILWAY_CORRUPT=1 "$ogm_db" cutover --volume prod-data --out "$scratch/cutover2" --upload
assert_grep 'does not match the snapshot' "$scratch/bad.out"
assert_grep 'Rollback:' "$scratch/bad.out"

printf 'PASS db-tools\n'
