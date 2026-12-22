import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { ensureMainBranch } from '../src/design/store.js';
import { createRoom } from '../src/rooms/rooms.js';
import { installUsers, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-01T00:00:00.000Z';
const nowMs = Date.parse(now);
const owner: TestUser = {
  kind: 'user',
  userId: 'u-owner',
  email: 'owner@example.com',
  displayName: 'Owner',
  platformRole: 'none',
  capability: 'creator',
};

const build = (id: string) => ({
  id,
  gameId: 'g-1',
  branchId: 'branch-1',
  gitSha: 'a'.repeat(40),
  sdkVersion: '1.0.0',
  saveSchemaVersion: 1,
  achievementCatalogHash: 'b'.repeat(64),
  status: 'tested' as const,
  artifact: 'present' as const,
  artifactPath: `/artifacts/${id}`,
  createdAt: now,
});

function createdRoomResponse(roomId: string) {
  return new Response(JSON.stringify({ roomId }), { status: 201, headers: { 'content-type': 'application/json' } });
}

/* A publish that fails after its build step leaves main pointing at a tested build nobody released, while the play
 * shell keeps framing the release; with the release gate off a room must still accept the release (#3422). */
function setupFailedPublish() {
  const deps = makeDeps();
  deps.config.artifactReleaseGate = false;
  installUsers(deps, [owner]);
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-1',
      ownerId: owner.userId,
      title: 'Castle Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  ensureMainBranch(deps.sqlite, 'g-1', { id: 'branch-1', now: new Date(now) });
  deps.db
    .insert(schema.builds)
    .values([build('released'), build('unreleased'), build('other')])
    .run();
  deps.db.update(schema.branches).set({ latestBuildId: 'unreleased' }).run();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'snap-1',
      gameId: 'g-1',
      branchId: 'branch-1',
      buildId: 'released',
      headRev: 1,
      sha256: 'c'.repeat(64),
      entriesJson: '[]',
      entityOpsJson: '[]',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'rel-1',
      gameId: 'g-1',
      seq: 1,
      version: '1.0.0',
      buildId: 'released',
      snapshotId: 'snap-1',
      gitTag: 'castle-game/v1.0.0',
      kind: 'publish',
      predecessorReleaseId: null,
      changelogJson: '{}',
      publishedBy: owner.userId,
      publishedAt: now,
    })
    .run();
  deps.db.update(schema.games).set({ publishedReleaseId: 'rel-1' }).where(eq(schema.games.id, 'g-1')).run();
  return deps;
}

describe('play room build after a failed publish', () => {
  it('hosts the published release and main build, and refuses any other tested build', async () => {
    const deps = setupFailedPublish();
    const relay = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(createdRoomResponse('release-room'))
      .mockResolvedValueOnce(createdRoomResponse('main-room'));
    const play = { gameId: 'g-1', branchId: 'branch-1', initialPhase: 'playing' as const };

    await expect(createRoom(deps, owner, { ...play, buildId: 'released' }, nowMs, relay)).resolves.toMatchObject({
      roomId: 'release-room',
    });
    await expect(createRoom(deps, owner, { ...play, buildId: 'unreleased' }, nowMs, relay)).resolves.toMatchObject({
      roomId: 'main-room',
    });
    await expect(createRoom(deps, owner, { ...play, buildId: 'other' }, nowMs, relay)).rejects.toMatchObject({
      status: 409,
      code: 'room_build_unavailable',
    });
    expect(relay).toHaveBeenCalledTimes(2);
  });
});
