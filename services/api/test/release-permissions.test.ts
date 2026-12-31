import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { agentFixture, GAME, OTHERS_GAME } from './agents.fixture.js';

/** What changes the version that players get, or puts one version's work into another. */
const releases: Record<string, (game: string) => [path: string, body: object]> = {
  publish: (game) => [`/games/${game}/publish`, { buildId: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV' }],
  'roll back': (game) => [`/games/${game}/rollback`, { releaseId: 'release-1' }],
  merge: (game) => [`/games/${game}/branches/main/merges`, { sourceBranchId: 'side' }],
  'land a merge': (game) => [`/games/${game}/branches/main/merges/m1/land`, { sessionId: 's', token: 't' }],
  'undo a merge': (game) => [`/games/${game}/branches/main/merges/m1/rollback`, { sessionId: 's', token: 't' }],
};

async function setup() {
  const world = await agentFixture();
  // The game belongs to `other`, who gave `user` the right to edit it.
  world.deps.db
    .insert(schema.gameAccess)
    .values({
      ...{ gameId: OTHERS_GAME, email: world.user.email, access: 'edit' as const },
      ...{ updatedBy: world.other.id, updatedAt: '2026-12-29' },
    })
    .run();
  const ask = async (headers: Record<string, string>, act: string, game: string) => {
    const [path, body] = releases[act]!(game);
    return (await world.send(path, headers, body)).status;
  };
  return { ...world, ask };
}

it.each(Object.keys(releases))('lets only the owner and an administrator %s', async (act) => {
  const { user, other, agent, role, ask, send } = await setup();
  const editorsAgent = await agent();
  const ownersAgent = await agent(other);

  expect((await send(`/games/${OTHERS_GAME}/releases`, user.headers)).status).toBe(200);
  expect(await ask(user.headers, act, OTHERS_GAME)).toBe(403);
  expect(await ask(editorsAgent.headers, act, OTHERS_GAME)).toBe(403);

  // Past the permission check, these stop at a build, a version or a merge that does not exist here.
  const passed = [400, 404, 409, 422];
  expect(passed).toContain(await ask(other.headers, act, OTHERS_GAME));
  expect(passed).toContain(await ask(ownersAgent.headers, act, OTHERS_GAME));
  // On a game of their own, a copy of another one too, the same maker is the owner.
  expect(passed).toContain(await ask(user.headers, act, GAME));
  expect(passed).toContain(await ask(editorsAgent.headers, act, GAME));

  role(user.email, 'admin');
  expect(passed).toContain(await ask(user.headers, act, OTHERS_GAME));
  expect(passed).toContain(await ask(editorsAgent.headers, act, OTHERS_GAME));
});
