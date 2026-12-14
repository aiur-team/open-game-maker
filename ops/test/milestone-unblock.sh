#!/usr/bin/env bash
# A held ticket starts only when the game's owner (Kevin) reaches the milestone himself on a build that has the fixes.
# QA or agent wins, wins on older or unpublished builds, wins carried over by the save, and wins before the fixes
# closed must leave the hold in place (core #2225).
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/env" "$scratch/data"
printf 'OGM_DATA_DIR=%s\nOGM_QA_EMAILS=agent@example.test\n' "$scratch/data" > "$scratch/env/api.env"
db=$scratch/data/ogm.sqlite3
python3 - "$db" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.executescript('''
create table games (id text, slug text, owner_id text);
create table user (id text, email text);
create table qa_users (email text);
create table releases (id text, game_id text, seq integer, version text, build_id text, kind text, published_at text);
create table save_revisions (user_id text, game_id text, slot_id text, revision integer, build_id text, reason text,
  payload blob, created_at text);
insert into games values ('g1', 'goblin-cellar', 'u_owner'), ('g2', 'qa-owned', 'u_qa'), ('g3', 'agent-owned', 'u_agent');
insert into user values ('u_owner', 'owner@example.test'), ('u_qa', 'QA@example.test'), ('u_agent', 'Agent@example.test');
insert into qa_users values ('qa@example.test');
insert into releases values
  ('rel_old', 'g1', 1, '1.0.0', 'build_old', 'publish', '2026-12-01T00:00:00.000Z'),
  ('rel_new', 'g1', 2, '2.0.0', 'build_new', 'publish', '2026-12-05T00:00:00.000Z'),
  ('rel_back', 'g1', 3, '3.0.0', 'build_old', 'rollback', '2026-12-06T00:00:00.000Z'),
  ('rel_qa', 'g2', 1, '1.0.0', 'build_qa', 'publish', '2026-12-05T00:00:00.000Z'),
  ('rel_agent', 'g3', 1, '1.0.0', 'build_agent', 'publish', '2026-12-05T00:00:00.000Z');
''')
PY
# save <user> <game> <build> <result|none> [reason] [plain]: the next cloud save revision, gzip like the app sends.
save() {
  python3 - "$db" "$@" <<'PY'
import gzip, json, sqlite3, sys
db, user, game, build, result = sys.argv[1:6]
reason = sys.argv[6] if len(sys.argv) > 6 else 'interval'
payload = json.dumps({'saveSchemaVersion': 1, 'data': {'floor': 2, 'play': {'result': None if result == 'none' else result}}}).encode()
if len(sys.argv) < 8: payload = gzip.compress(payload)
c = sqlite3.connect(db)
rev = c.execute('select count(*) + 1 from save_revisions where user_id = ? and game_id = ?', (user, game)).fetchone()[0]
c.execute('insert into save_revisions values (?, ?, ?, ?, ?, ?, ?, ?)',
  (user, game, 'auto', rev, build, reason, payload, '2026-12-07T00:%02d:00.000Z' % rev)); c.commit()
PY
}
# The API keeps only a slot's last five revisions.
prune() { python3 - "$db" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
c.execute('delete from save_revisions where rowid not in (select rowid from save_revisions s where revision > (select max(revision) from save_revisions t where t.user_id = s.user_id and t.game_id = s.game_id) - 5)'); c.commit()
PY
}
fresh() { python3 -c "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute('delete from save_revisions'); c.commit()" "$db"; rm -f "$OGM_MILESTONE_STATE"; }
cat > "$scratch/gh" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$CALLS"
case "$1 $2" in
  'search issues') cat "$SEARCH" ;;
  'issue view') cat "$LIVE" ;;
  'api repos/'*) cat "$VIEW.${2##*/}" ;;
  'issue comment') [[ -z ${COMMENT_RC:-} ]] || exit "$COMMENT_RC" ;;
  'issue edit') : ;;
  *) exit 9 ;;
esac
SH
chmod +x "$scratch/gh"
export OGM_ENV_DIR=$scratch/env OGM_GH=$scratch/gh CALLS=$scratch/calls SEARCH=$scratch/search VIEW=$scratch/view \
  LIVE=$scratch/live OGM_MILESTONE_STATE=$scratch/state/milestone.json
marker='<!-- ogm-unblock-on: game=goblin-cellar save=play.result:won account=owner label=hold:kevin-review after=og#1525,og#1526 -->'
held='[{"name":"hold:kevin-review"}]'
ticket() { # ticket <marker> [labels json]
  python3 - "$1" "${2:-$held}" > "$SEARCH" <<'PY'
import json, sys
print(json.dumps([{'repository': {'nameWithOwner': 'its-everdred/open-games'}, 'number': 1532,
  'body': 'Trailer.\n' + sys.argv[1] + '\n', 'labels': json.loads(sys.argv[2])}]))
PY
}
issue() { printf '{"state":"%s","state_reason":%s,"closed_at":%s}\n' "$2" "$3" "$4" > "$VIEW.$1"; }
live() { printf '{"labels":%s,"comments":%s}\n' "$1" "$2" > "$LIVE"; }
run() { : > "$CALLS"; "$repo/ops/bin/ogm-milestone-unblock" "$@" > "$scratch/out" || { cat "$scratch/out" >&2; return 1; }; }
not_yet() { run; assert_grep "not yet ($1" "$scratch/out"; assert_not_grep 'issue edit' "$CALLS"; }

