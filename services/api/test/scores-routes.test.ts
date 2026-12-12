import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ScoreListResponseSchema, type WebScoreSubmit } from '@ogm/contracts/scores';
import { schema } from '@ogm/db';
import { buildDir } from '@ogm/games-host/layout';
import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp } from './helpers.js';
import { ids, insertBuild, setup } from './release-fixtures.js';

const other = 'u_01ARZ3NDEKTSV4RRFFQ69G5FAW';
const firstId = 'web_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const secondId = 'web_01ARZ3NDEKTSV4RRFFQ69G5FAW';
const thirdId = 'web_01ARZ3NDEKTSV4RRFFQ69G5FAX';
const path = `/api/v1/games/${ids.game}/scores`;
const body = { id: firstId, board: 'high', value: 100, buildId: ids.build };

async function scoreApp() {
  const { deps, source } = setup();
  deps.config.artifactReleaseGate = true;
  installUsers(deps, [
    {
      kind: 'user',
      userId: ids.user,
      displayName: 'Creator',
      email: 'creator@example.test',
      capability: 'creator',
      platformRole: 'none',
    },
    {
      kind: 'user',
      userId: other,
      displayName: 'Mia',
      email: 'mia@example.test',
      capability: 'player',
      platformRole: 'none',
    },
  ]);
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
  const publishedAt = new Date(Date.now() - 30 * 60_000).toISOString();
  for (const buildId of [ids.build, ids.build2]) {
    writeFileSync(
      join(buildDir(deps.config.gamesRoot, ids.game, buildId), 'manifest.json'),
      JSON.stringify({
        id: 'score-game',
        sdk: '^1.0.0',
        title: 'Castle',
        inputs: { actions: {} },
        presentation: { orientation: 'any', minLogical: { w: 320, h: 240 }, fit: 'responsive' },
        view: 'fixed',
        dimension: '2d',
        capabilities: [],
        palette: { categories: [], items: [] },
        tools: [],
        gizmos: {},
        saves: false,
        overrides: { aliases: {}, retired: [] },
        scoreboards: [
          { key: 'high', title: 'High score', order: 'desc', unit: 'points', max: 9000 },
          { key: 'time', title: 'Fastest time', order: 'asc', unit: 'ms' },
        ],
      }),
    );
  }
  function publish(buildId: string, seq: number) {
    const snapshotId = `snapshot-${seq}`;
    const releaseId = `release-${seq}`;
    deps.db
      .insert(schema.overrideSnapshots)
      .values({
        id: snapshotId,
        gameId: ids.game,
        branchId: ids.main,
        buildId,
        headRev: 0,
        sha256: '1'.repeat(64),
        entriesJson: '[]',
        entityOpsJson: '[]',
        createdAt: publishedAt,
      })
      .run();
    deps.db
      .insert(schema.releases)
      .values({
        id: releaseId,
        gameId: ids.game,
        seq,
        version: `${seq}.0.0`,
        buildId,
        snapshotId,
        gitTag: `game/v${seq}.0.0`,
        kind: 'publish',
        changelogJson: '{}',
        publishedBy: ids.user,
        publishedAt,
      })
      .run();
    deps.db.update(schema.games).set({ publishedReleaseId: releaseId }).run();
  }
  publish(ids.build, 1);
  const { app } = await makeApp(deps);
  const submit = (input: WebScoreSubmit = body, user: string = ids.user, expectedAccount?: string) =>
    app.request(path, {
      method: 'POST',
      body: JSON.stringify(input),
      headers: {
        ...asUser(user),
        'content-type': 'application/json',
        ...(expectedAccount ? { 'x-ogm-score-account': expectedAccount } : {}),
      },
    });
  const scores = (query: string, user: string = ids.user) => app.request(`${path}?${query}`, { headers: asUser(user) });
  return { app, deps, publish, submit, scores };
}

