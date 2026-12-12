#!/usr/bin/env bash
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/capture-slice-install.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/bin" "$scratch/config/systemd/user" "$scratch/wrong-dir"

# Exercise the actual copy-and-paste runbook block, with a fake user manager.
awk '
  /To install just this unit after updating the checkout:/ { section = 1 }
  section && /^```sh$/ { code = 1; next }
  code && /^```$/ { exit }
  code { print }
' "$repo/docs/ops/runbook.md" > "$scratch/install.sh"
[[ -s $scratch/install.sh ]] || { echo 'capture slice installation block not found' >&2; exit 1; }
cat > "$scratch/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$OGM_TEST_CALLS"
STUB
chmod +x "$scratch/bin/systemctl"
export XDG_CONFIG_HOME="$scratch/config" PATH="$scratch/bin:$PATH" OGM_TEST_CALLS="$scratch/systemctl.log"
unit="$XDG_CONFIG_HOME/systemd/user/ogm-agents-capture.slice"
printf 'existing unit\n' > "$unit"

if (cd "$scratch/wrong-dir" && bash "$scratch/install.sh" > /dev/null 2>&1); then
  echo 'installation succeeded without a source unit' >&2
  exit 1
fi
[[ $(cat "$unit") == 'existing unit' ]] || { echo 'failed installation replaced the unit' >&2; exit 1; }
[[ ! -e $OGM_TEST_CALLS ]] || { echo 'failed installation reached systemctl' >&2; exit 1; }

(cd "$repo" && bash "$scratch/install.sh")
cmp "$repo/ops/patches/ogm-agents-capture.slice" "$unit"
grep -Fxq -- '--user daemon-reload' "$OGM_TEST_CALLS"
grep -Fxq -- '--user show ogm-agents-capture.slice -p FragmentPath -p CPUQuotaPerSecUSec' "$OGM_TEST_CALLS"
[[ -z $(find "$XDG_CONFIG_HOME/systemd/user" -name '.ogm-agents-capture.slice.*' -print -quit) ]]
echo 'capture slice installation tests passed'
