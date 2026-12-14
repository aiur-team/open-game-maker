#!/usr/bin/env bash
# The stack rollback patch for the Executor's auto-update.sh (core #1659): a release whose services fail the
# post-deploy check must not stay live, the previous release must come back, and the bad sha must not be redeployed
# every pass (each try is a full build plus a restart of every service).
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/auto-update-rollback.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
export E=$scratch/executor STACK=$scratch/stack HOME=$scratch/home LOG=$scratch/log
mkdir -p "$E" "$STACK/ops/bin" "$scratch/bin" "$HOME"
echo "$E/attention.log" > "$E/.attention-file"
printf '#!/bin/bash\nexit 0\n' > "$E/prune-stale-dist.sh"
printf '#!/bin/bash\nexit 0\n' > "$E/qa-hook-once.sh"
printf '#!/bin/bash\nexit 0\n' > "$scratch/bin/pnpm"
# Model the user manager's socket state and failures without changing host services.
cat > "$scratch/bin/systemctl" <<'SCRIPT'
#!/bin/bash
printf 'systemctl %s\n' "$*" >> "$E/events"
case "$2" in
  show-environment) [[ ${FAIL_MANAGER:-0} != 1 ]] ;;
  is-active) [[ -f $E/$4.active ]] ;;
  is-enabled) [[ -f $E/$4.enabled ]] ;;
  show)
    [[ ${FAIL_MANAGER:-0} != 1 && ${FAIL_QUERY_SOCKET:-} != "$3" ]] || exit 1
    if [[ -f $E/$3.active || -f $E/$3.enabled || -f $E/$3.loaded ]]; then echo loaded; else echo not-found; fi ;;
  disable)
    [[ ${FAIL_SOCKET:-} != "$4" ]] || exit 1
    rm -f "$E/$4.active" "$E/$4.enabled" ;;
  *) exit 1 ;;
esac
SCRIPT
chmod +x "$scratch/bin/systemctl"
# Fake stack check: each run takes the next result from checks (0 green, 1 red).
cat > "$STACK/ops/bin/ogm-stack-check" <<'SCRIPT'
#!/bin/bash
r=$(head -n1 "$CHECKS"); sed -i 1d "$CHECKS"; exit "$r"
SCRIPT
chmod +x "$E/prune-stale-dist.sh" "$E/qa-hook-once.sh" "$scratch/bin/pnpm" "$STACK/ops/bin/ogm-stack-check"
export PATH="$scratch/bin:$PATH" CHECKS=$scratch/checks
# Fixture with the host file's shape at the patched lines: the patch has no context, so the line numbers must match.
{
  echo '#!/usr/bin/env bash'
  echo 'log() { echo "$*" >> "$LOG"; }'
  echo 'restart_services() { echo restart >> "$E/events"; }'
  echo 'git() { echo "git $*" >> "$E/events"; if [[ $* == *checkout* ]]; then if [[ ${TARGET_ACTIVATED:-0} == 1 ]]; then touch "$STACK/ops/api-socket-activation-v1"; else rm -f "$STACK/ops/api-socket-activation-v1"; fi; fi; }'
  for ((line = 5; line <= 99; line++)); do echo "# fixture line $line"; done
  echo 'update_ogm(){'
  echo '  local want=$WANT have=$HAVE'
  for ((line = 102; line <= 112; line++)); do echo "# fixture line $line"; done
  echo '  echo build >> "$E/events"'
  for ((line = 114; line <= 116; line++)); do echo "# fixture line $line"; done
  cat <<'LINE'
  "$E/prune-stale-dist.sh" "$STACK" >> "$LOG" 2>&1; restart_services; echo "$want" > "$E/.stack-deployed"; log "ogm: services on ${want:0:9}"; ("$E/qa-hook-once.sh" "$have" "$want" "$(cat "$E/.attention-file" 2>/dev/null || echo "$E/attention.log")" >> "$E/qa-review-hook.log" 2>&1) &   # review API changes ship as service restarts, not web deploys (#880, 2026-11-18)
LINE
  echo '}'
  echo 'update_ogm'
} > "$scratch/auto-update.sh"
patch --batch --fuzz=0 -d "$scratch" -p0 < "$root/ops/patches/ogm-auto-update-stack-rollback.patch" > /dev/null
# The incremental patch applies to a host with the existing rollback patch installed.
if [[ -f $root/ops/patches/ogm-auto-update-api-socket-rollback.patch ]]; then
  patch --batch --fuzz=0 -d "$scratch" -p0 < "$root/ops/patches/ogm-auto-update-api-socket-rollback.patch"
fi
bash -n "$scratch/auto-update.sh"
export HAVE=old WANT=new
run() { rm -f "$E/events"; bash "$scratch/auto-update.sh"; }

