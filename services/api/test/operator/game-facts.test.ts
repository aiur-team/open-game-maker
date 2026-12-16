import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { FsBaseDocSource } from '../../src/design/base-doc.js';
import { setReleaseRuntime } from '../../src/releases/routes.js';
import { asUser, INTERNAL_TOKEN, makeApp } from '../helpers.js';
import { ids, insertBuild, setup, sha } from '../release-fixtures.js';
import { makeUpload } from './release-check-fixture.js';

const game = '/internal/operator/games/castle-game';
const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };

it.each([
  [true, true],
  [false, false],
  [undefined, false],
])('reports whether the listed catalogue requires game grants (%s)', async (configured, requireGameGrants) => {
  const { deps } = setup();
  if (configured === undefined) delete deps.config.requireGameGrants;
  else deps.config.requireGameGrants = configured;
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  const { app } = await makeApp(deps);

  const response = await app.request(game, { headers });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ visibility: 'listed', requireGameGrants });
});

it.each([
  ['private', 'private'],
  ['public', 'public'],
  [undefined, 'public'],
] as const)('reports the instance audience (%s)', async (configured, instanceAudience) => {
  const { deps } = setup();
  deps.config.instanceAudience = configured;
  const { app } = await makeApp(deps);

  const response = await app.request(game, { headers });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ instanceAudience, game: { repoVisibility: 'private' } });
});

it('reports the serving build while a newer candidate is pending and after a rollback', async () => {
  const { deps, runtime } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  setReleaseRuntime(deps, { ...runtime, source: new FsBaseDocSource(deps.config.gamesRoot) });
  const { app } = await makeApp(deps);
  const upload = makeUpload(deps, app);
  const facts = async () => (await app.request(game, { headers })).json();
  const releaseId = async () => {
    const response = await app.request(`/api/v1/games/${ids.game}/published`, { headers: asUser(ids.user) });
    expect(response.status).toBe(200);
    return ((await response.json()) as { releaseId: string }).releaseId;
  };
  const verdict = async (
    buildId: string,
    body:
      | { result: 'passed'; designRev: number }
      | {
          result: 'failed';
          releaseId: string;
        },
  ) => {
    const response = await app.request(`${game}/builds/${buildId}/release-check`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
    return response.json();
  };

  const before = await upload('1'.repeat(40));
  expect(before.publishResult).toBe('published');
  const first = { id: before.buildId, gitSha: '1'.repeat(40), releaseId: await releaseId() };
  expect(await facts()).toMatchObject({ releaseState: 'released', servingBuild: first });

  deps.config.artifactReleaseGate = true;
  deps.config.gameReleaseCheck = true;
  const after = await upload('2'.repeat(40));
  expect(after.publishResult).toBe('pending');
  expect(await facts()).toMatchObject({ build: { id: after.buildId }, servingBuild: first });

  const branch = deps.db.select().from(schema.branches).where(eq(schema.branches.id, ids.main)).get()!;
  expect(await verdict(after.buildId, { result: 'passed', designRev: branch.headRev })).toMatchObject({
    publishResult: 'published',
  });
  const second = { id: after.buildId, gitSha: '2'.repeat(40), releaseId: await releaseId() };
  expect(await facts()).toMatchObject({ servingBuild: second });

  expect(await verdict(after.buildId, { result: 'failed', releaseId: second.releaseId })).toMatchObject({
    rolledBack: true,
  });
  expect(await facts()).toMatchObject({ servingBuild: first });
});

it('reports a playable main-branch build without claiming a release for it', async () => {
  const { deps, source } = setup();
  insertBuild(deps, source);
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  const { app } = await makeApp(deps);
  const facts = await app.request(game, { headers });
  expect(facts.status).toBe(200);
  expect(await facts.json()).toMatchObject({
    visibility: 'private',
    servingBuild: { id: ids.build, gitSha: sha, releaseId: null },
  });
});

it('follows the listed game release after a manual rollback with the artifact gate off', async () => {
  const { deps, runtime } = setup();
  deps.db.update(schema.games).set({ visibility: 'listed' }).where(eq(schema.games.id, ids.game)).run();
  setReleaseRuntime(deps, { ...runtime, source: new FsBaseDocSource(deps.config.gamesRoot) });
  const { app } = await makeApp(deps);
  const upload = makeUpload(deps, app);
  const playerHeaders = asUser(ids.user);
  const published = () => app.request(`/api/v1/games/${ids.game}/published`, { headers: playerHeaders });

  const before = await upload('1'.repeat(40));
  const first = (await (await published()).json()) as { releaseId: string };
  const after = await upload('2'.repeat(40));
  expect(after.publishResult).toBe('published');
  const rollback = await app.request(`/api/v1/games/${ids.game}/rollback`, {
    method: 'POST',
    headers: { ...playerHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ releaseId: first.releaseId }),
  });
  expect(rollback.status).toBe(201);
  const restored = (await rollback.json()) as { id: string };
  expect(await (await published()).json()).toMatchObject({ buildId: before.buildId, releaseId: restored.id });
  const facts = await app.request(game, { headers });
  expect(await facts.json()).toMatchObject({
    build: { id: after.buildId },
    servingBuild: { id: before.buildId, gitSha: '1'.repeat(40), releaseId: restored.id },
  });
});
