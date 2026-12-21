#!/usr/bin/env bash
# Builds both Railway images, runs them together with fixture env (the API in the prod role), and checks that the QA
# fixture user gets a room grant the rooms container accepts. Prints the image sizes. On the NUC run it in the heavy
# slice: systemd-run --user --scope --slice=ogm-heavy.slice ops/railway/compose-test.sh
# Needs docker with compose and `pnpm install` on the host (the client uses services/rooms' @colyseus/sdk).
set -euo pipefail

dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
compose=(docker compose -f "$dir/compose.yaml")
trap '"${compose[@]}" down -v --remove-orphans >/dev/null 2>&1' EXIT

"${compose[@]}" build
"${compose[@]}" up -d
for port in 18300 18302; do
  for _ in $(seq 60); do
    curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1 && break
    sleep 1
  done
  curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null || { "${compose[@]}" logs; exit 1; }
  printf 'PASS health on %s\n' "$port"
done
"${compose[@]}" exec -T api node smoke-seed.mjs |
  node "$dir/smoke-client.mjs" http://127.0.0.1:18300 http://127.0.0.1:18302
docker image ls --format '{{.Repository}}:{{.Tag}} {{.Size}}' ogm-api:local
docker image ls --format '{{.Repository}}:{{.Tag}} {{.Size}}' ogm-rooms:local
