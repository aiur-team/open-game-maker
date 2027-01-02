import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { GameManifest } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect } from 'vitest';

import { ensureMainBranch } from '../src/design/store.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const now = '2026-11-01T21:00:00.000Z';
export const ids = {
  creator: 'u_01K8Z6Y7X8P9Q0R1S2T3V4W5X7',
  game: 'g_01K8Z6Y7X8P9Q0R1S2T3V4W5X9',
  from: 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XA',
  to: 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XB',
  failed: 'build_01K8Z6Y7X8P9Q0R1S2T3V4W5XC',
} as const;

const creator: TestUser = {
  kind: 'user',
  userId: ids.creator,
  email: 'creator@example.test',
  platformRole: 'none',
  capability: 'creator',
};

export function manifest(options: { max: number; default: number; seq: number; status?: string }): GameManifest {
  return {
    id: 'fixture',
    sdk: '^1.0.0',
    title: 'Fixture',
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
    seq: options.seq,
    status: options.status ?? 'tested',
    controls: [
      {
        id: 'world.gravity',
        label: 'Gravity',
        scope: 'global',
        path: '/globals/world.gravity',
        widget: { kind: 'slider', min: 0, max: options.max },
        default: options.default,
      },
    ],
  } as GameManifest;
}

export function writeBuild(root: string, buildId: string, gravity: number, value: GameManifest) {
  const buildRoot = join(root, ids.game, buildId);
  mkdirSync(join(buildRoot, 'design'), { recursive: true });
  writeFileSync(
    join(buildRoot, 'design', 'design.json'),
    JSON.stringify({ schemaVersion: 1, globals: { 'world.gravity': gravity }, entities: {} }),
  );
  writeFileSync(join(buildRoot, 'manifest.json'), JSON.stringify(value));
}

export async function setup() {
  const deps = makeDeps();
  installUsers(deps, [creator]);
  deps.db
    .insert(schema.games)
    .values({
      id: ids.game,
      ownerId: ids.creator,
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now,
    })
    .run();
  writeBuild(deps.config.gamesRoot, ids.from, 1, manifest({ max: 20, default: 1, seq: 13 }));
  writeBuild(deps.config.gamesRoot, ids.to, 4, manifest({ max: 10, default: 4, seq: 14 }));
  writeBuild(deps.config.gamesRoot, ids.failed, 5, manifest({ max: 10, default: 5, seq: 15, status: 'failed' }));
  const branch = ensureMainBranch(deps.sqlite, ids.game);
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.from, branch.id);
  const { app } = await makeApp(deps);
  const branchUrl = `/api/v1/games/${ids.game}/branches/main`;
  const headers = { ...asUser(ids.creator), 'content-type': 'application/json' };
  const leaseResponse = await app.request(`${branchUrl}/lease`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'browser-one' }),
  });
  const lease = (await leaseResponse.json()) as { token: number };
  return { app, deps, branch, branchUrl, headers, lease };
}

export async function setGravity(context: Awaited<ReturnType<typeof setup>>, value: number) {
  const response = await context.app.request(`${context.branchUrl}/transactions`, {
    method: 'POST',
    headers: context.headers,
    body: JSON.stringify({
      baseRev: 0,
      leaseToken: context.lease.token,
      sessionId: 'browser-one',
      kind: 'manual',
      label: `Set gravity to ${value}`,
      baseBuildId: ids.from,
      commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value }],
      patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value }],
      inverse: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 1 }],
    }),
  });
  expect(response.status).toBe(200);
}
