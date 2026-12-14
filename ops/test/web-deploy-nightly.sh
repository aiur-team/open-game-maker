#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/web-deploy-nightly.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
origin="$scratch/origin"
checkout="$scratch/checkout"
export DEPLOY_CALLS="$scratch/deploy-calls"
export CHECKOUT="$checkout" ALIGN_CHECKOUT="$scratch/align" SLEEP_CALLS="$scratch/sleep-calls"
export OGM_EXECUTOR_DIR="$scratch/executor"
export ALIGN_STACK="$scratch/align-stack"
mkdir "$scratch/bin" "$OGM_EXECUTOR_DIR"
cat > "$scratch/bin/sleep" <<'SLEEP'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$@" >> "$SLEEP_CALLS"
if [[ -e "$ALIGN_CHECKOUT" ]]; then
  git -C "$CHECKOUT" merge --quiet --ff-only refs/remotes/origin/main
fi
if [[ -e "$ALIGN_STACK" ]]; then
  git -C "$CHECKOUT" rev-parse HEAD > "$OGM_EXECUTOR_DIR/.stack-deployed"
fi
SLEEP
chmod +x "$scratch/bin/sleep"
export PATH="$scratch/bin:$PATH"

git init --quiet --initial-branch=main "$origin"
git -C "$origin" config user.name Test
git -C "$origin" config user.email test@example.invalid
mkdir -p "$origin"/{ops/bin,apps/web/tools}
cp "$root/ops/bin/ogm-web-deploy-nightly" "$origin/ops/bin/"
cat > "$origin/apps/web/tools/deploy.sh" <<'DEPLOY'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$DEPLOY_CALLS"
DEPLOY
chmod +x "$origin/ops/bin/ogm-web-deploy-nightly" "$origin/apps/web/tools/deploy.sh"
git -C "$origin" add ops apps
git -C "$origin" commit --quiet -m 'add fake deploy'
git clone --quiet "$origin" "$checkout"
previous=$(git -C "$checkout" rev-parse HEAD)
git -C "$origin" commit --quiet --allow-empty -m 'advance main'
latest=$(git -C "$origin" rev-parse HEAD)

# The checkout's remote-tracking ref starts out stale. The nightly path must check the actual latest main.
if "$checkout/ops/bin/ogm-web-deploy-nightly"; then
  printf 'nightly deploy accepted a stale checkout\n' >&2
  exit 1
fi
[[ ! -e "$DEPLOY_CALLS" && $(git -C "$checkout" rev-parse HEAD) == "$previous" ]]
[[ -s "$SLEEP_CALLS" && $(wc -l < "$SLEEP_CALLS") -le 30 ]]

rm "$SLEEP_CALLS"
touch "$ALIGN_CHECKOUT"
"$checkout/ops/bin/ogm-web-deploy-nightly"
diff -u <(printf '%s\n' --nightly "$latest") "$DEPLOY_CALLS"
diff -u <(printf '%s\n' 10) "$SLEEP_CALLS"

rm "$DEPLOY_CALLS" "$SLEEP_CALLS" "$ALIGN_CHECKOUT"
printf '%s\n' "$previous" > "$OGM_EXECUTOR_DIR/.stack-deployed"
if "$checkout/ops/bin/ogm-web-deploy-nightly"; then
  printf 'nightly deploy accepted a checkout with an older stack release\n' >&2
  exit 1
fi
[[ ! -e "$DEPLOY_CALLS" ]]

rm "$SLEEP_CALLS"
touch "$ALIGN_STACK"
"$checkout/ops/bin/ogm-web-deploy-nightly"
diff -u <(printf '%s\n' --nightly "$latest") "$DEPLOY_CALLS"
diff -u <(printf '%s\n' 10) "$SLEEP_CALLS"

rm "$DEPLOY_CALLS"
mv "$origin" "$origin.offline"
if "$checkout/ops/bin/ogm-web-deploy-nightly"; then
  printf 'nightly deploy proceeded without verifying main\n' >&2
  exit 1
fi
[[ ! -e "$DEPLOY_CALLS" ]]

printf 'nightly web deploy checkout checks passed\n'
