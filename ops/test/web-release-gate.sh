#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/web-release-gate.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/bin" "$scratch/repo"
git -C "$scratch/repo" init -q
git -C "$scratch/repo" -c user.name=test -c user.email=test@example.invalid commit --allow-empty -qm first
first=$(git -C "$scratch/repo" rev-parse HEAD)
git -C "$scratch/repo" -c user.name=test -c user.email=test@example.invalid commit --allow-empty -qm second
second=$(git -C "$scratch/repo" rev-parse HEAD)
cat > "$scratch/bin/curl" <<'CURL'
#!/usr/bin/env bash
[[ $* == *'Cache-Control: no-cache'* && ${!#} == 'https://app.example/ogm-build.json' ]] || exit 2
cat "$MARKER"
CURL
chmod +x "$scratch/bin/curl"
export PATH="$scratch/bin:$PATH" MARKER="$scratch/marker"
printf '{"sha":"%s"}' "$second" > "$MARKER"
"$root/ops/bin/ogm-web-release-gate" "$scratch/repo" https://app.example "$first"
printf '{"sha":"%s"}' "$first" > "$MARKER"
if "$root/ops/bin/ogm-web-release-gate" "$scratch/repo" https://app.example "$second"; then exit 1; fi
printf '{"sha":"garbage"}' > "$MARKER"
if "$root/ops/bin/ogm-web-release-gate" "$scratch/repo" https://app.example "$first"; then exit 1; fi
rm "$MARKER"
if "$root/ops/bin/ogm-web-release-gate" "$scratch/repo" https://app.example "$first"; then exit 1; fi