# Green check: the new release is recorded, nothing is rolled back.
echo 0 > "$CHECKS"
run
[[ $(cat "$E/.stack-deployed") == new && ! -e "$E/.stack-bad" ]]
[[ $(grep -c restart "$E/events") == 1 ]]
if grep -q checkout "$E/events"; then exit 1; fi

# Red check: back to the previous sha, services restarted on it, the bad sha remembered, the Executor told.
rm -f "$E/.stack-deployed"; printf '1\n0\n' > "$CHECKS"
run
[[ ! -e "$E/.stack-deployed" && $(cat "$E/.stack-bad") == new ]]
grep -q "git -C $STACK checkout -q --detach old" "$E/events"
[[ $(grep -c restart "$E/events") == 2 ]]
grep -q 'stack: new failed its post-deploy check; services rolled back to old' "$E/attention.log"
if grep -q P0 "$E/attention.log"; then exit 1; fi
[[ ! -s "$CHECKS" ]]

# The next pass on the same main sha does nothing: no build, no restart.
run
[[ ! -e "$E/events" ]]

# A new main sha deploys again.
export WANT=newer; echo 0 > "$CHECKS"
run
[[ $(cat "$E/.stack-deployed") == newer ]]
grep -q build "$E/events"

# A rollback whose own check fails is a P0 line.
export WANT=bad HAVE=newer; printf '1\n1\n' > "$CHECKS"; : > "$E/attention.log"
run || true
grep -q 'stack: P0 bad failed its post-deploy check and the rollback to newer failed too' "$E/attention.log"

# A legacy rollback releases both sockets before starting the old API, allowing it to bind its own ports.
export WANT=socket-bad HAVE=legacy
: > "$E/attention.log"
touch "$E/ogm-api.socket.active" "$E/ogm-api-public.socket.active"
printf '1\n0\n' > "$CHECKS"
run
[[ ! -e $E/ogm-api.socket.active && ! -e $E/ogm-api-public.socket.active ]] || { echo 'legacy rollback left a socket active' >&2; exit 1; }
python3 - "$E/events" <<'PYTEST'
import sys
lines = open(sys.argv[1]).read().splitlines()
restart = [i for i, line in enumerate(lines) if line == 'restart']
assert len(restart) == 2
for socket in ('ogm-api.socket', 'ogm-api-public.socket'):
    assert restart[0] < lines.index('systemctl --user disable --now ' + socket) < restart[1]
PYTEST

# A socket enabled for boot but inactive now must also be disabled.
export WANT=enabled-bad HAVE=legacy TARGET_ACTIVATED=0
touch "$E/ogm-api.socket.enabled" "$E/ogm-api-public.socket.enabled"
printf '1\n0\n' > "$CHECKS"
run
[[ ! -e $E/ogm-api.socket.enabled && ! -e $E/ogm-api-public.socket.enabled ]]

# A compatible release keeps the sockets open and retains the gap-free behavior.
export WANT=compatible-bad HAVE=compatible TARGET_ACTIVATED=1
: > "$E/attention.log"
touch "$E/ogm-api.socket.active" "$E/ogm-api-public.socket.active"
printf '1\n0\n' > "$CHECKS"
run
[[ -e $E/ogm-api.socket.active && -e $E/ogm-api-public.socket.active ]]
if grep -q 'systemctl --user disable' "$E/events"; then exit 1; fi

# If a socket cannot be released, do not start a legacy process that cannot bind.
export WANT=disable-bad HAVE=legacy TARGET_ACTIVATED=0 FAIL_SOCKET=ogm-api.socket
: > "$E/attention.log"
printf '1\n0\n' > "$CHECKS"
run || true
[[ $(grep -c '^restart$' "$E/events") == 1 ]]
grep -q 'stack: P0' "$E/attention.log"
unset FAIL_SOCKET

# An unavailable user manager is also a failed rollback, not a silent bind conflict.
export WANT=manager-bad FAIL_MANAGER=1
: > "$E/attention.log"
printf '1\n0\n' > "$CHECKS"
run || true
[[ $(grep -c '^restart$' "$E/events") == 1 ]]
grep -q 'stack: P0' "$E/attention.log"
unset FAIL_MANAGER

# A failed individual socket query must also prevent the legacy restart.
export WANT=query-bad FAIL_QUERY_SOCKET=ogm-api.socket
: > "$E/attention.log"
printf '1\n0\n' > "$CHECKS"
run || true
[[ $(grep -c '^restart$' "$E/events") == 1 ]]
grep -q 'stack: P0' "$E/attention.log"
unset FAIL_QUERY_SOCKET

echo 'auto-update-stack-rollback: ok'
