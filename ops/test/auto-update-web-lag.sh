#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/auto-update-web-lag.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
export E="$scratch/executor" STACK="$scratch/stack" EN="$scratch/env" LOG="$scratch/log" DRY=0
mkdir -p "$E" "$STACK/ops/bin" "$EN"
printf '%s\n' 'OGM_PUBLIC_APP_ORIGIN=https://app.example' > "$EN/web.env"
printf '%040d\n' 1 > "$E/.stack-deployed"
cat > "$STACK/ops/bin/ogm-web-lag" <<'SCRIPT'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$E/args"
printf '%s\n' "$3" >> "$E/services"
printf 'probe\n' >> "$E/order"
exit 1
SCRIPT
chmod +x "$STACK/ops/bin/ogm-web-lag"
cat > "$scratch/auto-update.sh" <<'SCRIPT'
#!/usr/bin/env bash
set -uo pipefail
update_aiur() { :; }
owner() { :; }
update_ogm(){
  if [[ -e "$E/deferred" ]]; then printf 'deploy\n' >> "$E/order"; return; fi
  printf 'restart\n' >> "$E/order"
  printf '%040d\n' 2 > "$E/.stack-deployed"
  # Web deploy costs Netlify credits: at most once per hour, only when apps/web or the title town changed.
  printf 'deploy\n' >> "$E/order"
}
bump_open_games() { touch "$E/bumped"; }
  update_aiur; owner; update_ogm; owner; bump_open_games
SCRIPT
patch --batch --fuzz=0 "$scratch/auto-update.sh" < "$root/ops/patches/ogm-auto-update-web-lag.patch"
bash -n "$scratch/auto-update.sh"
bash "$scratch/auto-update.sh"
[[ -f "$E/bumped" ]]
[[ $(cat "$E/order") == $'probe\nrestart\nprobe\ndeploy\nprobe' ]]
[[ $(cat "$E/services") == $'0000000000000000000000000000000000000001\n0000000000000000000000000000000000000002\n0000000000000000000000000000000000000002' ]]
mapfile -t args < "$E/args"
[[ ${args[0]} == "$STACK" && ${args[1]} == https://app.example && ${args[2]} == "$(cat "$E/.stack-deployed")" && ${args[3]} == "$E/.web-lag" ]]
rm "$E/args" "$E/bumped" "$E/order" "$E/services"
printf '%040d\n' 1 > "$E/.stack-deployed"
touch "$E/deferred"
bash "$scratch/auto-update.sh"
[[ $(cat "$E/order") == $'probe\ndeploy\nprobe' ]]
[[ $(cat "$E/services") == $'0000000000000000000000000000000000000001\n0000000000000000000000000000000000000001' ]]
rm "$E/args" "$E/bumped" "$E/order" "$E/services" "$E/deferred"
DRY=1 bash "$scratch/auto-update.sh"
[[ ! -e "$E/args" && -e "$E/bumped" ]]

# The preview patch composes with the existing lag observer and remains downstream of the stack rollout.
mkdir -p "$STACK/ops/patches"
cp "$root/ops/patches/ogm-auto-update-web-preview.patch" "$STACK/ops/patches/"
cp "$scratch/auto-update.sh" "$E/auto-update.sh"
awk '
  /^### Activate on the NUC$/ { section = 1 }
  section && /^```sh$/ { block = 1; next }
  block && /^```$/ { exit }
  block { print }
' "$root/docs/ops/ingress.md" > "$scratch/activate-web-preview.sh"
bash "$scratch/activate-web-preview.sh"
cp "$E/auto-update.sh" "$scratch/patched-auto-update.sh"
if bash "$scratch/activate-web-preview.sh" > "$scratch/retry.log" 2>&1; then
  printf '%s\n' 'repeated activation should reject an already-applied patch' >&2
  exit 1
fi
cmp "$scratch/patched-auto-update.sh" "$E/auto-update.sh"
cmp "$scratch/auto-update.sh" "$E/auto-update.sh.pre-web-preview"
cat > "$STACK/ops/bin/ogm-web-preview" <<'SCRIPT'
#!/usr/bin/env bash
[[ $1 == queue && $2 == "$STACK" && $3 == "$(cat "$E/.stack-deployed")" && $OGM_ENV_DIR == "$EN" ]] || exit 2
printf 'queue\n' >> "$E/order"
exit 1
SCRIPT
chmod +x "$STACK/ops/bin/ogm-web-preview"
sed -i '/^owner()/a log() { printf "%s\\n" "$*" >> "$LOG"; }' "$E/auto-update.sh"

rm -f "$E/bumped" "$E/order"
bash "$E/auto-update.sh"
[[ $(cat "$E/order") == $'probe\nrestart\nprobe\ndeploy\nprobe\nqueue' ]]
[[ -f "$E/bumped" ]]
grep -q 'could not queue web preview' "$LOG"

rm "$E/order"
DRY=1 bash "$E/auto-update.sh"
[[ $(cat "$E/order") == $'restart\ndeploy' ]]
