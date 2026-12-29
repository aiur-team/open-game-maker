import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildReferences } from '../src/releases/gc.js';
import { createRoom, revokeRoomAccess } from '../src/rooms/rooms.js';
import { allowed, friend, host, refused, world } from './room-build-fixture.js';
import { ids, insertBuild, publish } from './release-fixtures.js';

/* #4206: what ends the hold of a room on a replaced build besides the room's own end. */

afterEach(() => vi.restoreAllMocks());

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const build3 = 'build_three';

/** A relay that lost every room it had and makes new ones. */
const lostRelay = (async (input: string | URL | Request) => {
  const url = String(input);
  if (url.endsWith('/internal/rooms')) return Response.json({ roomId: 'room-2' });
  if (url.includes('/options')) return new Response('', { status: 404 });
  return new Response('', { status: 503 });
}) as typeof fetch;

/** A newer build on main, the way a publish or an editor's build moves it. */
function newMainBuild(made: Awaited<ReturnType<typeof world>>, createdAt = ago(0)) {
  insertBuild(made.deps, made.source, { id: build3, createdAt });
  made.deps.db.update(schema.branches).set({ latestBuildId: build3 }).run();
}

describe('a room whose end never comes (#4206)', () => {
  it('holds the replaced build for a day at most, and so does build retention', async () => {
    const made = await world();
    const { deps, app, clock, plays, openRoom, join } = made;
    expect((await join(friend, await openRoom())).status).toBe(200);
    clock.ago = 25 * HOUR;
    expect((await publish(app, ids.build2)).status).toBe(201);
    // Both builds, and the room on the first, were made before that release, so more than a day ago too.
    const madeAt = (id: string, createdAt: string) =>
      deps.db.update(schema.builds).set({ createdAt }).where(eq(schema.builds.id, id)).run();
    madeAt(ids.build, ago(27 * HOUR));
    madeAt(ids.build2, ago(26 * HOUR));
    deps.db
      .update(schema.rooms)
      .set({ createdAt: ago(28 * HOUR) })
      .run();
    expect(await plays(friend, ids.build)).toEqual(refused);
    expect(buildReferences(deps, ids.build)).not.toContain('open room');
  });

  it('ends when its host starts on the new build after the relay lost the room', async () => {
    const { deps, app, plays, openRoom, join } = await world();
    expect((await join(friend, await openRoom())).status).toBe(200);
    expect((await publish(app, ids.build2)).status).toBe(201);
    expect(await plays(friend, ids.build)).toEqual(allowed);
    const room = { gameId: ids.game, branchId: ids.main, buildId: ids.build2, initialPhase: 'playing' as const };
    expect((await createRoom(deps, host, room, Date.now(), lostRelay)).roomId).toBe('room-2');
    // createRoom does not wait for the relay to answer about the host's old rooms.
    await vi.waitFor(async () => expect(await plays(friend, ids.build)).toEqual(refused));
  });

  it('drops a removed player even when the relay cannot be reached', async () => {
    const { deps, app, plays, openRoom, join } = await world();
    expect((await join(friend, await openRoom())).status).toBe(200);
    expect((await publish(app, ids.build2)).status).toBe(201);
    const revoke = revokeRoomAccess(deps, host, 'room-1', { userId: friend.userId }, Date.now(), lostRelay);
    await expect(revoke).rejects.toMatchObject({ status: 503 });
    expect(await plays(friend, ids.build)).toEqual(refused);
    expect(await plays(host, ids.build)).toEqual(allowed);
  });

  it('keeps the build of an open room for retention while the only newer build failed', async () => {
    const { deps, source, openRoom } = await world();
    await openRoom();
    deps.db
      .update(schema.builds)
      .set({ createdAt: ago(31 * HOUR) })
      .where(eq(schema.builds.id, ids.build))
      .run();
    insertBuild(deps, source, { id: build3, status: 'failed', createdAt: ago(30 * HOUR) });
    expect(buildReferences(deps, ids.build)).toContain('open room');
  });
});

describe('a room on a build players never had, release gate off (#4206)', () => {
  it('holds nothing for a game that plays its release when main moves past a refused build', async () => {
    const made = await world({ gate: false });
    const { deps, plays, openRoom, join } = made;
    // The release of build2 was refused: main has it, players stay on build1.
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).run();
    expect((await join(friend, await openRoom('playing', ids.build2))).status).toBe(200);
    newMainBuild(made);
    expect(await plays(friend, ids.build2)).toEqual(refused);
    expect(await plays(friend, ids.build)).toEqual(allowed);
  });

  it('holds nothing for a private game whose release of the build was rolled back', async () => {
    const made = await world({ gate: false, visibility: 'private' });
    const { deps, app, plays, openRoom, join } = made;
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: friend.userId }).run();
    expect((await publish(app, ids.build2)).status).toBe(201);
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).run();
    expect((await join(friend, await openRoom('playing', ids.build2))).status).toBe(200);
    const [first, second] = deps.db.select().from(schema.releases).orderBy(schema.releases.seq).all();
    // The owner rolls the release back to build1; main still has build2 until its next build.
    const rollback = {
      ...first!,
      id: 'release-rollback',
      seq: 3,
      gitTag: 'rollback-3',
      kind: 'rollback' as const,
      restoresReleaseId: first!.id,
      predecessorReleaseId: second!.id,
      publishedAt: ago(0),
    };
    deps.db.insert(schema.releases).values(rollback).run();
    deps.db.update(schema.games).set({ publishedReleaseId: rollback.id }).run();
    newMainBuild(made);
    expect(await plays(friend, ids.build2)).toEqual(refused);
  });
});
