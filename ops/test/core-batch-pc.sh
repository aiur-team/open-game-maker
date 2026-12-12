#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
sender="$root/executor/core-batch-pc.sh"
receiver="$root/executor/core-batch-pc-receive.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/core-batch-pc-test.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/pc" "$tmp/trusted/ops/executor"
trusted="$tmp/trusted"
tree="$tmp/sender"

cat > "$trusted/ops/executor/core-batch-isolate.sh" <<'STUB'
#!/usr/bin/env bash
[[ $(git -C "$1" rev-parse HEAD) == "$TEST_HEAD" && $2 == "$TEST_BASE" ]] || exit 2
printf '%s\n' "$TEST_HEAD" >> "$TEST_CALLS"
exit "${TEST_RESULT:-0}"
STUB
chmod +x "$trusted/ops/executor/core-batch-isolate.sh"
git -C "$trusted" init -q --initial-branch main
git -C "$trusted" config user.name Fixture
git -C "$trusted" config user.email test@example.invalid
git -C "$trusted" add .
git -C "$trusted" commit -qm base
base=$(git -C "$trusted" rev-parse HEAD)

git clone -q "$trusted" "$tree"
git -C "$tree" config user.name Fixture
git -C "$tree" config user.email test@example.invalid
printf 'changed\n' > "$tree/changed"
git -C "$tree" add .
git -C "$tree" commit -qm change
head=$(git -C "$tree" rev-parse HEAD)

cat > "$tmp/bin/ssh" <<'STUB'
#!/usr/bin/env bash
while [[ $# -gt 0 ]]; do
  case "$1" in
    -o) shift 2 ;;
    -T) shift ;;
    --) shift; break ;;
    *) break ;;
  esac
done
if [[ $# != 4 || $1 != fixture || $2 != core-batch-pc-receive ]]; then
  printf 'unexpected ssh arguments: %s\n' "$*" >&2
  exit 2
fi
exec bash "$TEST_RECEIVER" "$3" "$4"
STUB
chmod +x "$tmp/bin/ssh"
export PATH="$tmp/bin:$PATH" CORE_BATCH_PC_HOST=fixture CORE_BATCH_CHECKOUT="$trusted"
export CORE_BATCH_PC_CI_DIR="$tmp/pc" TEST_RECEIVER="$receiver" TEST_BASE="$base"
export TEST_HEAD="$head" TEST_CALLS="$tmp/calls"

run() {
  local expected=$1 actual=0
  : > "$TEST_CALLS"
  bash "$sender" "$tree" "$base" > "$tmp/output" 2>&1 || actual=$?
  if [[ $actual != "$expected" ]]; then
    cat "$tmp/output" >&2
    printf 'expected exit %s, got %s\n' "$expected" "$actual" >&2
    return 1
  fi
}

run 0
grep -Fxq "$head" "$TEST_CALLS"
[[ $(git -C "$trusted" rev-parse HEAD) == "$base" ]]
[[ -z $(git -C "$trusted" status --porcelain) ]]

TEST_RESULT=1 run 1
grep -Fxq "$head" "$TEST_CALLS"
for lock in .run.lock .batch.lock .batchb.lock .batchc.lock; do
  (
    flock -n 7
    run 2
    [[ ! -s "$TEST_CALLS" ]]
    grep -q 'busy' "$tmp/output"
  ) 7>"$CORE_BATCH_PC_CI_DIR/$lock"
done

CORE_BATCH_PC_HOST='-invalid' run 2
[[ ! -s "$TEST_CALLS" ]]

git -C "$tree" checkout --quiet --detach "$base"
TEST_HEAD="$base" run 0
grep -Fxq "$base" "$TEST_CALLS"

actual=0
printf 'malformed bundle\n' | bash "$receiver" "$head" "$base" > "$tmp/output" 2>&1 || actual=$?
[[ $actual == 2 ]]
grep -q 'bundle' "$tmp/output"

# A newer main is fetched into the scratch checkout without changing trusted refs.
git clone -q --bare "$trusted" "$tmp/origin.git"
git -C "$trusted" remote add origin "$tmp/origin.git"
printf 'main advanced\n' > "$tree/advanced"
git -C "$tree" add .
git -C "$tree" commit -qm advance
base=$(git -C "$tree" rev-parse HEAD)
git -C "$tree" push -q "$tmp/origin.git" HEAD:refs/heads/main
printf 'new change\n' > "$tree/changed"
git -C "$tree" add .
git -C "$tree" commit -qm 'new change'
head=$(git -C "$tree" rev-parse HEAD)
TEST_BASE="$base" TEST_HEAD="$head" run 0
grep -Fxq "$head" "$TEST_CALLS"
[[ $(git -C "$trusted" rev-parse HEAD) == "$TEST_BASE" ]]
if git -C "$trusted" cat-file -e "$base^{commit}" 2>/dev/null; then
  printf 'trusted checkout received new objects\n' >&2
  exit 1
fi
echo 'core batch PC transport fixtures passed'
