// Dedicated local harness for probe-style-authorize.ts; start once per measurement.
import { serve } from '@hono/node-server';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { ensureMainBranch } from '../src/design/store.js';
import { createApp } from '../src/app/app.js';
import { catalogRoutes } from '../src/catalog/routes.js';
import artifactRoutes from '../src/artifacts/routes.js';
import { makeDeps } from '../test/helpers.js';

const [assetsRoot, portArg] = process.argv.slice(2);
const port = Number(portArg);
if (!assetsRoot || !Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Expected assets root and port');
const deps = makeDeps();
const now = new Date().toISOString();
const gameId = 'g_probe';
const buildId = 'b_probe';
deps.db
  .insert(schema.games)
  .values({
    id: gameId,
    ownerId: 'u_probe',
    title: 'Probe',
    visibility: 'listed',
    repoVisibility: 'public',
    createdAt: now,
  })
  .run();
ensureMainBranch(deps.sqlite, gameId, { id: 'branch_probe', now: new Date(now) });
const artifactPath = join(deps.config.gamesRoot, gameId, buildId);
mkdirSync(artifactPath, { recursive: true });
writeFileSync(join(artifactPath, '.complete'), 'complete');
deps.db
  .insert(schema.builds)
  .values({
    id: buildId,
    gameId,
    branchId: 'branch_probe',
    gitSha: 'a'.repeat(40),
    sdkVersion: '1',
    saveSchemaVersion: 1,
    achievementCatalogHash: 'b'.repeat(64),
    status: 'tested',
    artifact: 'present',
    artifactPath,
    createdAt: now,
  })
  .run();
deps.db
  .insert(schema.overrideSnapshots)
  .values({
    id: 'snapshot_probe',
    gameId,
    branchId: 'branch_probe',
    buildId,
    headRev: 0,
    sha256: 'b'.repeat(64),
    entriesJson: '[]',
    entityOpsJson: '[]',
    createdAt: now,
  })
  .run();
deps.db
  .insert(schema.releases)
  .values({
    id: 'release_probe',
    gameId,
    seq: 1,
    version: '1',
    buildId,
    snapshotId: 'snapshot_probe',
    gitTag: 'probe',
    kind: 'publish',
    changelogJson: '[]',
    publishedBy: 'u_probe',
    publishedAt: now,
  })
  .run();
deps.db.update(schema.games).set({ publishedReleaseId: 'release_probe' }).where(eq(schema.games.id, gameId)).run();
const app = createApp(deps);
let claimed = false;
let built = false;
app.post('/__style-probe/claim', (c) => {
  if (claimed) return c.text('Already claimed', 409);
  claimed = true;
  return c.text('Claimed');
});
app.use('/api/catalog/style-families', async (c, next) => {
  if (!claimed || built) return c.text('Probe already used or not claimed', 409);
  built = true;
  await next();
});
app.route('/api/catalog', catalogRoutes({ assetsRoot }));
app.route('/api/v1/artifacts', artifactRoutes);
serve({ fetch: app.fetch, hostname: '127.0.0.1', port });
