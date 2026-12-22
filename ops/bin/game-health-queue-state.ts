import { join } from 'node:path';

import { healthRows, unavailableBuildKey } from './game-health-inventory.ts';
import { hasPendingRepairs } from './game-health-report.ts';
import { devices, HealthState, healthHolds, healthIdentity, roles } from './game-health-state.ts';
import { readApiEnv } from './release-check-host.ts';

async function hasWork(): Promise<boolean> {
  if (hasPendingRepairs()) return true;
  const args = process.argv.slice(2);
  if (!((args.length === 2 || args.length === 6) && args[0] === '--repo')) return true;
  const game = args.length === 6 && args[2] === '--game' ? args[3] : undefined;
  const build = args.length === 6 && args[4] === '--build' ? args[5] : undefined;
  if (args.length === 6 && (!game || !build)) return true;
  const api = readApiEnv();
  if (!api.OGM_DATA_DIR) return true;
  const holds = healthHolds();
  const { rows, deferred } = healthRows(
    join(api.OGM_DATA_DIR, 'ogm.sqlite3'),
    api.OGM_ARTIFACT_RELEASE_GATE === 'true' || api.OGM_ARTIFACT_RELEASE_GATE === '1',
    game,
    build,
    holds,
  );
  if (deferred) return false;
  if (!rows.length) return true;
  const state = new HealthState(await healthIdentity(), { readOnly: true });
  for (const row of rows) {
    if (holds.includes(row.id) || (row.slug && holds.includes(row.slug))) continue;
    const selectedBuild = row.build;
    if (!selectedBuild) {
      if (state.needsWork(unavailableBuildKey(row))) return true;
      continue;
    }
    for (const role of roles)
      for (const device of devices)
        if (state.needsWork({ game: row.id, build: selectedBuild, release: row.releaseId || '', role, device }))
          return true;
  }
  return false;
}

hasWork()
  .then((needed) => {
    process.exitCode = needed ? 1 : 0;
  })
  .catch(() => {
    // Unknown deployment or inventory must still be queued and surfaced by the runner.
    process.exitCode = 1;
  });
