#!/usr/bin/env bash
set -euo pipefail
test_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
repo=$(git -C "$test_dir" rev-parse --show-toplevel)
scratch=$(mktemp -d)
cleanup() {
  rm -f -- "$scratch"/identity "$scratch"/deployment "$scratch"/state/game-health-results/* "$scratch"/state/release-checks/failures/*
  rmdir -- "$scratch"/state/game-health-results "$scratch"/state/release-checks/failures "$scratch"/state/release-checks "$scratch"/state "$scratch" 2>/dev/null || true
}
trap cleanup EXIT
export OGM_QA_ROOT=$scratch/state OGM_QA_HEALTH_IDENTITY_CMD=$scratch/identity IDENTITY_FILE=$scratch/deployment
cat > "$scratch/identity" <<'SH'
#!/usr/bin/env bash
cat "$IDENTITY_FILE"
SH
chmod +x "$scratch/identity"
printf '%040d %040d %040d\n' 1 2 3 > "$IDENTITY_FILE"
node --input-type=module - "$repo" <<'JS'
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
const repo = process.argv[2];
const { HealthState, healthIdentity } = await import(pathToFileURL(`${repo}/ops/bin/game-health-state.ts`));
const { ReleaseCheckHost } = await import(pathToFileURL(`${repo}/ops/bin/release-check-host.ts`));
let posts = 0;
const server = createServer((req, res) => { posts++; res.writeHead(503).end(); });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  const state = new HealthState(await healthIdentity());
  const host = new ReleaseCheckHost(repo, { OGM_API_PORT: String(server.address().port), OGM_INTERNAL_TOKEN: 'test' });
  await assert.rejects(host.failure({ gameId: 'g', slug: 'g', buildId: 'b', releaseId: 'r', healthDeployment: state.deployment() }, true));
  writeFileSync(process.env.IDENTITY_FILE, `${'4'.repeat(40)} ${'2'.repeat(40)} ${'3'.repeat(40)}\n`);
  assert.equal(await host.retryFailures(), true);
  assert.equal(posts, 1, 'a new deployment cannot replay an old rollback verdict');
  const identityA = `${'1'.repeat(40)} ${'2'.repeat(40)} ${'3'.repeat(40)}`;
  const identityB = `${'4'.repeat(40)} ${'2'.repeat(40)} ${'3'.repeat(40)}`;
  writeFileSync(process.env.IDENTITY_FILE, `${identityA}\n`);
  const oldState = new HealthState(identityA);
  await assert.rejects(host.failure({ gameId: 'g', slug: 'g', buildId: 'b', releaseId: 'r', healthDeployment: oldState.deployment() }, true));
  const staleRetry = host.retryFailures();
  writeFileSync(process.env.IDENTITY_FILE, `${identityB}\n`);
  const newState = new HealthState(identityB);
  const newVerdict = host.failure({ gameId: 'g', slug: 'g', buildId: 'b', releaseId: 'r', healthDeployment: newState.deployment() }, true).catch(() => undefined);
  await Promise.all([staleRetry, newVerdict]);
  assert.equal(host.pendingLive('g', 'b', 'r', newState.deployment()), true,
    'discarding a stale verdict cannot delete a newer deployment verdict');
} finally {
  await new Promise((resolve) => server.close(resolve));
}
JS
printf 'qa-game-health-verdict: ok\n'