ticket "$marker"
issue 1525 closed '"completed"' '"2026-12-04T00:00:00Z"'
issue 1526 closed '"completed"' '"2026-12-03T00:00:00Z"'
live "$held" '[]'

# Someone else's win, and the owner still playing, leave the hold.
save u_agent g1 build_new none
save u_agent g1 build_new won
save u_owner g1 build_new none
not_yet 'no owner save with play.result=won'

# The owner wins on the release from before the fixes, then on an unpublished build.
fresh; save u_owner g1 build_old none; save u_owner g1 build_old won
not_yet 'owner milestone only on releases published before the fixes closed'
fresh; save u_owner g1 build_draft none; save u_owner g1 build_draft won
not_yet 'no owner save'

# A rollback republishes the old build after the fixes closed: still the old build.
fresh; save u_owner g1 build_old none; save u_owner g1 build_old won
ticket "${marker/after=og#1525,og#1526/after=og#1525}"
not_yet 'owner milestone only on releases published before the fixes closed'
ticket "$marker"

# The old win rides along in the save when the owner opens the fixed release, or through a migration: no new kill.
fresh; save u_owner g1 build_old none; save u_owner g1 build_old won
save u_owner g1 build_new won pause; save u_owner g1 build_new won migration
not_yet 'owner milestone only on releases published before the fixes closed'

# The fixed release is published before the second fix closed.
fresh; save u_owner g1 build_new none; save u_owner g1 build_new won
issue 1526 closed '"completed"' '"2026-12-06T00:00:00Z"'
not_yet 'owner milestone only on releases published before the fixes closed'
issue 1526 open null null
not_yet 'its-everdred/open-games#1526 is still open'
issue 1526 closed '"not_planned"' '"2026-12-03T00:00:00Z"'
not_yet 'its-everdred/open-games#1526 closed without a fix'
issue 1526 closed '"completed"' '"2026-12-03T00:00:00Z"'

# A real kill on the fixed release: the dry run only reports it.
run --dry-run
assert_grep 'would unblock' "$scratch/out"
assert_not_grep 'issue edit' "$CALLS"
assert_not_grep 'issue comment' "$CALLS"

# Five more saves on the victory screen prune the revision before the win; the state file still knows it.
for _ in 1 2 3 4 5; do save u_owner g1 build_new won; done
prune
[[ $(python3 -c "import sqlite3,sys; print(sqlite3.connect(sys.argv[1]).execute(\"select count(*) from save_revisions where user_id='u_owner' and payload is not null\").fetchone()[0])" "$db") == 5 ]] ||
  fail 'prune keeps five revisions'

# A failed comment leaves the hold on for the next run.
COMMENT_RC=1 run && fail 'a failed comment must fail the run'
assert_grep 'check failed' "$scratch/out"
assert_not_grep 'issue edit' "$CALLS"

run
assert_grep 'unblocked: Milestone recorded' "$scratch/out"
assert_grep 'on release 2.0.0 (rel_new, build build_new' "$scratch/out"
assert_grep 'issue comment 1532 -R its-everdred/open-games --body Milestone recorded' "$CALLS"
assert_grep 'issue edit 1532 -R its-everdred/open-games --remove-label hold:kevin-review' "$CALLS"

# Search still shows the label a minute later: the live issue says it is gone, so nothing is repeated.
live '[]' '[{"body":"Milestone recorded ... (ogm-milestone-unblock, core #2225)."}]'
run
assert_grep 'done (hold:kevin-review already off)' "$scratch/out"
assert_not_grep 'issue comment' "$CALLS"
# Label edit failed after the comment landed: retry lifts the hold without a second comment.
live "$held" '[{"body":"Milestone recorded ... (ogm-milestone-unblock, core #2225)."}]'
run
assert_not_grep 'issue comment' "$CALLS"
assert_grep 'issue edit 1532' "$CALLS"
ticket "$marker" '[]'
run
assert_eq 1 "$(wc -l < "$CALLS")" 'a lifted hold makes no further GitHub calls'

# min_release: the win on 2.0.0 is below 3.0.0's seq, and 4.0.0 does not exist.
ticket "${marker/after=og#1525,og#1526/min_release=3.0.0}"
not_yet 'no owner save'
ticket "${marker/after=og#1525,og#1526/min_release=4.0.0}"
not_yet 'release 4.0.0 not published yet'
ticket "${marker/after=og#1525,og#1526/min_release=2.0.0}"
run --dry-run
assert_grep 'would unblock' "$scratch/out"

# Games owned by a QA account (table or OGM_QA_EMAILS) never unblock.
save u_qa g2 build_qa none; save u_qa g2 build_qa won
ticket "${marker/goblin-cellar/qa-owned}"
not_yet 'game owner is a QA account'
save u_agent g3 build_agent none; save u_agent g3 build_agent won
ticket "${marker/goblin-cellar/agent-owned}"
not_yet 'game owner is a QA account'

ticket "${marker/account=owner/account=u_agent}"
run
assert_grep 'skipped (marker account must be owner)' "$scratch/out"

printf 'PASS milestone-unblock\n'
