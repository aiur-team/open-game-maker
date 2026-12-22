import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { currentPublishedBuild } from '../../src/artifacts/published.js';
import { publishStaged, stageArtifact } from '../../src/builds/publish.js';
import { recordFileGrants } from '../../src/games/file-grants.js';
import { PUBLISH_ACTOR } from '../../src/app/internal-auth.js';
import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { builtFiles, CHECK_ID, ids, SHA, world } from './fixtures.js';

/* #3660: whether a build used host file grants is the word of `gm publish` on the host, never of a game's own job. */

beforeEach(() => vi.stubEnv('HOME', testTempDir('ogm-build-grants-')));
afterEach(() => vi.unstubAllEnvs());

type Deps = ReturnType<typeof world>['deps'];

async function upload(deps: Deps, creatorId: string, hostFileGrants?: unknown) {
  deps.db.update(schema.jobs).set({ creatorId, state: 'running' }).where(eq(schema.jobs.id, ids.job)).run();
  const dir = builtFiles();
  writeFileSync(
    join(dir, '.ogm-release-notes.json'),
    JSON.stringify({ baseReleaseId: null, baseSha: null, entries: [], hostFileGrants }),
  );
  await stageArtifact(
    deps,
    ids.job,
    SHA,
    execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']),
    CHECK_ID,
  );
  return publishStaged(deps, ids.job);
}

const records = (deps: Deps) =>
  deps.db
    .select()
    .from(schema.builds)
    .all()
    .map((build) => (JSON.parse(build.releaseNotesJson ?? '{}') as { hostFileGrants?: boolean }).hostFileGrants);

const remembered = (deps: Deps) =>
  deps.db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, `host-file-grants:${ids.game}`))
    .all().length;

it("refuses a build whose record comes from a game's own job, whatever it claims", async () => {
  const { deps } = world();
  for (const claim of [false, true])
    expect(await upload(deps, ids.user, claim)).toEqual({ state: 'failed', reason: 'release_notes_invalid' });
  expect(await upload(deps, PUBLISH_ACTOR, 'no')).toEqual({ state: 'failed', reason: 'release_notes_invalid' });
  expect(records(deps)).toEqual([]);
  expect(remembered(deps)).toBe(0);
  expect(await upload(deps, ids.user)).toMatchObject({ state: 'done' });
});

it('keeps the record of the publisher with the build, and remembers the game once one used a grant', async () => {
  const { deps } = world();
  expect(await upload(deps, PUBLISH_ACTOR, false)).toMatchObject({ state: 'done' });
  expect([records(deps), remembered(deps)]).toEqual([[false], 0]);
  expect(await upload(deps, PUBLISH_ACTOR, true)).toMatchObject({ state: 'done' });
  expect([records(deps), remembered(deps)]).toEqual([[false, true], 1]);
});

it('leaves the last build playable when a listed game uploads one that may hold granted files', async () => {
  const { deps } = world();
  deps.config.artifactReleaseGate = false;
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  // The build itself is accepted here; the automatic release after it needs a design this fixture lacks.
  const accepted = { state: 'failed', reason: 'auto_publish_failed' };
  const refused = { state: 'failed', reason: 'asset_rights' };
  const served = () => currentPublishedBuild(deps, ids.game);

  // An ordinary listed game keeps publishing builds without a record.
  expect(await upload(deps, ids.user)).toMatchObject(accepted);
  const previous = served();
  expect(previous).toBeDefined();
  recordFileGrants(deps.db, ids.game);
  expect(await upload(deps, ids.user)).toMatchObject(refused);
  expect(await upload(deps, PUBLISH_ACTOR, true)).toMatchObject(refused);
  expect(served()).toBe(previous);
  expect(await upload(deps, PUBLISH_ACTOR, false)).toMatchObject(accepted);
  expect(served()).not.toBe(previous);
});
