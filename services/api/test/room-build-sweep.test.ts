import { schema } from '@ogm/db';
import { eq, isNull } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildReferences } from '../src/releases/gc.js';
import { endLostPlayingRooms } from '../src/rooms/play-access.js';
import { createRoom } from '../src/rooms/rooms.js';
import { allowed, friend, host, refused, world } from './room-build-fixture.js';
import { ids, insertBuild, publish } from './release-fixtures.js';

/* #4206 follow-up: the sweep of a host's lost rooms, and the builds a room keeps that the first change missed. */

afterEach(() => vi.restoreAllMocks());

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const newRoom = { gameId: ids.game, branchId: ids.main, buildId: ids.build2, initialPhase: 'playing' as const };
const live = { protocol: 1, mode: 'host', teams: 'none', spectators: 'off', pauseOnDisconnect: true, rulesetHash: '' };

/** A relay that makes new rooms at once and answers for old ones through `options`. */
function relay(options: (roomId: string) => Promise<Response>) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/internal/rooms')) return Response.json({ roomId: 'room-new' });
    const roomId = decodeURIComponent(url.split('/internal/rooms/')[1]!.split('/')[0]!);
    return options(roomId);
  });
}

function openRooms(deps: Awaited<ReturnType<typeof world>>['deps'], count: number) {
  const at = ago(0);
  for (let index = 0; index < count; index += 1)
    deps.db
      .insert(schema.rooms)
      .values({
        id: `old-${index}`,
        gameId: ids.game,
        branchId: ids.main,
        buildId: ids.build,
        ownerId: host.userId,
        initialPhase: 'playing',
        createdAt: at,
      })
      .run();
}

const openOld = (deps: Awaited<ReturnType<typeof world>>['deps']) =>
  deps.db
    .select()
    .from(schema.rooms)
    .where(isNull(schema.rooms.endedAt))
    .all()
    .filter((room) => room.id !== 'room-new');

