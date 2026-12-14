#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/auto-update-gate.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
export E=$scratch/executor STACK=$scratch/stack EN=$scratch/env LOG=$scratch/log
mkdir -p "$E" "$STACK/ops/bin" "$scratch/bin" "$EN"
printf '%s\n' 'OGM_PUBLIC_APP_ORIGIN=https://app.example' > "$EN/web.env"
printf '#!/bin/bash\nprintf "%%s" "$3" > "%s/observed"\nn=$(cat "%s/count" 2>/dev/null || echo 0); n=$((n+1)); echo "$n" > "%s/count"\n[[ -e "%s/fail-second" && $n == 2 ]] && exit 1\n[[ -e "%s/fail-fourth" && $n == 4 ]] && exit 1\n[[ "$3" == new && -e "%s/target-block" ]] && exit 1\nexit "$(cat "%s/status")"\n' "$scratch" "$scratch" "$scratch" "$scratch" "$scratch" "$scratch" "$scratch" > "$STACK/ops/bin/ogm-web-release-gate"
printf '#!/bin/bash\nexit 0\n' > "$E/quiet-hours.sh"
printf '#!/bin/bash\nexit 0\n' > "$E/prune-stale-dist.sh"
printf '#!/bin/bash\nexit 0\n' > "$E/qa-hook-once.sh"
chmod +x "$STACK/ops/bin/ogm-web-release-gate" "$E/quiet-hours.sh" "$E/prune-stale-dist.sh" "$E/qa-hook-once.sh"
cat > "$scratch/auto-update.sh" <<'SCRIPT'
#!/usr/bin/env bash
log() { :; }
restart_services() { touch "$E/restarted"; }
update() {
  local have=old want=new
SCRIPT
# The context-free patch targets the checked host's line 83, so preserve that insertion position.
for ((line = 6; line <= 83; line++)); do printf '# fixture line %s\n' "$line" >> "$scratch/auto-update.sh"; done
cat >> "$scratch/auto-update.sh" <<'SCRIPT'
  touch "$E/built"
  # fixture line 85
  restart_services
  last=0
  # fixture line 88
  # fixture line 89
  if [ ! -f "$E/.pending-web-deploy" ] && git -C "$STACK" diff --quiet "${have}" "${want}" -- apps/web prototypes 2>/dev/null; then :;
  else touch "$E/deployed"; fi
}
update
SCRIPT
patch --batch --fuzz=0 -d "$scratch" -p0 < "$root/ops/patches/ogm-auto-update-web-gate.patch"
bash -n "$scratch/auto-update.sh"
# An API change with a stale web build holds before building or restarting.
git() { if [[ "$*" == *rev-parse* ]]; then printf '%s\n' "${FAKE_HEAD:-new}"; else return 1; fi; }
export -f git
echo 1 > "$scratch/status"
if bash "$scratch/auto-update.sh"; then exit 1; fi
[[ ! -e "$E/restarted" && ! -e "$E/built" && -e "$E/.web-release-hold" ]]
[[ $(cat "$scratch/observed") == new ]]
# After the target web build is deployed, retry clears the hold and skips a duplicate deploy.
touch "$E/.pending-web-deploy"
echo 0 > "$scratch/count"
echo 0 > "$scratch/status"
bash "$scratch/auto-update.sh"
[[ -e "$E/restarted" && -e "$E/built" && ! -e "$E/.web-release-hold" ]]
[[ ! -e "$E/.pending-web-deploy" && ! -e "$E/deployed" ]]
[[ $(cat "$scratch/count") == 2 ]]
# If web only contains the minimum rather than the target, do not suppress pending changes.
git() { if [[ "$*" == *rev-parse* ]]; then printf '%s\n' "${FAKE_HEAD:-new}"; else [[ "$*" == *services* ]]; fi; }
export -f git
rm -f "$E/restarted" "$E/built" "$E/deployed"
touch "$E/.web-release-hold" "$scratch/target-block"
bash "$scratch/auto-update.sh"
[[ -e "$E/restarted" && -e "$E/deployed" ]]
# A newer checkout than the remote SHA must not build or restart.
rm -f "$E/restarted" "$E/built"
export FAKE_HEAD=other
bash "$scratch/auto-update.sh"
[[ ! -e "$E/restarted" && ! -e "$E/built" ]]
# A web rollback during the build must hold before stopping the running API.
rm -f "$E/restarted" "$E/built" "$scratch/target-block"
echo 0 > "$scratch/count"
touch "$scratch/fail-second"
export FAKE_HEAD=new
git() { if [[ "$*" == *rev-parse* ]]; then printf '%s\n' "${FAKE_HEAD:-new}"; else return 1; fi; }
export -f git
if bash "$scratch/auto-update.sh"; then exit 1; fi
[[ -e "$E/built" && ! -e "$E/restarted" && -e "$E/.web-release-hold" ]]
# A failed target probe followed by a failed minimum recheck also keeps the API running.
rm -f "$E/restarted" "$E/built" "$scratch/fail-second"
echo 0 > "$scratch/count"
touch "$E/.web-release-hold" "$scratch/target-block" "$scratch/fail-fourth"
git() { if [[ "$*" == *rev-parse* ]]; then printf '%s\n' new; else [[ "$*" == *services* ]]; fi; }
export -f git
if bash "$scratch/auto-update.sh"; then exit 1; fi
[[ -e "$E/built" && ! -e "$E/restarted" && -e "$E/.web-release-hold" ]]