it('persists a published score, replays the same content and reports the best after a fresh request', async () => {
  const { app, deps, scores, submit } = await scoreApp();
  const run = { durationMs: 2000, difficulty: 'expert' };
  const created = await submit({ ...body, run });
  expect(created.status).toBe(200);
  expect(await created.json()).toEqual({ id: firstId, status: 'accepted', personalBest: true, rank: 1, flags: [] });
  const replay = await app.request(path, {
    method: 'POST',
    body: JSON.stringify({
      value: body.value,
      buildId: body.buildId,
      id: body.id,
      board: body.board,
      run: { difficulty: run.difficulty, durationMs: run.durationMs },
    }),
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
  });
  expect(await replay.json()).toMatchObject({ status: 'duplicate' });
  const changed = await submit({ ...body, run, value: 110 });
  expect(changed.status).toBe(409);
  expect(await changed.json()).toMatchObject({ error: 'id_reused' });
  expect(deps.db.select().from(schema.gameScores).all()).toEqual([
    expect.objectContaining({
      value: 100,
      releaseId: 'release-1',
      signature: 'session',
      accountUserId: ids.user,
      runJson: JSON.stringify(run),
    }),
  ]);
  const reload = await scores('board=high&limit=1');
  expect(reload.status).toBe(200);
  expect(ScoreListResponseSchema.parse(await reload.json())).toMatchObject({
    entries: [{ player: 'Creator', value: 100, rank: 1 }],
    mine: { value: 100, rank: 1 },
  });
  const gameList = await app.request('/api/v1/games', { headers: asUser(ids.user) });
  expect(await gameList.json()).toMatchObject({
    games: [{ id: ids.game, bestScore: { title: 'High score', value: 100 } }],
  });
});

it('gates writes on published builds and game access and permits the recent previously published build', async () => {
  const { app, deps, publish, submit } = await scoreApp();
  const draft = await submit({ ...body, buildId: ids.build2 });
  expect(draft.status).toBe(422);
  expect(await draft.json()).toMatchObject({ error: 'not_published' });
  expect((await submit(body, other)).status).toBe(404);
  expect((await app.request(`${path}?board=high`)).status).toBe(401);
  expect((await submit(body, ids.user, other)).status).toBe(409);
  expect(
    (
      await app.request(`${path}?board=high`, {
        headers: { ...asUser(ids.user), 'x-ogm-score-account': other },
      })
    ).status,
  ).toBe(409);
  expect((await submit({ ...body, board: 'unknown' })).status).toBe(422);
  expect(deps.db.select().from(schema.gameScores).all()).toHaveLength(0);
  publish(ids.build2, 2);
  expect((await submit()).status).toBe(200);
});

it('keeps flagged runs in the personal list and ranks only visible runs in household results', async () => {
  const { deps, scores, submit } = await scoreApp();
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  expect((await submit()).status).toBe(200);
  expect((await submit({ ...body, id: secondId, value: 150 }, other)).status).toBe(200);
  const flagged = await submit({ ...body, id: thirdId, value: 9999 });
  expect(await flagged.json()).toMatchObject({ status: 'flagged', personalBest: false, flags: ['implausible_value'] });
  expect(await (await scores('board=high&scope=household')).json()).toMatchObject({
    entries: [
      { value: 150, rank: 1 },
      { value: 100, rank: 2 },
    ],
    mine: { value: 9999 },
  });
  expect(await (await scores('board=high&scope=mine')).json()).toMatchObject({
    entries: [{ value: 9999, flagged: true }, { value: 100 }],
  });
  expect((await scores('board=high&limit=51')).status).toBe(400);
});

it('ranks faster times first and limits submissions per game and account', async () => {
  const { scores, submit } = await scoreApp();
  await submit({ ...body, board: 'time', value: 9000 });
  await submit({ ...body, id: secondId, board: 'time', value: 8000 });
  expect(await (await scores('board=time&scope=household')).json()).toMatchObject({
    entries: [
      { value: 8000, rank: 1 },
      { value: 9000, rank: 2 },
    ],
  });
  for (let index = 0; index < 28; index++) {
    expect((await submit({ ...body, board: 'time', value: 9000 })).status).toBe(200);
  }
  expect((await submit({ ...body, board: 'time', value: 9000 })).status).toBe(429);
});