describe("createRoom and the host's lost rooms (#4206)", () => {
  it('creates the new room without waiting for the relay to answer about many old ones', async () => {
    const { deps, app } = await world();
    expect((await publish(app, ids.build2)).status).toBe(201);
    openRooms(deps, 13);
    // Each old room takes the relay 2 s to answer: one after another, 13 of them pass the proxy's 26 s.
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const slow = relay(() => answered.then(() => new Response('', { status: 404 })));
    const started = Date.now();
    const created = createRoom(deps, host, newRoom, Date.now(), slow as typeof fetch);
    const late = new Promise((resolve) => setTimeout(() => resolve('late'), 2_000));
    expect(await Promise.race([created.then(({ roomId }) => roomId), late])).toBe('room-new');
    expect(Date.now() - started).toBeLessThan(2_000);
    // One request made the room; four probes wait on the relay, the rest queue behind them.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(slow).toHaveBeenCalledTimes(5);
    answer();
    await vi.waitFor(() => expect(openOld(deps)).toEqual([]));
  });

  it('leaves an old room the relay still has open', async () => {
    const { deps, app } = await world();
    expect((await publish(app, ids.build2)).status).toBe(201);
    openRooms(deps, 1);
    const alive = relay(async () => Response.json(live));
    await createRoom(deps, host, newRoom, Date.now(), alive as typeof fetch);
    await vi.waitFor(() => expect(alive.mock.calls.some(([url]) => String(url).includes('old-0'))).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(openOld(deps).map((room) => room.id)).toEqual(['old-0']);
  });

  it('leaves old rooms alone when the relay does not answer in time', async () => {
    const { deps, app } = await world();
    expect((await publish(app, ids.build2)).status).toBe(201);
    openRooms(deps, 2);
    const silent = relay(async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    });
    await createRoom(deps, host, newRoom, Date.now(), silent as typeof fetch);
    await vi.waitFor(() => expect(silent).toHaveBeenCalledTimes(3));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(openOld(deps).map((room) => room.id)).toEqual(['old-0', 'old-1']);
  });

  it('never rejects, since nothing waits for it, and logs what failed', async () => {
    const { deps } = await world();
    const game = deps.db.select().from(schema.games).get()!;
    const log = vi.fn();
    const broken = {
      ...deps,
      log,
      db: {
        select: () => {
          throw new Error('database is locked');
        },
      },
    } as unknown as typeof deps;
    await expect(endLostPlayingRooms(broken, game, host, undefined, Date.now(), fetch)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith({ event: 'lost-room-sweep-error', error: 'Error' });
  });
});

describe('builds a room keeps (#4206)', () => {
  /** Build2 reaches main of a private gate-off game without a release, a friend joins a room on it, the owner rolls
   * the game back to build1 (before build2 was made when `rollbackFirst`), then main moves on. */
  async function rolledBack(rollbackFirst: boolean) {
    const made = await world({ gate: false, visibility: 'private' });
    const { deps, plays, openRoom, join } = made;
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: ids.game, userId: friend.userId }).run();
    deps.db.update(schema.branches).set({ latestBuildId: ids.build2 }).run();
    expect((await join(friend, await openRoom('playing', ids.build2))).status).toBe(200);
    const [first] = deps.db.select().from(schema.releases).all();
    const rollback = { ...first!, id: 'release-rollback', seq: 2, gitTag: 'rollback-2', kind: 'rollback' as const };
    deps.db
      .insert(schema.releases)
      .values({ ...rollback, restoresReleaseId: first!.id, predecessorReleaseId: first!.id, publishedAt: ago(60_000) })
      .run();
    deps.db.update(schema.games).set({ publishedReleaseId: rollback.id }).run();
    const build2At = rollbackFirst ? ago(30_000) : ago(HOUR);
    deps.db.update(schema.builds).set({ createdAt: build2At }).where(eq(schema.builds.id, ids.build2)).run();
    insertBuild(deps, made.source, { id: 'build_three', createdAt: ago(0) });
    deps.db.update(schema.branches).set({ latestBuildId: 'build_three' }).run();
    return plays(friend, ids.build2);
  }

  it('holds nothing for a private game rolled back past a build that never had a release', async () => {
    expect(await rolledBack(false)).toEqual(refused);
  });

  it('still holds a build that never had a release when the rollback came before it', async () => {
    expect(await rolledBack(true)).toEqual(allowed);
  });

  it('keeps the build of a room opened within a day, however long ago its build was replaced', async () => {
    const { deps, source, openRoom } = await world();
    const madeAt = (id: string, createdAt: string) =>
      deps.db.update(schema.builds).set({ createdAt }).where(eq(schema.builds.id, id)).run();
    madeAt(ids.build, ago(30 * HOUR));
    insertBuild(deps, source, { id: 'build_three', createdAt: ago(29 * HOUR) });
    await openRoom('editing');
    expect(buildReferences(deps, ids.build)).toContain('open room');
  });

  it('keeps no build of another game for a room', async () => {
    const { deps, openRoom } = await world();
    // An editing room takes any build ID it is given, so a room must not keep another game's build.
    const copy = <T extends object>(row: T, changes: Partial<T>) => ({ ...row, ...changes });
    const game = deps.db.select().from(schema.games).get()!;
    deps.db
      .insert(schema.games)
      .values(copy(game, { id: 'game_elsewhere', slug: 'elsewhere', publishedReleaseId: null }))
      .run();
    const branch = deps.db.select().from(schema.branches).where(eq(schema.branches.id, ids.main)).get()!;
    deps.db
      .insert(schema.branches)
      .values(copy(branch, { id: 'branch_elsewhere', gameId: 'game_elsewhere', latestBuildId: null }))
      .run();
    const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, ids.build)).get()!;
    deps.db
      .insert(schema.builds)
      .values(copy(build, { id: 'build_elsewhere', gameId: 'game_elsewhere', branchId: 'branch_elsewhere' }))
      .run();
    await openRoom('editing', 'build_elsewhere');
    expect(buildReferences(deps, 'build_elsewhere')).not.toContain('open room');
  });
});
