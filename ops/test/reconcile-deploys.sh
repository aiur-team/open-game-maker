#!/usr/bin/env bash
# The deploy reconciler (#1594) publishes a game whose live build is behind open-games main, deletions and shared
# changes included, once per game, and gives up loudly (RECONCILE-STUCK, once) after repeated failures.
source "$(dirname "$0")/lib.sh"

root=$(cd "$(dirname "$0")/../.." && pwd)
script="$root/ops/executor/reconcile-deploys.py"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
real_git=$(command -v git)
export NODE_PATH=${NODE_PATH:-$root/packages/gm-cli/node_modules}
export HOME="$tmp/home" GIT_CONFIG_GLOBAL="$tmp/gitconfig" GIT_CONFIG_NOSYSTEM=1
g() { "$real_git" -c user.name=t -c user.email=t@example.invalid "$@"; }
commit() { GIT_COMMITTER_DATE='2020-01-01T00:00:00Z' g -C "$tmp/origin" commit -qm "$1"; g -C "$tmp/origin" rev-parse HEAD; }

g init -q -b main "$tmp/origin"
mkdir -p "$tmp/origin/games/a" "$tmp/origin/games/b"
printf '{}\n' >"$tmp/origin/package.json"
printf '{}\n' >"$tmp/origin/tsconfig.base.json"
printf '{}\n' | tee "$tmp/origin/games/a/package.json" >"$tmp/origin/games/b/package.json"
printf 'x\n' >"$tmp/origin/games/a/old.txt"
g -C "$tmp/origin" add -A
c1=$(commit base)
g clone -q "$tmp/origin" "$HOME/games/open-games"
g config --file "$GIT_CONFIG_GLOBAL" url."$tmp/origin".insteadOf https://github.com/its-everdred/open-games

# og-publish.sh stand-in: records the call and its ledger line like the real one (exit from $tmp/publish-exit). Every
# line ends at the same second, as fast publishes do: ledger order, not the sha, must pick the newest.
exec_dir="$tmp/exec"
mkdir -p "$exec_dir" "$HOME/.local/state/ogm"
ledger="$HOME/.local/state/ogm/publishes.ndjson"
cat >"$exec_dir/og-publish.sh" <<EOF
#!/usr/bin/env bash
sha=\$("$real_git" -C "$tmp/origin" rev-parse main); rc=\$(cat "$tmp/publish-exit" 2>/dev/null || echo 0)
echo "\$1" >>"$tmp/published"
printf '{"slug":"%s","sha":"%s","started":%s,"ended":%s,"exit":%s,"build_id":null}\n' "\$1" "\$sha" 100 100 "\$rc" >>"$ledger"
exit "\$rc"
EOF
chmod +x "$exec_dir/og-publish.sh"
printf '{"slug":"a","sha":"%s","started":1,"ended":2,"exit":0,"build_id":"b1"}\n{"slug":"b","sha":"%s","started":1,"ended":2,"exit":0,"build_id":"b2"}\n' "$c1" "$c1" >"$ledger"
export OGM_EXECUTOR="$exec_dir" OGM_RECONCILE_INBOX="$tmp/inbox"
# Each pass also runs merge-untested.py (tested in merge-untested.sh): a gh stand-in with no merged PRs keeps it quiet.
mkdir -p "$tmp/bin" && printf '#!/usr/bin/env bash\necho "[]"\n' >"$tmp/bin/gh" && chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH"
run() { rm -f "$tmp/published"; python3 "$script" "$@"; }

out=$(run)
assert_eq "" "$out" "nothing to do when every game is live at main"

# A deletion-only change to one game publishes that game only (#948 never published).
g -C "$tmp/origin" rm -q games/a/old.txt
c2=$(commit delete)
out=$(run)
assert_eq "RECONCILE publish a ${c1:0:9}->${c2:0:9}" "$out" "deletion-only change publishes its game"
assert_eq "a" "$(cat "$tmp/published")" "og-publish.sh ran for a"
out=$(run)
assert_eq "" "$out" "a fresh ledger line clears the game"

