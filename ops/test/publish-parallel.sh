#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
patch_dir=${OG_PUBLISH_PATCH_DIR:-"$root/ops/patches"}
tmp=$(mktemp -d "${TMPDIR:-/tmp}/publish-slots.XXXXXX")
pids=()
cleanup() { for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || :; done; rm -rf "$tmp"; }
trap cleanup EXIT
wait_file() { for _ in {1..400}; do [[ -e $1 ]] && return 0; sleep .05; done; echo "timed out waiting for $1" >&2; return 1; }
start() {
  local id=$1 game=$2
  mkfifo "$tmp/release-$id"
  bash -c 'D=$1 S=$2; . "$3"; touch "$D/started-$4"; read -r _ < "$D/release-$4"' _ "$tmp" "$game" "$patch_dir/og-publish-slots.sh" "$id" &
  pids+=("$!")
}
start a alpha
start b beta
wait_file "$tmp/started-a"
wait_file "$tmp/started-b"
start c gamma
start d alpha
sleep 1.2
[[ ! -e $tmp/started-c && ! -e $tmp/started-d ]]
printf 'go\n' > "$tmp/release-b"
wait_file "$tmp/started-c"
[[ ! -e $tmp/started-d ]]
printf 'go\n' > "$tmp/release-a"
wait_file "$tmp/started-d"
printf 'go\n' > "$tmp/release-c"
printf 'go\n' > "$tmp/release-d"
wait
pids=()
# A short second worker finishing before a long first worker must free the next slot.
. "$patch_dir/og-publish-parallel.sh"
mkfifo "$tmp/release-slow" "$tmp/release-fast"
og_publish_one() { touch "$tmp/started-$1"; case $1 in slow|fast) read -r _ < "$tmp/release-$1";; esac; touch "$tmp/done-$1"; }
og_publish_parallel slow fast next &
pids+=("$!")
wait_file "$tmp/started-slow"
wait_file "$tmp/started-fast"
printf 'go\n' > "$tmp/release-fast"
wait_file "$tmp/started-next"
[[ ! -e $tmp/done-slow ]]
printf 'go\n' > "$tmp/release-slow"
wait "${pids[0]}"
pids=()
[[ -e $tmp/done-next ]]
# wait -n can unset the completion variable when no child is waitable.
(
  og_publish_one() { [[ $1 != one ]] || return 7; }
  wait() {
    if [[ ${1:-} == -n ]]; then unset -v "$3"; return 127; fi
    builtin wait "$@"
  }
  og_publish_parallel one two three
) 2> "$tmp/failed-worker"
grep -q "worker failed for pid .* (exit 7)" "$tmp/failed-worker"
# The scope wrapper must enter the capped slice and preserve the child exit code.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/systemd-run" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$SCOPE_ARGS"
[[ ${SCOPE_FAIL:-0} == 0 ]] || exit 55
[[ $1 == --user && $2 == --scope && $3 == --slice=ogm-heavy.slice && $4 == --quiet && $5 == -- ]] || exit 56
shift 5
exec "$@"
STUB
cat > "$tmp/scope-wrapper" <<'STUB'
#!/usr/bin/env bash
S=$1
. "$SCOPE_SCRIPT"
printf '%s\n' "$OG_PUBLISH_HEAVY_SCOPE:$1" > "$SCOPE_RESULT"
[[ ${SCOPE_CHILD_MARKER:-0} != 1 ]] || echo "exit=7 og-publish $1"
exit 7
STUB
chmod +x "$tmp/bin/systemd-run" "$tmp/scope-wrapper"
export HS_ATTENTION="$tmp/attention" PATH="$tmp/bin:$PATH" SCOPE_SCRIPT="$patch_dir/og-publish-scope.sh" SCOPE_ARGS="$tmp/scope-args" SCOPE_RESULT="$tmp/scope-result"
rc=0
"$tmp/scope-wrapper" alpha > "$tmp/scope-output" || rc=$?
[[ $rc == 7 && $(cat "$SCOPE_RESULT") == 1:alpha ]]
grep -qx "exit=7 og-publish alpha" "$tmp/scope-output"
# og#1641: a publish that died before its own exit line is never dropped silently.
grep -q "og-publish alpha killed before it finished (rc 7)" "$tmp/attention"
grep -qx -- '--slice=ogm-heavy.slice' "$SCOPE_ARGS"
rc=0
SCOPE_CHILD_MARKER=1 "$tmp/scope-wrapper" alpha > "$tmp/scope-output" || rc=$?
[[ $rc == 7 && $(grep -c "^exit=7 og-publish alpha$" "$tmp/scope-output") == 1 ]]
[[ $(grep -c "killed before it finished" "$tmp/attention") == 1 ]]   # the child wrote its own exit line: no second alert
rm -f "$SCOPE_RESULT"
rc=0
SCOPE_FAIL=1 "$tmp/scope-wrapper" alpha > "$tmp/scope-output" || rc=$?
[[ $rc == 55 && ! -e $SCOPE_RESULT ]]
grep -qx "exit=55 og-publish alpha" "$tmp/scope-output"
# Apply the publisher hunk to a failing fixture and exercise the real scope wrapper.
mkdir -p "$tmp/publisher"
cat > "$tmp/publisher/og-publish.sh" <<'STUB'
#!/usr/bin/env bash
D=$(dirname "$0")
S=$1
exec 8>"$D/.og-publish.lock"; flock 8
r=1
echo "exit=$r og-publish $S"
STUB
sed '/^--- og-merge.sh/,$d' "$patch_dir/og-parallel-publish.patch" > "$tmp/publisher.patch"
patch -s -d "$tmp/publisher" -p0 < "$tmp/publisher.patch"
cp "$patch_dir/og-publish-scope.sh" "$tmp/publisher/"
printf '#!/usr/bin/env bash\n' > "$tmp/publisher/og-publish-slots.sh"
chmod +x "$tmp/publisher/og-publish.sh"
rc=0
"$tmp/publisher/og-publish.sh" alpha > "$tmp/publisher-output" || rc=$?
[[ $rc == 1 && $(grep -c '^exit=.* og-publish alpha$' "$tmp/publisher-output") == 1 ]]
grep -qx 'exit=1 og-publish alpha' "$tmp/publisher-output"
echo 'parallel publish tests passed'
