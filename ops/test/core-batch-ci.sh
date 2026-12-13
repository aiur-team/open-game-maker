#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
runner="$root/ops/executor/core-batch-ci.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/core-batch-ci-test.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
tree="$tmp/tree"
mkdir -p "$tmp/bin" "$tree/packages/pack-adapters/example"
git -C "$tree" init -q
git -C "$tree" config user.name 'Batch Test'
git -C "$tree" config user.email batch@example.invalid
printf '{"name":"ogm"}\n' > "$tree/package.json"
printf '{"name":"example"}\n' > "$tree/packages/pack-adapters/example/package.json"
printf 'packages:\n  - "packages/pack-adapters/*"\n' > "$tree/pnpm-workspace.yaml"
git -C "$tree" add .
git -C "$tree" commit -qm base
base=$(git -C "$tree" rev-parse HEAD)

cat > "$tmp/bin/pnpm" <<'STUB'
#!/usr/bin/env bash
[[ $PWD == "$TEST_TREE" && $CI == true ]] || exit 2
printf '%s\n' "$*" >> "$TEST_CALLS"
case "${TEST_FAIL:-}" in
  test)
    if [[ ${*: -1} == test ]]; then
      echo 'test assertion failed'
      exit 1
    fi
    ;;
  install)
    if [[ $1 == install ]]; then
      echo 'registry temporarily unavailable'
      exit 1
    fi
    ;;
  lockfile|offline)
    if [[ $1 == install ]]; then
      if [[ $TEST_FAIL == lockfile ]]; then
        echo 'ERR_PNPM_OUTDATED_LOCKFILE'
      else
        echo 'ERR_PNPM_NO_OFFLINE_TARBALL'
      fi
      exit 1
    fi
    ;;
  killed)
    if [[ ${*: -1} == test ]]; then
      echo 'worker terminated with SIGKILL'
      exit 1
    fi
    ;;
esac
STUB
chmod +x "$tmp/bin/pnpm"
export PATH="$tmp/bin:$PATH" TEST_TREE="$tree" TEST_CALLS="$tmp/calls"

run() {
  local expected=$1 actual=0
  shift
  : > "$TEST_CALLS"
  bash "$runner" "$tree" "$@" > "$tmp/output" 2>&1 || actual=$?
  if [[ $actual != "$expected" ]]; then
    cat "$tmp/output" >&2
    printf 'expected exit %s, got %s\n' "$expected" "$actual" >&2
    return 1
  fi
}

printf 'changed\n' > "$tree/packages/pack-adapters/example/index.ts"
git -C "$tree" add .
git -C "$tree" commit -qm package
run 0 "$base"
grep -Fxq 'install --frozen-lockfile' "$TEST_CALLS"
grep -F -- "--filter ...[$base]..." "$TEST_CALLS" | grep -q 'run build$'
for step in lint typecheck test; do
  grep -F -- "--filter ...[$base] " "$TEST_CALLS" | grep -q "run $step$"
done
CORE_BATCH_OFFLINE=1 CORE_BATCH_PNPM_STORE="$tmp/store" run 0 "$base"
grep -Fxq "install --frozen-lockfile --offline --store-dir $tmp/store --config.side-effects-cache-readonly=true" "$TEST_CALLS"
CORE_BATCH_OFFLINE=1 CORE_BATCH_PNPM_STORE='' run 2 "$base"
[[ ! -s "$TEST_CALLS" ]]

TEST_FAIL=test run 1 "$base"
grep -q 'test assertion failed' "$tmp/output"
TEST_FAIL=killed run 2 "$base"
grep -q 'SIGKILL' "$tmp/output"
TEST_FAIL=install run 2 "$base"
[[ $(wc -l < "$TEST_CALLS") == 1 ]]
TEST_FAIL=lockfile run 1 "$base"
grep -q 'core batch CI gate failed: install' "$tmp/output"
CORE_BATCH_OFFLINE=1 CORE_BATCH_PNPM_STORE="$tmp/store" TEST_FAIL=offline run 3 "$base"
[[ $(wc -l < "$TEST_CALLS") == 1 ]]

printf 'shared\n' > "$tree/tsconfig.base.json"
git -C "$tree" add .
git -C "$tree" commit -qm shared
run 0 "$base"
! grep -Fq "[$base]" "$TEST_CALLS"
grep -q 'run test$' "$TEST_CALLS"

git -C "$tree" switch -q --detach "$base"
git -C "$tree" rm -q packages/pack-adapters/example/package.json
git -C "$tree" commit -qm removed
run 0 "$base"
! grep -Fq "[$base]" "$TEST_CALLS"
grep -q 'run test$' "$TEST_CALLS"

git -C "$tree" switch -q --detach "$base"
mkdir "$tree/docs"
printf 'docs\n' > "$tree/docs/batch.md"
git -C "$tree" add .
git -C "$tree" commit -qm docs
run 0 "$base"
[[ ! -s "$TEST_CALLS" ]]

run 2 "$(git -C "$tree" rev-parse HEAD)0"
[[ ! -s "$TEST_CALLS" ]]

git -C "$tree" switch -q --detach "$base"
run 0 "$base"
grep -q 'run test$' "$TEST_CALLS"
echo 'core batch CI fixtures passed'
