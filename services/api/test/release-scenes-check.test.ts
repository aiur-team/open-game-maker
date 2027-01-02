import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { recordReleasePass } from '../src/releases/release-check-store.js';
import { asUser, INTERNAL_TOKEN } from './helpers.js';
import { ids } from './release-fixtures.js';
import { game } from './release-scenes-fixture.js';

// #3947: with the release check on, releases of one build and design still differ in their scenes.

afterEach(() => {
  vi.restoreAllMocks();
});

async function checkedGame() {
  const world = await game();
  const { app, deps } = world;
  deps.db.update(schema.branches).set({ latestBuildId: ids.build }).where(eq(schema.branches.id, ids.main)).run();
  deps.config.gameReleaseCheck = true;
  recordReleasePass(deps, ids.build, 0);
  const verdict = async (body: { result: 'passed' | 'failed'; releaseId?: string; designRev?: number }) => {
    const answer = await app.request(`/internal/operator/games/castle-game/builds/${ids.build}/release-check`, {
      method: 'POST',
      headers: { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(answer.status).toBe(200);
    return (await answer.json()) as { publishResult: string; releaseId?: string };
  };
  const live = () => deps.db.select({ id: schema.games.publishedReleaseId }).from(schema.games).get()!.id;
  return { ...world, verdict, live };
}

it('steps back to the scenes before when a release fails for its new ones, and lets better ones through', async () => {
  const { paint, release, rollback, played, verdict, live } = await checkedGame();
  const good = paint('hall');
  const first = await release();
  const bad = paint('crypt');
  const second = await release();
  expect(await played()).toEqual([bad, good]);

  expect(await verdict({ result: 'failed', releaseId: second.id })).toMatchObject({ releaseId: first.id });
  expect(live()).toBe(first.id);
  expect(await played()).toEqual([good]);

  paint('crypt', { inPool: false });
  const third = paint('tower');
  await release();
  expect(await played()).toEqual([good, third]);
  await rollback(first.id);
  expect(await played()).toEqual([good]);
});

it('publishes the scenes of the press when it waited for the check', async () => {
  const { app, deps, paint, played, verdict, live } = await checkedGame();
  deps.sqlite.prepare("DELETE FROM app_meta WHERE key LIKE 'game-release-check%'").run();
  const pressed = paint('hall');
  const answer = await app.request(`/api/v1/games/${ids.game}/publish`, {
    method: 'POST',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ buildId: ids.build, rev: 0, liveReleaseId: live() }),
  });
  expect(answer.status, await answer.clone().text()).toBe(202);
  paint('hall');
  paint('crypt');
  expect(await verdict({ result: 'passed', designRev: 0 })).toMatchObject({ publishResult: 'published' });
  expect(await played()).toEqual([pressed]);
});
