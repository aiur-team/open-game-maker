#!/usr/bin/env bash
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/capture-slice-install.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/bin" "$scratch/config/systemd/user" "$scratch/wrong-dir"

# Exercise the actual copy-and-paste runbook block, with a fake user manager.
awk '
  /^### Install a worker capture slice$/ { section = 1 }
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
unit_dir="$XDG_CONFIG_HOME/systemd/user"

if (cd "$repo" && capture_parent=ogm-heavy.slice bash "$scratch/install.sh" > /dev/null 2>&1); then
  echo 'installation accepted an unsupported capture parent' >&2
  exit 1
fi
[[ ! -e $OGM_TEST_CALLS ]] || { echo 'unsupported parent reached systemctl' >&2; exit 1; }
[[ -z $(find "$unit_dir" -type f -print -quit) ]] || { echo 'unsupported parent installed a unit' >&2; exit 1; }

for parent in ogm-agents.slice ogm-games.slice; do
  unit_name="${parent%.slice}-capture.slice"
  unit="$unit_dir/$unit_name"
  printf 'existing unit\n' > "$unit"
  rm -f -- "$OGM_TEST_CALLS"

  if (cd "$scratch/wrong-dir" && capture_parent="$parent" bash "$scratch/install.sh" > /dev/null 2>&1); then
    echo "installation succeeded without a source unit for $parent" >&2
    exit 1
  fi
  [[ $(cat "$unit") == 'existing unit' ]] || { echo 'failed installation replaced the unit' >&2; exit 1; }
  [[ ! -e $OGM_TEST_CALLS ]] || { echo 'failed installation reached systemctl' >&2; exit 1; }

  (cd "$repo" && capture_parent="$parent" bash "$scratch/install.sh")
  cmp "$repo/ops/patches/$unit_name" "$unit"
  grep -Fxq 'CPUQuota=300%' "$unit" || { echo "missing three-core CPU quota in $unit_name" >&2; exit 1; }
  printf '%s\n' '--user daemon-reload' "--user show $unit_name -p FragmentPath -p CPUQuotaPerSecUSec" > "$scratch/expected.log"
  diff -u "$scratch/expected.log" "$OGM_TEST_CALLS"
  [[ -z $(find "$unit_dir" -name ".$unit_name.*" -print -quit) ]]
done
echo 'capture slice installation tests passed'
