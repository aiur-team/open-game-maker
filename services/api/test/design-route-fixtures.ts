import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { ensureMainBranch } from '../src/design/store.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

export const now = '2026-11-01T00:00:00.000Z';
export const ids = {
  creator: 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7',
  other: 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X8',
  game: 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9',
  build: 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XA',
} as const;

export const creator: TestUser = {
  kind: 'user',
  userId: ids.creator,
  email: 'creator@example.test',
  platformRole: 'none',
  capability: 'creator',
};
export const other: TestUser = {
  kind: 'user',
  userId: ids.other,
  email: 'other@example.test',
  platformRole: 'none',
  capability: 'creator',
};

export async function setup() {
  const deps = makeDeps();
  installUsers(deps, [creator, other]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.creator,
      title: 'Design API test',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  const designDir = join(deps.config.gamesRoot, ids.game, ids.build, 'design');
  mkdirSync(designDir, { recursive: true });
  writeFileSync(
    join(designDir, 'design.json'),
    JSON.stringify({ schemaVersion: 1, globals: { gravity: 1 }, entities: {} }),
  );
  writeFileSync(
    join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json'),
    JSON.stringify({
      id: 'game',
      sdk: '^1.0.0',
      title: 'Game',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      view: 'topdown',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      overrides: { aliases: {}, retired: [] },
      controls: [
        {
          id: 'world.gravity',
          label: 'Gravity',
          scope: 'global',
          path: '/globals/gravity',
          widget: { kind: 'slider', min: 0, max: 10 },
          default: 1,
        },
        {
          id: 'floor.music',
          label: 'Music',
          scope: 'global',
          path: '/globals/music',
          widget: { kind: 'asset', assetKind: 'music' },
          default: { id: 't3:game/floor-track' },
        },
      ],
    }),
  );
  const branch = ensureMainBranch(deps.sqlite, ids.game);
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, branch.id);
  return makeApp(deps);
}

export const branchUrl = `/api/v1/games/${ids.game}/branches/main`;
export const jsonHeaders = (userId = ids.creator) => ({
  ...asUser(userId),
  'content-type': 'application/json',
  'x-ogm-asset-lock-recovery': 'snapshot-v1',
});

export function transaction(baseRev: number, token: number, sessionId: string, gravity: number) {
  return {
    baseRev,
    leaseToken: token,
    sessionId,
    kind: 'manual',
    label: `Set gravity to ${gravity}`,
    baseBuildId: ids.build,
    commands: [],
    patches: [{ op: 'replace', path: ['globals', 'gravity'], value: gravity }],
    inverse: [{ op: 'replace', path: ['globals', 'gravity'], value: gravity - 1 }],
  };
}

export async function acquire(
  app: Awaited<ReturnType<typeof makeApp>>['app'],
  sessionId: string,
  userId = ids.creator,
) {
  const response = await app.request(`${branchUrl}/lease`, {
    method: 'POST',
    headers: jsonHeaders(userId),
    body: JSON.stringify({ sessionId }),
  });
  return { response, body: (await response.json()) as { token: number; expiresAt: string } };
}
