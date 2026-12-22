import { schema } from '@ogm/db';
import sharp from 'sharp';
import { onTestFinished, vi } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps, seedAccounts, type TestUser } from './helpers.js';

export const ids = {
  owner: 'u_70000000-0000-4000-8000-000000000001',
  player: 'u_70000000-0000-4000-8000-000000000002',
  admin: 'u_70000000-0000-4000-8000-000000000003',
  outsider: 'u_70000000-0000-4000-8000-000000000004',
  game: 'g_70000000-0000-4000-8000-000000000001',
  otherGame: 'g_70000000-0000-4000-8000-000000000002',
  privateGame: 'g_70000000-0000-4000-8000-000000000003',
  release: 'r_70000000-0000-4000-8000-000000000001',
};
export const BUILD_HASH = 'a'.repeat(64);
const AT = '2026-11-01T16:00:00.000Z';

// The worked example from the ticket.
export function crash(gameId: string = ids.game, file = `/g/${gameId}/b_1f2e3d4c/systems/combat.js`) {
  return {
    gameId,
    buildHash: BUILD_HASH,
    error: {
      type: 'TypeError',
      message: "Cannot read properties of undefined (reading 'hp') at tick 4312",
      frames: [{ file, line: 88, fn: 'applyDamage' }],
    },
  };
}

export async function reportsApp(input: { ownerDaily?: number } = {}) {
  const deps = makeDeps();
  deps.config.instanceOwnerId = ids.owner;
  for (const [id, visibility] of [
    [ids.game, 'listed'],
    [ids.otherGame, 'listed'],
    [ids.privateGame, 'private'],
  ] as const) {
    deps.db
      .insert(schema.games)
      .values({
        id,
        ownerId: ids.owner,
        title: id,
        visibility,
        repoVisibility: 'private',
        createdAt: AT,
      })
      .run();
  }
  deps.db
    .insert(schema.gameEarlyAccess)
    .values([
      { gameId: ids.game, userId: ids.player },
      { gameId: ids.otherGame, userId: ids.player },
    ])
    .run();
  if (input.ownerDaily !== undefined) {
    deps.db.insert(schema.allowances).values({ userId: ids.owner, dailyMicroUsd: input.ownerDaily }).run();
  }
  const users: TestUser[] = [
    {
      kind: 'user',
      userId: ids.owner,
      platformRole: 'none',
      capability: 'creator',
      email: 'o@example.test',
    },
    {
      kind: 'user',
      userId: ids.player,
      platformRole: 'none',
      capability: 'player',
      email: 'p@example.test',
    },
    {
      kind: 'user',
      userId: ids.admin,
      platformRole: 'admin',
      capability: 'creator',
      email: 'a@example.test',
    },
    {
      kind: 'user',
      userId: ids.outsider,
      platformRole: 'none',
      capability: 'player',
      email: 'x@example.test',
    },
  ];
  installUsers(deps, users);
  // The repair owner and the reporters are signed-up accounts on the allow list (core#2272).
  seedAccounts(deps, users);
  const { app } = await makeApp(deps);
  const post = (body: unknown, user: string = ids.player) =>
    app.request('/api/v1/reports', {
      method: 'POST',
      headers: { ...asUser(user), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { app, deps, post };
}

/** A 16x16 WebP picture. */
export function flatWebp(): Promise<Buffer> {
  return sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
    .webp()
    .toBuffer();
}

/** Until the test ends, collect timers of at least `minMs` for the test to run itself instead of waiting for them. */
export function holdTimers(minMs: number): { run: () => void; delay: number }[] {
  const start = globalThis.setTimeout;
  const held: { run: () => void; delay: number }[] = [];
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    run: () => void,
    delay = 0,
    ...args: unknown[]
  ) => {
    if (delay < minMs) return start(run, delay, ...args);
    held.push({ run, delay });
    return start(() => {}, 0);
  }) as typeof setTimeout);
  onTestFinished(() => spy.mockRestore());
  return held;
}