# A shared change publishes every game once.
printf '{"x":1}\n' >"$tmp/origin/tsconfig.base.json"
g -C "$tmp/origin" add -A
c3=$(commit shared)
out=$(run)
assert_eq "RECONCILE publish a ${c2:0:9}->${c3:0:9}
RECONCILE publish b ${c1:0:9}->${c3:0:9}" "$out" "shared change publishes every game"
assert_eq $'a\nb' "$(cat "$tmp/published")" "each game published once"

# --dry-run reports without publishing.
printf 'y\n' >"$tmp/origin/games/b/new.txt"
g -C "$tmp/origin" add -A
c4=$(commit b-change)
out=$(run --dry-run)
assert_eq "RECONCILE publish b ${c3:0:9}->${c4:0:9}" "$out" "dry run reports"
[[ ! -e "$tmp/published" ]] || fail "dry run must not publish"

# A running publish holds the game's lock: leave it alone.
exec 3>"$exec_dir/.og-publish-game-b.lock"
flock 3
out=$(run)
assert_eq "RECONCILE skip b a publish is running" "$out" "a held lock skips the game"
exec 3>&-

# A merge younger than the grace period is left to the merge script's own publish.
out=$(RECONCILE_GRACE_S=999999999 run)
assert_eq "RECONCILE skip b main is" "${out%% [0-9]* s old*}" "grace skips a fresh main"

# Repeated failures at the same main: three tries, then RECONCILE-STUCK once (inbox) and no more publishes.
echo 1 >"$tmp/publish-exit"
for _ in 1 2 3; do run >/dev/null; done
out=$(run)
assert_eq "RECONCILE-STUCK b 3 failed publishes at main ${c4:0:9}; last good ${c3:0:9}" "$out" "stuck after three failures"
[[ ! -e "$tmp/published" ]] || fail "a stuck game is not published again"
run >/dev/null
assert_eq 1 "$(grep -c 'RECONCILE-STUCK b' "$tmp/inbox")" "stuck is reported once per main"

# A new main retries the stuck game.
echo 0 >"$tmp/publish-exit"
printf 'z\n' >"$tmp/origin/games/b/new.txt"
g -C "$tmp/origin" add -A
c5=$(commit b-fix)
out=$(run)
assert_eq "RECONCILE publish b ${c3:0:9}->${c5:0:9}" "$out" "a new main retries"
# Once checks are enabled, a valid but stale publish ledger must never beat the real serving pointer.
real_node=$(command -v node)
cat > "$tmp/bin/node" <<EOF
#!/usr/bin/env bash
case "\$1" in
  */ogm-qa-release-check.ts) cat "$tmp/release-inventory.json" ;;
  *) exec "$real_node" "\$@" ;;
esac
EOF
chmod +x "$tmp/bin/node"
cat >"$tmp/release-inventory.json" <<EOF
{"enabled":true,"artifactReleaseGate":true,"live":[{"slug":"a","gitSha":"$c3"},{"slug":"b","gitSha":"$c3"}],"candidates":[],"rejected":[{"slug":"b","gitSha":"$c5"}]}
EOF
export OGM_ENV_DIR="$tmp/env"
mkdir -p "$OGM_ENV_DIR"
unset OGM_GAME_RELEASE_CHECK
printf 'OGM_GAME_RELEASE_CHECK=false\n  OGM_GAME_RELEASE_CHECK = "true" \n' > "$OGM_ENV_DIR/api.env"
assert_eq 'RECONCILE skip b release is staged, rejected or intentionally skipped at this game revision' \
  "$(run)" 'the final env assignment enables release inventory and holds the rejected commit'
sed -i 's/"rejected":\[{"slug":"b","gitSha":"[^"]*"}\]/"rejected":[]/' "$tmp/release-inventory.json"
assert_eq "RECONCILE publish b ${c3:0:9}->${c5:0:9}" \
  "$(OGM_GAME_RELEASE_CHECK=true run --dry-run)" 'the actual live SHA takes precedence over a success ledger entry'
echo "ok reconcile-deploys"
