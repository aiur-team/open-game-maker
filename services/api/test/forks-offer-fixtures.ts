import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';

import { acquireLease } from '../src/design/lease.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { fork, releaseId, world } from './forks-fixtures.js';
import { asUser, installUsers, type TestUser } from './helpers.js';
import { ids, now } from './release-fixtures.js';

const makers: TestUser[] = ['a', 'b'].map((key) => ({
  kind: 'user',
  userId: `u_maker_${key}`,
  displayName: `Maker ${key}`,
  email: `maker-${key}@example.test`,
  platformRole: 'none',
  capability: 'creator',
}));
export const [forker, viewer] = makers as [TestUser, TestUser];

type World = Awaited<ReturnType<typeof world>>;

async function forkedWorld(prepare?: (context: World) => Promise<void>) {
  const context = await world();
  installUsers(context.deps, makers);
  context.deps.db
    .update(schema.games)
    .set({ publishedReleaseId: releaseId })
    .where(eq(schema.games.id, ids.game))
    .run();
  await prepare?.(context);
  const response = await fork(context.app, { visibility: 'private', name: 'Spooky night' }, forker.userId);
  expect(response.status).toBe(201);
  const forkId = ((await response.json()) as { game: { id: string } }).game.id;
  return { ...context, forkId };
}

const owner = asUser(ids.user);
const json = { 'content-type': 'application/json' };

/** `prepare` runs when the original is released and before the copy is made. */
export async function offeredWorld(prepare?: (context: World) => Promise<void>) {
  const context = await forkedWorld(prepare);
  const { deps } = context;
  // The original has no checkout here, so a new version needs no git fork point.
  deps.db.update(schema.games).set({ githubPath: null }).where(eq(schema.games.id, ids.game)).run();
  deps.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(ids.build, ids.main);
  await writeFile(join(context.artifactPath, 'manifest.json'), JSON.stringify(manifest()));
  const copyMain = resolveBranch(deps.sqlite, context.forkId, 'main');
  const gravity = (rev: number, value: number, kind: 'manual' | 'system' = 'manual', label = `Gravity ${value}`) => {
    const sessionId = 'fixture-session';
    const lease =
      kind === 'manual'
        ? acquireLease(deps.sqlite, { gameId: context.forkId, branchId: copyMain.id, userId: forker.userId, sessionId })
        : undefined;
    return appendTransaction(deps.sqlite, {
      gameId: context.forkId,
      branchId: copyMain.id,
      baseRev: rev - 1,
      leaseToken: lease?.token ?? 0,
      actor: forker.userId,
      kind,
      label,
      ...(lease ? { sessionId } : {}),
      baseBuildId: resolveBranch(deps.sqlite, context.forkId, copyMain.id).latestBuildId!,
      commands: [],
      patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value }],
      inverse: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 9.8 }],
    });
  };
  gravity(1, 4);
  const offer = (body: object = { title: 'Lighter gravity' }, userId = forker.userId) =>
    context.app.request(`/api/v1/games/${context.forkId}/offers`, {
      method: 'POST',
      headers: { ...asUser(userId), ...json },
      body: JSON.stringify(body),
    });
  const decide = (offerId: string, verb: 'take' | 'decline', headers = owner) =>
    context.app.request(`/api/v1/games/${ids.game}/offers/${offerId}/${verb}`, { method: 'POST', headers });
  const offersOf = async (userId: string) => {
    const response = await context.app.request(`/api/v1/games/${ids.game}/forks`, { headers: asUser(userId) });
    return ((await response.json()) as { offers: Array<{ id: string; title: string }> }).offers;
  };
  return { ...context, gravity, offer, decide, offersOf };
}

export function manifest() {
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
    controls: [],
    overrides: { aliases: {}, retired: [] },
  };
}

export async function publishOfferedFork(context: Awaited<ReturnType<typeof offeredWorld>>) {
  const { deps, forkId } = context;
  const branch = resolveBranch(deps.sqlite, forkId, 'main');
  const build = deps.db.select().from(schema.builds).where(eq(schema.builds.gameId, forkId)).get()!;
  const transactions = deps.db
    .select()
    .from(schema.designTransactions)
    .where(eq(schema.designTransactions.branchId, branch.id))
    .orderBy(schema.designTransactions.rev)
    .all();
  deps.db
    .insert(schema.overrideSnapshots)
    .values({
      id: 'offered-snapshot',
      gameId: forkId,
      branchId: branch.id,
      buildId: build.id,
      headRev: branch.headRev,
      sha256: sha256Canonical({ entries: {}, entityOps: {} }),
      entriesJson: '[]',
      entityOpsJson: '[]',
      foldSha: 'a'.repeat(40),
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.releases)
    .values({
      id: 'offered-release',
      gameId: forkId,
      seq: 1,
      version: '1.0.0',
      buildId: build.id,
      snapshotId: 'offered-snapshot',
      gitTag: 'fork/offered',
      kind: 'publish',
      changelogJson: JSON.stringify({
        summary: 'Changes',
        items: transactions.map((transaction) => ({
          kind: 'add',
          txId: transaction.id,
          text: `Change ${transaction.rev}`,
        })),
      }),
      publishedBy: forker.userId,
      publishedAt: now,
    })
    .run();
  deps.db
    .update(schema.games)
    .set({ visibility: 'listed', publishedReleaseId: 'offered-release' })
    .where(eq(schema.games.id, forkId))
    .run();
  return { branch, transactions };
}
