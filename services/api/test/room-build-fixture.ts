import { schema } from '@ogm/db';
import { expect, vi } from 'vitest';

import * as authRoutes from '../src/auth/routes.js';
import { createRoomInvitation } from '../src/rooms/rooms.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

/* #4206: a game released once, three players and a room, for the tests of the builds a room holds. */

const user = (name: string, capability: 'creator' | 'player'): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.test`,
  displayName: name,
  platformRole: 'none',
  capability,
});
export const host = user('host', 'creator');
export const friend = user('friend', 'player');
export const stranger = user('stranger', 'player');

export const allowed = [200, 200, 200];
export const refused = [404, 404, 404];

export async function world(options: { gate?: boolean; visibility?: 'listed' | 'private' } = {}) {
  // Releases carry the real time less `clock.ago`: how long a room holds a replaced build counts from its replacement.
  const clock = { ago: 0 };
  const { deps, source } = setup({ now: () => new Date(Date.now() - clock.ago) });
  // A grant rechecks the session: a test user has one exactly while they send their header.
  const getSession = async ({ headers }: { headers: Headers }) => {
    const id = headers.get('x-test-user');
    return { user: { id }, session: { id: `session-${id}` } };
  };
  vi.spyOn(authRoutes, 'authContextFor').mockReturnValue({ auth: { api: { getSession } } } as unknown as NonNullable<
    ReturnType<typeof authRoutes.authContextFor>
  >);
  installUsers(deps, [host, friend, stranger]);
  Object.assign(deps.config, {
    artifactReleaseGate: options.gate ?? true,
    playTokenSecret: 'play-token-secret-of-at-least-32-bytes',
  });
  deps.db
    .update(schema.games)
    .set({ visibility: options.visibility ?? 'listed' })
    .run();
  insertBuild(deps, source, { createdAt: new Date(Date.now() - 3_600_000).toISOString() });
  insertBuild(deps, source, { id: ids.build2, createdAt: new Date(Date.now() - 1_800_000).toISOString() });
  const { app } = await makeApp(deps);
  expect((await publish(app)).status).toBe(201);
  const game = `/api/v1/games/${ids.game}`;
  const json = { 'content-type': 'application/json' };
  const plays = async (who: TestUser, build: string) => [
    (await app.request(`${game}/scene-access?build=${build}`, { headers: asUser(who.userId) })).status,
    (
      await app.request(`${game}/play-token`, {
        method: 'POST',
        headers: { ...asUser(who.userId), ...json },
        body: JSON.stringify({ buildId: build }),
      })
    ).status,
    (
      await app.request('/api/v1/artifacts/access', {
        method: 'POST',
        headers: { ...asUser(who.userId), ...json },
        body: JSON.stringify({ gameId: ids.game, buildId: build }),
      })
    ).status,
  ];
  const openRoom = async (initialPhase: 'playing' | 'editing' = 'playing', buildId: string = ids.build) => {
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: ids.game,
        branchId: ids.main,
        buildId,
        ownerId: host.userId,
        initialPhase,
        createdAt: new Date().toISOString(),
      })
      .run();
    // The last part of the link is the reference to join by, whichever kind of link the room hands out.
    return (await createRoomInvitation(deps, host, 'room-1', {})).url.split('/').at(-1)!;
  };
  const join = (who: TestUser, reference: string) =>
    app.request(`/api/v1/join/${reference}`, { headers: asUser(who.userId) });
  return { deps, source, app, clock, plays, openRoom, join };
}
