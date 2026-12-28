#!/usr/bin/env bash
# ogm-prod-tunnel (#3723) with a fake ssh: only a port of this host's own loopback leads to prod's private port.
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
echo 'prod-tunnel: ok'
