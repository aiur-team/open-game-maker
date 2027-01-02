#!/usr/bin/env bash
# ogm-prod-tunnel (#3723) with a fake ssh: only a port of this host's own loopback leads to prod's private port, and a
# connection that stays up but passes nothing ends, so the unit opens a new one (#4894).
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=lib.sh
source "$test_dir/lib.sh"
tunnel=$test_dir/../bin/ogm-prod-tunnel
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/bin" "$scratch/env"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$@" > "%s/argv"\n' "$scratch" > "$scratch/bin/ssh"
chmod +x "$scratch/bin/ssh"
export PATH=$scratch/bin:$PATH OGM_ENV_DIR=$scratch/env OGM_RAILWAY_SSH_KEY=$scratch/key

set +e
"$tunnel" > "$scratch/out" 2>&1
code=$?
set -e
assert_eq 1 "$code" 'no address of the API exits 1'
assert_grep 'set OGM_RAILWAY_API_ORIGIN' "$scratch/out"
[[ ! -e $scratch/argv ]] || fail 'ssh ran without an address'

printf 'OGM_RAILWAY_API_ORIGIN=https://api.up.example\n' > "$scratch/env/railway.env"
"$tunnel"
assert_eq '127.0.0.1:14300:127.0.0.1:4300' "$(grep -A1 -Fx -- '-L' "$scratch/argv" | tail -n 1)" 'the forwarded port'
assert_eq 'api.up.example@ssh.railway.com' "$(tail -n 1 "$scratch/argv")" 'the relay'
grep -Fxq -- '-N' "$scratch/argv" || fail 'the tunnel must not run a command'

# From here on ssh stays up, and each check takes the next line of `answers`: 1 came through, 0 did not.
export SCRATCH=$scratch
printf '#!/usr/bin/env bash\necho $$ > "$SCRATCH/ssh.pid"\nexec sleep 60\n' > "$scratch/bin/ssh"
printf '#!/usr/bin/env bash\necho "$*" >> "$SCRATCH/asked"\n[[ $(sed -n "$(wc -l < "$SCRATCH/asked")p" "$SCRATCH/answers") == 1 ]]\n' \
  > "$scratch/bin/curl"
chmod +x "$scratch/bin/curl"
gone() { # the process may need a moment to go
  local pid=$1
  for _ in {1..50}; do
    kill -0 "$pid" 2> /dev/null || return 0
    sleep 0.1
  done
  return 1
}
# Two misses in a row don't end it, and the count starts again after an answer; the third in a row does.
printf '%s\n' 1 0 1 0 0 1 0 0 0 1 > "$scratch/answers"
code=0
OGM_PROD_TUNNEL_CHECK_SECONDS=0.05 timeout 20 "$tunnel" > "$scratch/out" 2>&1 || code=$?
assert_eq 1 "$code" 'a tunnel that passes nothing ends with a failure, so that the unit starts it again'
assert_eq 9 "$(wc -l < "$scratch/asked" | tr -d ' ')" 'it ends at the third miss in a row and not before'
assert_grep 'http://127.0.0.1:14300/healthz' "$scratch/asked"
assert_grep 'passes nothing' "$scratch/out"
gone "$(cat "$scratch/ssh.pid")" || fail 'the dead connection still runs'

# Stopping the unit ends ssh too.
: > "$scratch/ssh.pid"
OGM_PROD_TUNNEL_CHECK_SECONDS=60 "$tunnel" > "$scratch/out" 2>&1 &
running=$!
for _ in {1..50}; do
  [[ -s $scratch/ssh.pid ]] && break
  sleep 0.1
done
kill "$running"
gone "$(cat "$scratch/ssh.pid")" || fail 'ssh outlives the tunnel'

# When ssh ends by itself, so does the tunnel, at once and with the same exit code.
printf '#!/usr/bin/env bash\nexit 255\n' > "$scratch/bin/ssh"
code=0
OGM_PROD_TUNNEL_CHECK_SECONDS=60 timeout 10 "$tunnel" > "$scratch/out" 2>&1 || code=$?
assert_eq 255 "$code" 'the exit code of ssh'
echo 'prod-tunnel: ok'
