import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { currentPublishedBuild } from '../../src/artifacts/published.js';
import { publishStaged, stageArtifact } from '../../src/builds/publish.js';
import { makeApp } from '../helpers.js';
import { list, SNIVEL } from '../private-assets-fixture.js';
import { builtFiles, CHECK_ID, ids, SHA, world } from './fixtures.js';

async function upload(deps: ReturnType<typeof world>['deps'], restricted: boolean) {
  const dir = builtFiles();
  if (restricted) {
    writeFileSync(
      join(dir, 'loading-assets.json'),
      JSON.stringify({ assets: [{ id: SNIVEL, rights: { audience: 'private', redistribution: 'none' } }] }),
    );
  }
  const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']);
  await stageArtifact(deps, ids.job, SHA, archive, CHECK_ID);
  return publishStaged(deps, ids.job);
}

it('leaves the preceding legacy build playable when a listed upload has restricted assets', async () => {
  const { deps } = world();
  deps.config.artifactReleaseGate = false;
  deps.config.instanceAudience = 'public';
  const previous = await upload(deps, false);
  expect(previous?.state).toBe('done');
  if (previous?.state !== 'done') throw new Error('expected a playable build');

  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  deps.db.update(schema.jobs).set({ state: 'running' }).where(eq(schema.jobs.id, ids.job)).run();
  const refused = await upload(deps, true);
  expect(currentPublishedBuild(deps, ids.game)).toBe(previous.buildId);
  expect(refused).toMatchObject({ state: 'failed', reason: 'asset_rights' });
});

it('refuses to list a restricted legacy build that has no release pointer', async () => {
  const { deps } = world();
  deps.config.artifactReleaseGate = false;
  deps.config.instanceAudience = 'public';
  expect(await upload(deps, true)).toMatchObject({ state: 'done' });
  expect(currentPublishedBuild(deps, ids.game)).toBeDefined();
  const { app } = await makeApp(deps);
  const reflected = await list(app);
  expect(reflected.status).toBe(409);
  expect(await reflected.json()).toMatchObject({ details: { assets: [SNIVEL] } });
});
