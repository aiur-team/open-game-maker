#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
source "$root/ops/test/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"

git init -q -b main
git config user.name 'CI test'
git config user.email 'ci-test@example.invalid'
mkdir -p apps/web/tools
printf '{}\n' > apps/web/tools/ui-lint-baseline.json
git add apps
git commit -qm root
root_sha=$(git rev-parse HEAD)
git commit -qm checked --allow-empty
checked=$(git rev-parse HEAD)

mkdir -p services/voice-host
printf 'voice change\n' > services/voice-host/example.ex
mkdir -p apps/web/src
printf '.example { color: #123456; }\n' > apps/web/src/example.css
printf '{"apps/web/src/example.css":{"raw-colour":1}}\n' > apps/web/tools/ui-lint-baseline.json
git add apps services
git commit -qm 'push whose pending run was dropped'
discarded=$(git rev-parse HEAD)
git commit -qm 'unrelated replacement push' --allow-empty
tip=$(git rev-parse HEAD)

other=$(git commit-tree "$checked^{tree}" -p "$checked" -m 'outside main history')

mkdir bin
cat > bin/gh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ "$1" == api && "$2" == --paginate && "$3" == --jq && "$4" == '.workflow_runs[].head_sha' ]]
[[ "$5" == 'repos/example/project/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=100' ]]
[[ "${CI_TEST_API_FAIL:-}" != true ]] || exit 1
printf '%s\n' "$CI_TEST_SUCCESSFUL_HEADS"
EOF
chmod +x bin/gh
export PATH="$scratch/bin:$PATH"
export GITHUB_REPOSITORY=example/project
export CI_TEST_SUCCESSFUL_HEADS

CI_TEST_SUCCESSFUL_HEADS=$(printf '%s\n' "$tip" "$other" "$root_sha" "$checked")
base=$(bash "$root/.github/scripts/main-ci-base.sh" "$tip")
assert_eq "$checked" "$base" 'a replacement push must cover changes since the last successful main run'
git diff --quiet "$discarded" "$tip" -- services/voice-host/ || fail 'replacement push unexpectedly touches voice'
if git diff --quiet "$base" "$tip" -- services/voice-host/; then
  fail 'the cancelled push is missing from the voice path comparison'
fi
node "$root/apps/web/tools/ui-lint.mjs" --root "$scratch" --base "$discarded" >stdout
if node "$root/apps/web/tools/ui-lint.mjs" --root "$scratch" --base "$base" >stdout 2>stderr; then
  fail 'the UI gate missed a baseline increase from the cancelled push'
fi
assert_grep 'the baseline may only shrink' stderr

CI_TEST_SUCCESSFUL_HEADS="$other"
base=$(bash "$root/.github/scripts/main-ci-base.sh" "$tip" 2>stderr)
assert_eq '' "$base" 'without a checked ancestor, an empty base must select full voice validation'
assert_grep 'No successful main CI run found' stderr

if base=$(CI_TEST_API_FAIL=true bash "$root/.github/scripts/main-ci-base.sh" "$tip" 2>stderr); then
  fail 'an API failure must be distinguishable from a successful lookup with no checked ancestor'
fi
assert_eq '' "$base" 'an API failure must also select full voice validation'
assert_grep 'Could not list successful main CI runs' stderr

runtime=packages/handheld-runtime
mkdir -p "$runtime/perf"
printf '# runtime\n' > "$runtime/CMakeLists.txt"
git add "$runtime"
git commit -qm 'add runtime'
runtime_start=$(git rev-parse HEAD)

printf '{}\n' > "$runtime/perf/budgets.json"
git add "$runtime"
git commit -qm 'introduce the performance gate'
handheld_base="$root/.github/scripts/handheld-ci-base.sh"
assert_eq "$runtime_start" "$(bash "$handheld_base" "$checked" "$runtime_start" '')" \
  'the first gate run should compare with the pre-gate push predecessor'

git commit -qm 'successful runtime check' --allow-empty
runtime_checked=$(git rev-parse HEAD)
printf '# regression\n' >> "$runtime/CMakeLists.txt"
git commit -qam 'runtime change in a superseded push'
runtime_discarded=$(git rev-parse HEAD)
git commit -qm 'unrelated replacement push' --allow-empty

assert_eq "$runtime_checked" "$(bash "$handheld_base" "$runtime_checked" "$runtime_discarded" '')" \
  'use the latest checked commit when it has the performance gate'
for earlier_base in "$checked" "$runtime_start" ''; do
  assert_eq "$runtime_start" "$(bash "$handheld_base" "$earlier_base" "$runtime_discarded" '')" \
    'when no checked gate revision is available, compare with the runtime before the gate was introduced'
done
if bash "$handheld_base" '' "$runtime_discarded" true >stdout 2>stderr; then
  fail 'an API failure must not baseline the runtime change against the superseded push'
fi
assert_grep 'Cannot select a checked handheld performance base' stderr
