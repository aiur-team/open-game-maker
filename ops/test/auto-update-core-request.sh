#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/core-request.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
export E="$scratch/executor" STACK="$scratch/stack" LOG="$scratch/log" TEST_HOME="$scratch/home" OG_FIXTURE="$scratch/open-games"
mkdir -p "$E" "$STACK" "$TEST_HOME" "$OG_FIXTURE/scripts" "$OG_FIXTURE/vendor/core"
cp "$root/ops/test/fixtures/core-bump/auto-update.sh" "$scratch/auto-update.sh"
patch --batch --fuzz=0 "$scratch/auto-update.sh" < "$root/ops/patches/ogm-auto-update-core-request.patch"
sed -i "s|/fixture/open-games|$OG_FIXTURE|g; s|/fixture/executor|$E|g; s|\$HOME/.cache|$TEST_HOME/.cache|g" "$scratch/auto-update.sh"
bash -n "$scratch/auto-update.sh"
export OLD=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa NEW=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
cat > "$OG_FIXTURE/scripts/bump-core.sh" <<'SCRIPT'
#!/usr/bin/env bash
printf '{"core":{"sha":"%s"}}\n' "$1" > vendor/core.json
printf tarball > vendor/core/example.tgz
printf 'sha512-%s\n' "$(openssl dgst -sha512 -binary vendor/core/example.tgz | base64 -w0)" > pnpm-lock.yaml
printf 'build\n' >> "$E/actions"
SCRIPT
chmod +x "$OG_FIXTURE/scripts/bump-core.sh"
cat > "$scratch/run.sh" <<'SCRIPT'
#!/usr/bin/env bash
set -uo pipefail
GH=() DRY=0
log() { printf '%s\n' "$*" >> "$LOG"; }
git() {
  case " $* " in
    *' rev-parse '*) printf '%s\n' "$NEW";;
    *' show refs/remotes/bump-base/main:vendor/core.json '*)
      node -e 'const names = ["@gm/sdk", "@gm/pack-kaykit", "@gm/pack-smallscaleint", ..."aiur-client asset-cards asset-measure asset-previews blob-store config contracts design-log game-repo-template gm-cli gm-verify iframe-bridge".split(" ").map(x => "@ogm/" + x)]; if (process.env.EXTRA_PACKAGE) names.push("@ogm/new-package"); console.log(JSON.stringify({core: {sha: process.env.PIN || process.env.OLD, packages: Object.fromEntries(names.map(x => [x, {}]))}}));';;
    *' show '*'/package.json '*)
      path=${*: -1}; path=${path#*:}; path=${path%/package.json}; name=${path##*/}
      case "$path" in packages/sdk) name=@gm/sdk;; packages/pack-adapters/*) name=@gm/pack-$name;; *) name=@ogm/$name;; esac
      if [[ "${MOVED_PACKAGE:-0}" == 1 && "$path" == packages/sdk ]]; then return 1; fi
      printf '{"name": "%s"}\n' "$name";;
    *' show HEAD:vendor/core.json '*) printf '{"sha":"%s"}\n' "$OLD";;
    *' diff --quiet '*) printf '%s\n' "$*" >> "$E/diffs"; if [[ "$*" == *' packages/aiur-client '* || "$*" == *' -- packages '* ]]; then return "${DIFF_STATUS:-1}"; else return 1; fi;;
    *' push '*) printf 'push\n' >> "$E/actions";;
    *' fetch '*) printf 'fetch\n' >> "$E/actions";;
    *' commit '*) printf 'commit\n' >> "$E/actions";;
    *) return 0;;
  esac
}
gh() {
  printf 'gh\n' >> "$E/actions"
  case "$*" in
    *'number,state,mergeable'*) if [[ "${OPEN_PR:-0}" == 1 ]]; then printf '123 %s\n' "${MERGEABLE:-MERGEABLE}"; fi;;
    *'number,state'*) printf '123\n';;
    *'state,mergeCommit'*) [[ "${PR_STATE:-OPEN}" == MERGED ]] && printf '%s\n' "$OLD";;
    *'--json state'*) printf 'OPEN\n';;
    api*) printf '{\"sha\": \"%s\"}' "${BRANCH_PIN:-$NEW}" | base64 -w0;;
  esac
}
flock() { if [[ "${LOCK_HELD:-0}" == 1 ]]; then return 1; fi; command flock "$@"; }
pnpm() { return 0; }
setsid() { printf 'merge\n' >> "$E/actions"; }
export -f git gh pnpm setsid
source "$1"
exec 7>"$E/checkout.lock"
_bump_open_games || :
SCRIPT
# No request makes no external calls, even when the core checkout has moved.
bash "$scratch/run.sh" "$scratch/auto-update.sh"
[[ ! -e "$E/actions" ]]
cp "$root/ops/patches/core-bump-request.sh" "$E/core-bump-request.sh"
"$E/core-bump-request.sh" 1873 "$NEW"
cp "$E/.core-bump-request" "$scratch/request-original"
if "$E/core-bump-request.sh" 999 "$NEW"; then exit 1; fi
cmp "$scratch/request-original" "$E/.core-bump-request"
export DIFF_STATUS=0
bash "$scratch/run.sh" "$scratch/auto-update.sh"
grep -q 'no vendored package changes; bump skipped' "$LOG"
[[ ! -e "$E/actions" ]] || ! grep -Eq '^(build|push|merge)$' "$E/actions"
export DIFF_STATUS=1
bash "$scratch/run.sh" "$scratch/auto-update.sh"
# The merge launcher runs in a child of the worker and may outlive it briefly.
for _ in {1..50}; do
  grep -q '^merge$' "$E/actions" && break
  sleep 0.1
done
[[ $(grep -c '^merge$' "$E/actions") == 1 ]]
[[ $(grep -c '^build$' "$E/actions") == 1 ]]
[[ $(grep -c '^push$' "$E/actions") == 1 ]]
[[ -e "$E/.core-bump-request" ]]
# A same-pin red PR takes the existing retry path without rebuilding.
printf '#!/usr/bin/env bash\nprintf "rerun\\n" >> "$E/actions"\n' > "$E/bump-rerun.sh"
chmod +x "$E/bump-rerun.sh"
export OPEN_PR=1
bash "$scratch/run.sh" "$scratch/auto-update.sh"
[[ $(grep -c '^rerun$' "$E/actions") == 1 ]]
# A different open bump waits while the merge lock is held.
export LOCK_HELD=1 BRANCH_PIN="$OLD"
bash "$scratch/run.sh" "$scratch/auto-update.sh"
[[ $(grep -c '^push$' "$E/actions") == 1 ]]
grep -q 'in flight; bump to .* deferred' "$LOG"
unset LOCK_HELD BRANCH_PIN
export MERGEABLE=CONFLICTING DIFF_STATUS=0
fetches=$(grep -c '^fetch$' "$E/actions")
bash "$scratch/run.sh" "$scratch/auto-update.sh"
[[ $(grep -c '^fetch$' "$E/actions") == $((fetches + 1)) ]]
[[ $(grep -c '^rerun$' "$E/actions") == 1 ]]
unset OPEN_PR MERGEABLE
# A red or open PR retains the request even when main already pins the target.
export PIN="$NEW" PR_STATE=OPEN
bash "$scratch/run.sh" "$scratch/auto-update.sh"
[[ -e "$E/.core-bump-request" ]]
# Only the merged bump with a matching pin consumes it.
export PR_STATE=MERGED
bash "$scratch/run.sh" "$scratch/auto-update.sh"
[[ ! -e "$E/.core-bump-request" && ! -e "$E/.core-bump-active" ]]
# A main request keeps its original target as the stack advances.
"$E/core-bump-request.sh" 1873
unset PIN PR_STATE
export DIFF_STATUS=0
bash "$scratch/run.sh" "$scratch/auto-update.sh"
read -r _ frozen < "$E/.core-bump-active"
[[ "$frozen" == "$NEW" ]]
export NEW=cccccccccccccccccccccccccccccccccccccccc
bash "$scratch/run.sh" "$scratch/auto-update.sh"
read -r _ frozen < "$E/.core-bump-active"
[[ "$frozen" == bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb ]]
# A newly vendored package broadens the comparison instead of silently skipping it.
export EXTRA_PACKAGE=1
bash "$scratch/run.sh" "$scratch/auto-update.sh"
grep -q 'vendored inventory changed; comparing all workspace roots' "$LOG"
tail -n 1 "$E/diffs" | grep -q -- '-- packages apps services tools skills templates games/samplers$'
unset EXTRA_PACKAGE
export MOVED_PACKAGE=1
bash "$scratch/run.sh" "$scratch/auto-update.sh"
tail -n 1 "$E/diffs" | grep -q -- '-- packages apps services tools skills templates games/samplers$'
unset MOVED_PACKAGE
# An unreadable diff is an error, not permission to build.
export DIFF_STATUS=2
bash "$scratch/run.sh" "$scratch/auto-update.sh"
grep -q 'cannot compare requested core to pin' "$LOG"
[[ $(grep -c '^build$' "$E/actions") == 1 ]]
"$E/core-bump-request.sh" --cancel
[[ ! -e "$E/.core-bump-request" && ! -e "$E/.core-bump-active" ]]
"$E/core-bump-request.sh" 999 "$NEW"
printf 'core request gate: PASS\n'
