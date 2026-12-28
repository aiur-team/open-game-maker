# Which version of a game is played: the one its players get (#3766).
sql() {
  python3 - "$db" "$1" << 'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as c: c.executescript(sys.argv[2])
PY
}
plays() {
  : > "$scratch/calls"
  "$check" --db "$db" --repo "$stack" --game ok > "$scratch/out"
  assert_eq "qa play-check g_ok $1 --out $stack/assets-local/review/app/play-check/$1" "$(cat "$scratch/calls")" "$2"
}
# A refused release leaves main on a version that no player of a public game gets.
sql "insert into releases values ('release_old', 'g_ok', 'build_old', 'snapshot_old');
  insert into override_snapshots values ('snapshot_old', 'g_ok', 'build_old');
  update games set published_release_id = 'release_old' where id = 'g_ok'"
plays build_old 'a public game is played in its live release, not in the refused version on main'

# The release pointer is authoritative when the artifact release gate is enabled.
cp "$scratch/env/api.env" "$scratch/original-api.env"
printf "OGM_ARTIFACT_RELEASE_GATE=false\n  OGM_ARTIFACT_RELEASE_GATE = 'true'  \n" >> "$scratch/env/api.env"
plays build_old 'the release sweep does not play the editor head or candidate'
mv "$scratch/original-api.env" "$scratch/env/api.env"

sql "update games set visibility = 'private' where id = 'g_ok'"
plays build_new "a private game is played in main's version, as its family gets it"
sql "update games set visibility = 'listed' where id = 'g_ok'"
for broken in "'game-failed-release:release_old', '1'" "'game-release-check:build_old', 'failed'"; do
  sql "insert into app_meta values ($broken)"
  plays build_new "a release that was found broken is not played ($broken)"
  sql 'delete from app_meta'
done
sql "update games set published_release_id = 'release_new' where id = 'g_ok'"
