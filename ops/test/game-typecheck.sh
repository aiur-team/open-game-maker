#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
runner="$root/.github/scripts/game-typecheck.sh"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/ogm-game-typecheck-test.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT

core="$scratch/core checkout"
games="$scratch/open-games checkout"
mkdir -p "$core" "$games/scripts" "$scratch/bin"
git -C "$core" init -q --template=
git -C "$core" config user.name 'Game Typecheck Test'
git -C "$core" config user.email game-typecheck@example.invalid
git -C "$core" commit -qm base --allow-empty
git -C "$games" init -q --template=
git -C "$games" config user.name 'Game Typecheck Test'
git -C "$games" config user.email game-typecheck@example.invalid

for slug in goblin-cellar other-game; do
  mkdir -p "$games/games/$slug"
  printf '{"name":"%s","scripts":{"typecheck":"tsc --noEmit"}}\n' "$slug" > "$games/games/$slug/package.json"
done
mkdir -p "$games/games/non-package"
touch "$games/games/non-package/README.md"
cat > "$games/scripts/bump-core.sh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ $# == 2 && $1 == --vendor-only && $2 == "$TEST_CORE" && $PWD == "$TEST_GAMES" && $CI == false ]]
printf 'bump\n' >> "$TEST_CALLS"
if [[ ${TEST_FAILURE:-} == bump ]]; then
  echo 'private setup details'
  exit 9
fi
git -C "$2" rev-parse HEAD > "$TEST_PIN"
if [[ ${TEST_CACHED_VENDOR:-false} == false ]]; then
  mkdir -p "$2/node_modules" "$2/packages/gm-cli/dist"
  touch "$2/packages/gm-cli/dist/index.js"
fi
STUB
cat > "$games/scripts/core-use.sh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ $# == 2 && -f games/$1/package.json && $2 == "$TEST_CORE_SHA" && $CI == false ]]
[[ $(cat "$TEST_PIN") == "$TEST_CORE_SHA" ]]
printf 'pin %s\n' "$1" >> "$TEST_CALLS"
if [[ ${TEST_FAILURE:-} == pin ]]; then
  echo 'private setup details'
  echo 'private line mentioning ERR_PNPM_FAKE: private setup details'
  echo ' ERR_PNPM_WORKSPACE_PKG_NOT_FOUND  In games/goblin-cellar: "@gm/sdk@workspace:*" is in the dependencies'
  echo 'Error: Command failed: pnpm install --lockfile-only'
  for i in {3..11}; do
    echo "Error: fixture diagnostic $i"
  done
  exit 7
fi
printf '%s\n' "$2" > "games/$1/.fixture-pin"
STUB
chmod +x "$games/scripts/"*.sh
git -C "$games" add .
git -C "$games" commit -qm fixture

cat > "$scratch/bin/pnpm" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ $PWD == "$TEST_GAMES" && $(cat "$TEST_PIN") == "$TEST_CORE_SHA" ]]
if [[ ${1:-} == --dir && $2 == "$TEST_CORE" ]]; then
  shift 2
  case "$*" in
    'install --frozen-lockfile') printf 'install core\n' >> "$TEST_CALLS" ;;
    '--filter @ogm/gm-cli... --if-present run build') printf 'build cli\n' >> "$TEST_CALLS" ;;
    '--filter @ogm/gm-cli exec vitest run --reporter=default test/publish-open-games.test.ts')
      [[ $OGM_OPEN_GAMES_CHECKOUT == "$TEST_GAMES" ]]
      printf 'check publish privacy\n' >> "$TEST_CALLS"
      if [[ ${TEST_FAILURE:-} == privacy ]]; then
        echo 'redacted privacy report'
        exit 1
      fi
      ;;
    *) exit 2 ;;
  esac
  exit 0
fi
if [[ $* == 'install --frozen-lockfile' ]]; then
  printf 'install\n' >> "$TEST_CALLS"
  if [[ ${TEST_FAILURE:-} == install ]]; then
    echo 'private setup details'
    exit 8
  fi
  exit 0
