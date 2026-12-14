#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/web-lag.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/bin" "$scratch/repo"
git -C "$scratch/repo" init -q
git -C "$scratch/repo" -c user.name=test -c user.email=test@example.invalid commit --allow-empty -qm first
web=$(git -C "$scratch/repo" rev-parse HEAD)
git -C "$scratch/repo" -c user.name=test -c user.email=test@example.invalid commit --allow-empty -qm second
services=$(git -C "$scratch/repo" rev-parse HEAD)
cat > "$scratch/bin/curl" <<'SCRIPT'
#!/usr/bin/env bash
cat "$MARKER"
SCRIPT
chmod +x "$scratch/bin/curl"
export PATH="$scratch/bin:$PATH" MARKER="$scratch/marker"
printf '{"sha":"%s"}\n' "$web" > "$MARKER"
output=$($root/ops/bin/ogm-web-lag "$scratch/repo" https://app.example "$services" "$scratch/state")
[[ $output == *"services=$services web=$web observed_lag="* ]]
read -r first_web first_seen < "$scratch/state"
[[ $first_web == "$web" && $first_seen =~ ^[0-9]+$ && $first_seen -le $(date +%s) ]]
printf '%s %s\n' "$web" "$(($(date +%s)-60))" > "$scratch/state"
output=$($root/ops/bin/ogm-web-lag "$scratch/repo" https://app.example "$services" "$scratch/state")
elapsed=${output##*observed_lag=}
elapsed=${elapsed%s}
[[ $elapsed =~ ^[0-9]+$ && $elapsed -ge 60 ]]
# A deployment to an intermediate ancestor does not end the continuous lag.
intermediate=$(printf intermediate | git -C "$scratch/repo" -c user.name=test -c user.email=test@example.invalid commit-tree "$web^{tree}" -p "$web")
# Use a descendant of that intermediate build as the services SHA.
later=$(printf later | git -C "$scratch/repo" -c user.name=test -c user.email=test@example.invalid commit-tree "$web^{tree}" -p "$intermediate")
printf '{"sha":"%s"}\n' "$intermediate" > "$MARKER"
output=$($root/ops/bin/ogm-web-lag "$scratch/repo" https://app.example "$later" "$scratch/state")
elapsed=${output##*observed_lag=}; elapsed=${elapsed%s}
[[ $elapsed =~ ^[0-9]+$ && $elapsed -ge 60 ]]
printf '{"sha":"%s"}\n' "$services" > "$MARKER"
[[ -z $($root/ops/bin/ogm-web-lag "$scratch/repo" https://app.example "$services" "$scratch/state") && ! -e "$scratch/state" ]]
# A divergent or unknown marker is reported, never misclassified as lag or catch-up.
diverged=$(printf divergent | git -C "$scratch/repo" -c user.name=test -c user.email=test@example.invalid commit-tree "$web^{tree}" -p "$web")
printf '{"sha":"%s"}\n' "$diverged" > "$MARKER"
if "$root/ops/bin/ogm-web-lag" "$scratch/repo" https://app.example "$services" "$scratch/state"; then exit 1; fi
[[ ! -e "$scratch/state" ]]
printf 'invalid' > "$MARKER"
if "$root/ops/bin/ogm-web-lag" "$scratch/repo" https://app.example "$services" "$scratch/state"; then exit 1; fi
