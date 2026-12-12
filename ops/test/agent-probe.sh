#!/usr/bin/env bash
set -euo pipefail

test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/bin"
printf 'Cookie: test-secret\n' > "$scratch/cookie"
cat > "$scratch/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
headers=
url=${!#}
while (($#)); do
  if [[ $1 == --dump-header ]]; then headers=$2; shift; fi
  shift
done
if [[ -n $headers ]]; then
  printf 'x-ogm-capability: %s\r\n' "${FAKE_ROLE:-player}" > "$headers"
  printf 'x-ogm-platform-role: %s\r\n' "${FAKE_PLATFORM_ROLE:-qa}" >> "$headers"
  printf '200'
elif [[ $url == */healthz ]]; then printf '200'
elif [[ $url == */internal/* || $url == */api/v1/reports/triage/* || $url == */blobs/daemon/* ]]; then printf '404'
else printf '%s' "${FAKE_AGENT_STATUS:-403}"
fi
EOF
chmod +x "$scratch/bin/curl"
cat > "$scratch/bin/node" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "$scratch/bin/node"
PATH="$scratch/bin:$PATH" "$repo/ops/bin/ogm-agent-probe" https://api.example.test:8443 "$scratch/cookie" > "$scratch/out"
grep -Fxq 'anonymous POST /api/v1/game-drafts -> 403' "$scratch/out"
grep -Fxq 'qa-player POST /api/v1/game-drafts -> 403' "$scratch/out"
if grep -q 'test-secret' "$scratch/out"; then exit 1; fi
if PATH="$scratch/bin:$PATH" FAKE_AGENT_STATUS=200 "$repo/ops/bin/ogm-agent-probe" https://api.example.test:8443 "$scratch/cookie" > /dev/null; then exit 1; fi
if PATH="$scratch/bin:$PATH" FAKE_ROLE=creator "$repo/ops/bin/ogm-agent-probe" https://api.example.test:8443 "$scratch/cookie" > /dev/null 2>&1; then exit 1; fi
printf 'agent-probe: ok\n'