fi
[[ $1 == --dir && $3 == run && $4 == typecheck && -f $2/package.json ]]
[[ $(cat "$2/.fixture-pin") == "$TEST_CORE_SHA" ]]
slug=${2##*/}
printf '%s\n' "$slug" >> "$TEST_CALLS"
if [[ ${TEST_FAILURE:-} == "$slug" ]]; then
  printf '%s\n' 'private game output' 'src/main.ts(17,3): error TS2322: Private symbol and source text' >&2
  exit 2
fi
STUB
chmod +x "$scratch/bin/pnpm"
export PATH="$scratch/bin:$PATH" TEST_CORE="$core" TEST_GAMES="$games"
export TEST_CALLS="$scratch/calls" TEST_PIN="$scratch/core-pin"
TEST_CORE_SHA=$(git -C "$core" rev-parse HEAD)
export TEST_CORE_SHA

run_check() {
  local expected=$1 failure=${2:-} cached=${3:-false} code=0
  : > "$TEST_CALLS"
  printf 'old pin\n' > "$TEST_PIN"
  rm -f -- "$games"/games/*/.fixture-pin "$core/packages/gm-cli/dist/index.js"
  CI=true GITHUB_ACTIONS=true TMPDIR="$scratch" TEST_FAILURE="$failure" TEST_CACHED_VENDOR="$cached" \
    bash "$runner" "$core" "$games" > "$scratch/output" 2>&1 || code=$?
  if [[ $expected == pass && $code != 0 || $expected == fail && $code == 0 ]]; then
    cat "$scratch/output" >&2
    printf 'expected %s, got exit %s\n' "$expected" "$code" >&2
    return 1
  fi
}

expected_calls=('check publish privacy' 'pin goblin-cellar' 'pin other-game' install goblin-cellar other-game)
run_check pass
diff -u <(printf '%s\n' bump "${expected_calls[@]}") "$TEST_CALLS"

run_check pass '' true
diff -u <(printf '%s\n' bump 'install core' 'build cli' "${expected_calls[@]}") "$TEST_CALLS"

run_check fail privacy
diff -u <(printf '%s\n' bump "${expected_calls[@]}") "$TEST_CALLS"
grep -Fq 'redacted privacy report' "$scratch/output"

run_check fail goblin-cellar
diff -u <(printf '%s\n' bump "${expected_calls[@]}") "$TEST_CALLS"
grep -Eq 'goblin-cellar.*src/main\.ts.*17.*TS2322' "$scratch/output"
if grep -Eqi 'private game output|private symbol|source text' "$scratch/output"; then
  echo 'game CI output revealed private compiler text' >&2
  exit 1
fi

for phase in bump pin install; do
  run_check fail "$phase"
  if grep -Fq 'private setup details' "$scratch/output"; then
    echo "unexpected output from failed $phase" >&2
    exit 1
  fi
  if [[ $phase == pin ]]; then
    diff -u <(
      printf '%s\n' ' ERR_PNPM_WORKSPACE_PKG_NOT_FOUND  In games/goblin-cellar: "@gm/sdk@workspace:*" is in the dependencies' \
        'Error: Command failed: pnpm install --lockfile-only'
      printf 'Error: fixture diagnostic %s\n' {3..10}
    ) <(grep -E 'ERR_PNPM_|^Error:' "$scratch/output")
  fi
  case $phase in
    bump) expected_calls=(bump) ;;
    pin) expected_calls=(bump 'check publish privacy' 'pin goblin-cellar') ;;
    install) expected_calls=(bump 'check publish privacy' 'pin goblin-cellar' 'pin other-game' install) ;;
  esac
  diff -u <(printf '%s\n' "${expected_calls[@]}") "$TEST_CALLS"
done

git -C "$games" rm -q games/goblin-cellar/package.json games/other-game/package.json
git -C "$games" commit -qm 'remove game manifests'
run_check fail
grep -Fq 'no game package manifests' "$scratch/output"
[[ ! -s $TEST_CALLS ]]

echo 'game typecheck fixtures passed'
