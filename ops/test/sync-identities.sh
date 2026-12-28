#!/usr/bin/env bash
# ogm-sync-identities posts to the local API's three pull routes with the internal token in a header read from stdin.
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
source "$test_dir/lib.sh"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/bin"
cat > "$scratch/bin/curl" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$SCRATCH/argv"
cat > "$SCRATCH/stdin"
[[ $* != *"${REFUSED:-none}"* ]] || exit 22
printf '{"changed":false}'
FAKE
chmod +x "$scratch/bin/curl"

out=$(SCRATCH=$scratch PATH=$scratch/bin:$PATH OGM_API_PORT=4123 OGM_INTERNAL_TOKEN=secret-token-123456 \
  "$repo/ops/bin/ogm-sync-identities")
assert_eq $'{"changed":false}\n{"changed":false}\n{"changed":false}' "$out" 'prints the API answers'
assert_grep 'http://127.0.0.1:4123/internal/sync/identities/pull' "$scratch/argv"
assert_grep 'http://127.0.0.1:4123/internal/sync/reports/pull' "$scratch/argv"
assert_grep 'http://127.0.0.1:4123/internal/sync/intake/pull' "$scratch/argv"
assert_grep '-X POST' "$scratch/argv"
assert_grep 'x-ogm-internal: secret-token-123456' "$scratch/stdin"
if grep -Fq 'secret-token' "$scratch/argv"; then fail 'token must not be on the command line'; fi
rm -- "$scratch/argv"
if SCRATCH=$scratch REFUSED=identities PATH=$scratch/bin:$PATH OGM_API_PORT=4123 OGM_INTERNAL_TOKEN=secret-token-123456 \
  "$repo/ops/bin/ogm-sync-identities" > /dev/null; then
  fail 'a refused pull must fail the unit'
fi
assert_grep 'internal/sync/reports/pull' "$scratch/argv"
if OGM_API_PORT=4123 OGM_INTERNAL_TOKEN='' "$repo/ops/bin/ogm-sync-identities" 2> /dev/null; then
  fail 'refuses to run without the internal token'
fi
printf 'sync identities tests passed\n'
