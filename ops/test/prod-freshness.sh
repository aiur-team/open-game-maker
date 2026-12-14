#!/usr/bin/env bash
# prod-freshness reads its own main ref, so a PR head fetched into the shared checkout can't fake "main" (#1590).
source "$(dirname "$0")/lib.sh"

script="$(cd "$(dirname "$0")/../executor/meta" && pwd)/prod-freshness.py"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
real_git=$(command -v git)
export HOME="$tmp/home" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
g() { "$real_git" -c user.name=t -c user.email=t@example.invalid "$@"; }

g init -q -b main "$tmp/origin"
mkdir -p "$tmp/origin/games/a"
echo '{}' >"$tmp/origin/games/a/package.json"
g -C "$tmp/origin" add -A
GIT_COMMITTER_DATE='2020-01-01T00:00:00Z' g -C "$tmp/origin" commit -qm main
echo '{"v":2}' >"$tmp/origin/games/a/package.json"
GIT_COMMITTER_DATE='2030-06-01T00:00:00Z' g -C "$tmp/origin" commit -qam pr
g -C "$tmp/origin" update-ref refs/heads/pr HEAD
g -C "$tmp/origin" update-ref refs/heads/main HEAD~1
g clone -q "$tmp/origin" "$HOME/games/open-games"
g -C "$HOME/games/open-games" config url."$tmp/origin".insteadOf https://github.com/its-everdred/open-games

# Simulate og-local-ci fetching a PR head into the same checkout right after the script's own fetch.
mkdir -p "$tmp/bin"
cat >"$tmp/bin/git" <<EOF
#!/usr/bin/env bash
"$real_git" "\$@"; rc=\$?
if [[ " \$* " == *" fetch "* ]]; then "$real_git" -C "$HOME/games/open-games" fetch -q origin pr; fi
exit \$rc
EOF
chmod +x "$tmp/bin/git"

# Main also adds game b; the worktree stays on the older commit, so only the fetched ref lists it.
mkdir -p "$tmp/origin/games/b" && echo '{}' >"$tmp/origin/games/b/package.json"
g -C "$tmp/origin" read-tree main
g -C "$tmp/origin" add games/b/package.json
tree=$(g -C "$tmp/origin" write-tree)
GIT_COMMITTER_DATE='2020-01-02T00:00:00Z' g -C "$tmp/origin" update-ref refs/heads/main \
  "$(GIT_COMMITTER_DATE='2020-01-02T00:00:00Z' g -C "$tmp/origin" commit-tree "$tree" -p main -m b)"

rc=0
out=$(PATH="$tmp/bin:$PATH" python3 "$script") || rc=$?
assert_eq 1 "$rc" "stale games must exit 1"
assert_eq "P0 a: main 01-01 00:00Z, last good publish never, failed since 0
P0 b: main 01-02 00:00Z, last good publish never, failed since 0" "$out" "freshness must read main, not the PR head or the worktree"
assert_eq "$(g -C "$tmp/origin" rev-parse main)" "$(g -C "$HOME/games/open-games" rev-parse refs/remotes/prod-freshness/main)" "own main ref"
# The publish ledger (core #1593): a newer exit=0 line clears a stale game; a failure after it is counted.
mkdir -p "$HOME/.local/state/ogm"
cat >"$HOME/.local/state/ogm/publishes.ndjson" <<'EOF'
{"slug":"a","sha":"x","started":1577836900,"ended":1577837000,"exit":1,"build_id":null}
{"slug":"a","sha":"y","started":1577840000,"ended":1577840400,"exit":0,"build_id":"build_1"}
not json, a torn line
{"slug":"b","sha":"y","started":1577840000,"ended":1577840400,"exit":1,"build_id":null}
EOF
expected="ok a: main 01-01 00:00Z, last good publish 01-01 01:00Z, failed since 0
P0 b: main 01-02 00:00Z, last good publish never, failed since 1"
rc=0
out=$(python3 "$script") || rc=$?
assert_eq 1 "$rc" "b is still stale"
assert_eq "$expected" "$out" "freshness must read the ledger"
# Log files no longer count: a late append to an old og-merge log (whose mtime moved the date before) changes nothing.
logdir="$HOME/.aiur/repo/its-everdred/open-game-maker-2000/executor"
mkdir -p "$logdir" && echo "exit=0 og-publish b" >>"$logdir/og-merge-1.log"
rc=0
out=$(python3 "$script") || rc=$?
assert_eq "$expected" "$out" "a log append must not change freshness"
rm -f "$HOME/.local/state/ogm/publishes.ndjson"

# A failed fetch must not fall through to a stale or missing ref and report every game ok.
g -C "$HOME/games/open-games" config --remove-section url."$tmp/origin"
g -C "$HOME/games/open-games" config url."$tmp/missing".insteadOf https://github.com/its-everdred/open-games
g -C "$HOME/games/open-games" update-ref -d refs/remotes/prod-freshness/main
rc=0
out=$(python3 "$script" 2>&1) || rc=$?
[[ $rc -ne 0 ]] || fail "fetch failure must exit non-zero"
[[ "$out" == *"P0 prod-freshness: fetch of open-games main failed"* ]] || fail "fetch failure must say so: $out"
echo "ok prod-freshness"
