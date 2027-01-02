#!/usr/bin/env bash

set -euo pipefail

repo=$(git -C "$(dirname -- "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
source "$repo/ops/test/lib.sh"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

export OGM_ENV_DIR=$scratch/env OGM_WEB_PREVIEW_DIR=$scratch/state OGM_PREVIEW_ONLY=1
export PREVIEW_TEST_LOG=$scratch/builds
mkdir -p "$OGM_ENV_DIR" "$scratch/checkout/apps/web/tools"
checkout=$scratch/checkout
git -C "$checkout" init -q

cat > "$checkout/apps/web/tools/deploy.sh" <<'SCRIPT'
#!/usr/bin/env bash
set -eu
[[ $1 == --stage && $VITE_WEB_PREVIEW == 1 ]] || exit 1
cd -- "$(dirname -- "$0")"
sha=$(git rev-parse HEAD)
printf '%s\n' "$sha" >> "$PREVIEW_TEST_LOG"
printf '%s\n' "$(git rev-parse --show-toplevel)" >> "$PREVIEW_TEST_LOG.checkouts"
mkdir -p "$2"
printf 'app %s\n' "$sha" > "$2/index.html"
if [[ ${PREVIEW_TEST_FAIL:-} == 1 ]]; then
  exit 2
fi
if [[ ${PREVIEW_TEST_ABILITIES:-} == 1 ]]; then
  printf '{"sha":"%s","abilities":["textEntry.touch"]}\n' "$sha" > "$2/ogm-build.json"
else
  printf '{"sha":"%s"}\n' "$sha" > "$2/ogm-build.json"
fi
SCRIPT
chmod +x "$checkout/apps/web/tools/deploy.sh"
git -C "$checkout" add apps/web/tools/deploy.sh
git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm first
first=$(git -C "$checkout" rev-parse HEAD)
mkdir -p "$checkout/apps/web/title-town/models"
printf 'old asset\n' > "$checkout/apps/web/title-town/models/input.txt"
touch -t 202001010000 "$checkout/apps/web/title-town/models/input.txt"
printf 'remove me\n' > "$checkout/apps/web/title-town/models/removed.txt"
printf 'current bake\n' > "$checkout/apps/web/title-town/models/bake.txt"
preview=$repo/ops/bin/ogm-web-preview

"$preview" ensure "$checkout" "$first"
[[ ! -e $PREVIEW_TEST_LOG ]] || fail 'an unconfigured preview should not build'
printf 'OGM_WEB_PREVIEW_PORT=3500\nOGM_WEB_PREVIEW_ORIGIN=https://preview.example.test:8444\n' > "$OGM_ENV_DIR/web.env"

export PREVIEW_QUEUE_LOG=$scratch/queue
mkdir "$scratch/bin"
export PATH=$scratch/bin:$PATH
cat > "$scratch/bin/systemctl" <<'SCRIPT'
#!/usr/bin/env bash
[[ ${PREVIEW_TEST_BUSY:-} == 1 ]]
SCRIPT
cat > "$scratch/bin/systemd-run" <<'SCRIPT'
#!/usr/bin/env bash
printf '%s\n' "$@" >> "$PREVIEW_QUEUE_LOG"
SCRIPT
cat > "$scratch/bin/pnpm" <<'SCRIPT'
#!/usr/bin/env bash
[[ "$PWD" == "$OGM_WEB_PREVIEW_DIR/checkout" && "$*" == 'install --frozen-lockfile --offline' ]]
SCRIPT
chmod +x "$scratch/bin/"*

PREVIEW_TEST_BUSY=1 "$preview" queue "$checkout" "$first"
[[ ! -e $PREVIEW_QUEUE_LOG ]] || fail 'an active preview job should absorb the next request'
"$preview" queue "$checkout" "$first"
assert_grep '--unit=ogm-web-preview-build' "$PREVIEW_QUEUE_LOG"
assert_grep '--setenv=OGM_PREVIEW_ONLY=1' "$PREVIEW_QUEUE_LOG"
assert_grep "$HOME/.local/state/ogm/scratch/heavy-run.sh" "$PREVIEW_QUEUE_LOG"
assert_eq "$(printf 'ensure\n%s\n%s' "$checkout" "$first")" "$(tail -n 3 "$PREVIEW_QUEUE_LOG")"

"$preview" ensure "$checkout" "$first"
"$preview" ensure "$checkout" "$first"
assert_eq "$first" "$(cat "$PREVIEW_TEST_LOG")" 'already-published SHA should not rebuild'
assert_eq "$OGM_WEB_PREVIEW_DIR/checkout" "$(cat "$PREVIEW_TEST_LOG.checkouts")" 'automatic builds must use their own worktree'
"$preview" queue "$checkout" "$first"
assert_eq 1 "$(grep -c -- '--unit=ogm-web-preview-build' "$PREVIEW_QUEUE_LOG")"
first_stage=$(readlink "$OGM_WEB_PREVIEW_DIR/current")
assert_grep "$first" "$OGM_WEB_PREVIEW_DIR/current/ogm-build.json"

mkdir "$OGM_WEB_PREVIEW_DIR/.pending.abandoned"
printf 'host asset\n' > "$checkout/apps/web/title-town/models/input.txt"
rm "$checkout/apps/web/title-town/models/removed.txt"
printf 'restored bake\n' > "$checkout/apps/web/title-town/models/bake.txt"
touch -t 202001010000 "$checkout/apps/web/title-town/models/bake.txt"
git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm second --allow-empty
second=$(git -C "$checkout" rev-parse HEAD)
if "$preview" ensure "$checkout" "$first"; then
  fail 'a checkout at the wrong revision should fail'
fi
assert_eq "$first" "$(cat "$PREVIEW_TEST_LOG")" 'the wrong SHA should not start a build'

# Each new automatic preview build queues the MVP check (#3430) on itself; a failed one does not.
mkdir -p "$checkout/ops/bin"
printf '#!/usr/bin/env bash\n' > "$checkout/ops/bin/ogm-qa-mvp"
chmod +x "$checkout/ops/bin/ogm-qa-mvp"
if PREVIEW_TEST_FAIL=1 "$preview" ensure "$checkout" "$second"; then
  fail 'a failing stage should fail the build'
fi
if grep -q -- '--unit=ogm-qa-mvp' "$PREVIEW_QUEUE_LOG"; then fail 'a failed preview build should not be checked'; fi
assert_eq "$first_stage" "$(readlink "$OGM_WEB_PREVIEW_DIR/current")"
assert_grep "$first" "$OGM_WEB_PREVIEW_DIR/current/ogm-build.json"

"$preview" ensure "$checkout" "$second"
assert_grep "$second" "$OGM_WEB_PREVIEW_DIR/current/ogm-build.json"
assert_grep "--unit=ogm-qa-mvp-${second:0:12}" "$PREVIEW_QUEUE_LOG"
assert_grep '--slice=ogm-games.slice' "$PREVIEW_QUEUE_LOG"
assert_grep 'MemoryMax=4G' "$PREVIEW_QUEUE_LOG"
assert_eq 2 "$(grep -c -- '--setenv=OGM_PREVIEW_ONLY=1' "$PREVIEW_QUEUE_LOG")" 'preview-only mode reaches both units'
assert_eq "$(printf '%s\n%s\n--repo\n%s\n--have\n%s' "$checkout/ops/bin/ogm-qa-mvp" "$second" "$checkout" "$first")" "$(tail -n 6 "$PREVIEW_QUEUE_LOG")" \
  'the MVP check runs from the live checkout with the preview deploy range'
assert_grep 'host asset' "$OGM_WEB_PREVIEW_DIR/checkout/apps/web/title-town/models/input.txt"
[[ ! -e $OGM_WEB_PREVIEW_DIR/checkout/apps/web/title-town/models/removed.txt ]] || fail 'a removed host input should not be staged'
assert_grep 'restored bake' "$OGM_WEB_PREVIEW_DIR/checkout/apps/web/title-town/models/bake.txt"
if PREVIEW_TEST_FAIL=1 "$preview" build "$checkout"; then
  fail 'a failed manual rebuild should fail'
fi
assert_grep "$second" "$OGM_WEB_PREVIEW_DIR/current/ogm-build.json"
assert_eq 2 "$(find "$OGM_WEB_PREVIEW_DIR" -mindepth 1 -maxdepth 1 -type d ! -name checkout | wc -l | tr -d ' ')" 'partial stages should be cleaned up'

git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm third --allow-empty
third=$(git -C "$checkout" rev-parse HEAD)
PREVIEW_TEST_ABILITIES=1 "$preview" ensure "$checkout" "$third"
assert_eq "$(printf '%s\n%s\n--repo\n%s\n--have\n%s' "$checkout/ops/bin/ogm-qa-mvp" "$third" "$checkout" "$second")" "$(tail -n 6 "$PREVIEW_QUEUE_LOG")" \
  'the next preview deploy uses the previously published SHA'
third_builds=$(wc -l < "$PREVIEW_TEST_LOG" | tr -d ' ')
PREVIEW_TEST_ABILITIES=1 "$preview" ensure "$checkout" "$third"
assert_eq "$third_builds" "$(wc -l < "$PREVIEW_TEST_LOG" | tr -d ' ')" 'a build marker with abilities still skips rebuilding'

# A configured tunnel origin (#3315) is served beside the tailnet one; a malformed one stops the build and the server.
printf 'OGM_PUBLIC_API_PORT=3101\n' > "$OGM_ENV_DIR/api.env"
fake_repo=$scratch/fake-repo
mkdir -p "$fake_repo/apps/web/tools"
printf 'process.stdout.write(process.argv.slice(2).join(" "));\n' > "$fake_repo/apps/web/tools/preview-server.mjs"
served=$(OGM_REPO=$fake_repo "$preview" serve)
assert_eq "--dir $OGM_WEB_PREVIEW_DIR/current/ --port 3500 --api http://127.0.0.1:3101 --origin https://preview.example.test:8444" \
  "$served" 'tailnet origin only by default'
printf 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN=https://preview.example.test\n' >> "$OGM_ENV_DIR/web.env"
served=$(OGM_REPO=$fake_repo "$preview" serve)
assert_eq "--dir $OGM_WEB_PREVIEW_DIR/current/ --port 3500 --api http://127.0.0.1:3101 --origin https://preview.example.test:8444 --origin https://preview.example.test" \
  "$served" 'the tunnel origin is served beside the tailnet one'
printf 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN=https://app.example.test\n' >> "$OGM_ENV_DIR/web.env"
if OGM_REPO=$fake_repo "$preview" serve 2> "$scratch/serve.err"; then fail 'a non-preview tunnel host should not serve'; fi
assert_grep 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN' "$scratch/serve.err"
fourth=$(git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -q --allow-empty -m fourth && git -C "$checkout" rev-parse HEAD)
if "$preview" ensure "$checkout" "$fourth" 2> /dev/null; then fail 'a bad tunnel origin should stop the build'; fi
assert_grep "$third" "$OGM_WEB_PREVIEW_DIR/current/ogm-build.json"

# The version players have stays, however many previews follow (#5052), also while the public app does not answer.
cat > "$scratch/bin/curl" <<'SCRIPT'
#!/usr/bin/env bash
[[ ${!#} == https://app.example.test/ogm-build.json && -n ${PREVIEW_TEST_PLAYERS:-} ]] || exit 22
printf '{"sha":"%s"}\n' "$PREVIEW_TEST_PLAYERS"
SCRIPT
chmod +x "$scratch/bin/curl"
printf 'OGM_WEB_PREVIEW_PORT=3500\nOGM_WEB_PREVIEW_ORIGIN=https://preview.example.test:8444\nOGM_PUBLIC_APP_ORIGIN=https://app.example.test\n' \
  > "$OGM_ENV_DIR/web.env"
kept() { cat "$OGM_WEB_PREVIEW_DIR"/build.*/ogm-build.json | grep -c "$1" || true; }
next_preview() {
  git -C "$checkout" -c user.name=Tester -c user.email=test@example.test commit -qm next --allow-empty
  PREVIEW_TEST_PLAYERS=$1 "$preview" ensure "$checkout" "$(git -C "$checkout" rev-parse HEAD)"
}
for answer in "$third" "$third" '' ''; do next_preview "$answer"; done
assert_eq 1 "$(kept "$third")" 'the version players have is kept'
assert_eq 0 "$(kept "$second")" 'an older preview is not'
assert_eq 4 "$(find "$OGM_WEB_PREVIEW_DIR" -maxdepth 1 -name 'build.*' | wc -l | tr -d ' ')" 'three previews and the version players have'
next_preview "$(git -C "$checkout" rev-parse HEAD)"
assert_eq 0 "$(kept "$third")" 'after a release the older version goes'
# Players go back to a version whose build is gone: it is built again beside the new preview, which stays the one served.
next_preview "$third"
assert_eq 1 "$(kept "$third")" 'the version players have is built again'
assert_grep "$(git -C "$checkout" rev-parse HEAD)" "$OGM_WEB_PREVIEW_DIR/current/ogm-build.json"
next_preview "$(printf 'f%.0s' {1..40})" 2> "$scratch/gone.err"
assert_grep 'could not build ffffffffffff' "$scratch/gone.err"
assert_grep "$(git -C "$checkout" rev-parse HEAD)" "$OGM_WEB_PREVIEW_DIR/current/ogm-build.json"
assert_eq 0 "$(find "$OGM_WEB_PREVIEW_DIR" -maxdepth 1 -name '.pending.*' | wc -l | tr -d ' ')" 'no half build stays'
printf 'web-preview: ok\n'
