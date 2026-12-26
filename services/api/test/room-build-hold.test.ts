import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { canStartBuild } from '../src/artifacts/grants.js';
import * as authRoutes from '../src/auth/routes.js';
import { buildReferences } from '../src/releases/gc.js';
import { createRoomInvitation, recordRoomEnded } from '../src/rooms/rooms.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { ids, insertBuild, publish, setup } from './release-fixtures.js';

/* #4206: a release must not break the rooms open on the version before. */

const user = (name: string, capability: 'creator' | 'player'): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.test`,
  displayName: name,
  platformRole: 'none',
  capability,
});
const host = user('host', 'creator');
const friend = user('friend', 'player');
const stranger = user('stranger', 'player');

afterEach(() => vi.restoreAllMocks());

async function world() {
  const { deps, source } = setup();
  // A grant rechecks the session: a test user has one exactly while they send their header.
  const getSession = async ({ headers }: { headers: Headers }) => {
    const id = headers.get('x-test-user');
    return { user: { id }, session: { id: `session-${id}` } };
  };
  vi.spyOn(authRoutes, 'authContextFor').mockReturnValue({ auth: { api: { getSession } } } as unknown as NonNullable<
    ReturnType<typeof authRoutes.authContextFor>
  >);
  installUsers(deps, [host, friend, stranger]);
  Object.assign(deps.config, { artifactReleaseGate: true, playTokenSecret: 'play-token-secret-of-at-least-32-bytes' });
  deps.db.update(schema.games).set({ visibility: 'listed' }).run();
  insertBuild(deps, source);
  insertBuild(deps, source, { id: ids.build2 });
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
  const openRoom = async () => {
    deps.db
      .insert(schema.rooms)
      .values({
        id: 'room-1',
        gameId: ids.game,
        branchId: ids.main,
        buildId: ids.build,
        ownerId: host.userId,
        initialPhase: 'playing',
        createdAt: new Date().toISOString(),
      })
      .run();
    // The last part of the link is the reference to join by, whichever kind of link the room hands out.
    return (await createRoomInvitation(deps, host, 'room-1', {})).url.split('/').at(-1)!;
  };
  const join = (who: TestUser, reference: string) =>
    app.request(`/api/v1/join/${reference}`, { headers: asUser(who.userId) });
  return { deps, app, plays, openRoom, join };
}

const allowed = [200, 200, 200];
const refused = [404, 404, 404];

describe('a build with an open room on it (#4206)', () => {
  it('stays playable for the room after a new release, and for nobody else', async () => {
    const { deps, app, plays, openRoom, join } = await world();
    const invite = await openRoom();
    expect((await publish(app, ids.build2)).status).toBe(201);

    // The host reloads the room's page: the room's build still loads.
    expect(await plays(host, ids.build)).toEqual(allowed);
    // A friend opens the invite after the release and gets the room's build.
    const joined = await join(friend, invite);
    expect(joined.status).toBe(200);
    expect(((await joined.json()) as { pin: { buildId: string } }).pin.buildId).toBe(ids.build);
    expect(await plays(friend, ids.build)).toEqual(allowed);
    // Without a seat the old build stays closed, and nobody starts a new room on it.
    expect(await plays(stranger, ids.build)).toEqual(refused);
    const game = deps.db.select().from(schema.games).get()!;
    expect(canStartBuild(deps, game, host, ids.build)).toBe(false);
    expect(buildReferences(deps, ids.build)).toContain('open room');
  });

  it('is refused as before once the room has ended', async () => {
    const { deps, app, plays, openRoom, join } = await world();
    const invite = await openRoom();
    expect((await join(friend, invite)).status).toBe(200);
    expect((await publish(app, ids.build2)).status).toBe(201);
    expect(await plays(friend, ids.build)).toEqual(allowed);

    recordRoomEnded(deps, 'room-1', { reason: 'finished', endedAt: new Date().toISOString() });
    for (const who of [host, friend, stranger]) expect(await plays(who, ids.build)).toEqual(refused);
    expect(buildReferences(deps, ids.build)).not.toContain('open room');
  });

  it('changes nothing for a game without open rooms', async () => {
    const { app, plays } = await world();
    expect((await publish(app, ids.build2)).status).toBe(201);
    for (const who of [host, friend, stranger]) {
      expect(await plays(who, ids.build)).toEqual(refused);
      expect(await plays(who, ids.build2)).toEqual(allowed);
    }
  });

  it('is revoked at once when the game is taken down', async () => {
    const { deps, app, plays, openRoom } = await world();
    await openRoom();
    expect((await publish(app, ids.build2)).status).toBe(201);
    deps.db.update(schema.games).set({ delistedAt: new Date().toISOString() }).run();
    expect(await plays(host, ids.build)).toEqual(refused);
  });
});
