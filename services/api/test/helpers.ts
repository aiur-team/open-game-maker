import { join } from 'node:path';

import { FsBlobStore } from '@ogm/blob-store';
import type { Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { createApp } from '../src/app/app.js';
import { createAppEvents } from '../src/app/events.js';
import { createRegistry } from '../src/app/registry.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import type { AppDeps, LogLine } from '../src/app/types.js';
import { migratedDb } from './migrated-db.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';

export const INTERNAL_TOKEN = 'internal-token-for-tests-0123456789';
export const JOB_SECRET = 'job-token-secret-for-tests-0123456789';
export const BLOB_KEY = 'blob-signing-key-for-tests-with-32-bytes';
export type TestUser = Extract<Principal, { kind: 'user' }> & { email: string };

export function installUsers(deps: AppDeps, users: readonly TestUser[]): void {
  const byId = new Map(users.map((user) => [user.userId, user]));
  const byEmail = new Map(users.map((user) => [user.email.toLowerCase(), user.userId]));
  deps.registry.principalResolvers.push(async (c) => {
    const userId = c.req.header('x-test-user');
    const user = userId ? byId.get(userId) : undefined;
    if (!user) return null;
    c.set('agentAuthenticated', true);
    const principal: Extract<Principal, { kind: 'user' }> = {
      kind: 'user',
      userId: user.userId,
      displayName: user.displayName,
      platformRole: user.platformRole,
      capability: user.capability,
    };
    // Like the session principal, a listed account's type comes from the allow list (core#2272), so a test demotes by role.
    const account = deps.db
      .select({ role: schema.allowedUsers.role })
      .from(schema.allowedUsers)
      .where(eq(schema.allowedUsers.email, user.email.toLowerCase()))
      .get();
    return account?.role === 'player' ? { ...principal, capability: 'player' } : principal;
  });
  deps.registry.userDirectory = {
    emailForUser: async (userId) => byId.get(userId)?.email ?? null,
    userIdForEmail: async (email) => byEmail.get(email.toLowerCase()) ?? null,
  };
}

export const asUser = (userId: string): Record<string, string> => ({ 'x-test-user': userId });

export function makeDeps(): AppDeps & { lines: LogLine[] } {
  const { sqlite, db } = migratedDb();
  const lines: LogLine[] = [];
  const privateDirectory = testTempDir('ogm-api-private-');
  const log = (line: LogLine) => {
    lines.push(line);
  };
  return {
    db,
    sqlite,
    config: {
      internalToken: INTERNAL_TOKEN,
      artifactProofSecret: 'test-artifact-proof-secret',
      jobTokenSecret: JOB_SECRET,
      blobSigningKey: BLOB_KEY,
      appOrigin: 'https://app.example.test',
      publicOrigin: 'https://api.example.test:8443',
      roomsInternalUrl: 'http://127.0.0.1:4302',
      roomsInternalSecret: 'rooms-internal-secret-for-tests',
      roomGrantSecret: 'room-grant-secret-for-tests-with-32-bytes',
      gamesOrigin: 'https://games.example.test',
      commitInternalUrl: 'http://127.0.0.1:4301',
      commitServiceToken: 'commit-service-token-for-tests',
      gameTemplateRef: 'game-2d@1',
      instanceRepo: { owner: 'instance', name: 'games' },
      gamesRoot: testTempDir('ogm-api-games-'),
      vapidKeyFile: join(privateDirectory, 'ogm-api.vapid.json'),
      vapidSubject: 'mailto:operator@example.test',
      designDefaultMs: 300_000,
      analyticsRetentionDays: 90,
      defaultDailyAllowanceMicroUsd: 5_000_000,
      creatorJobLimit: 1,
      resetZoneDefault: 'America/Los_Angeles',
      reportBundleMaxBytes: 2 * 1024 * 1024,
      blobPutMaxBytes: 1024,
      narrationConcurrency: 2,
    },
    blobStore: new FsBlobStore({
      root: testTempDir('ogm-api-blobs-'),
      signingKey: BLOB_KEY,
      publicOrigin: 'https://api.example.test:8443',
    }),
    events: createAppEvents(log),
    /* Every other test is about something else than the input check (#4531); input-checks.test.ts removes this. */
    inputChecks: { cleared: () => true },
    registry: createRegistry(),
    aiurClientForGame: async () => {
      throw new Error('test aiur client not configured');
    },
    version: 'test-version',
    startedAtMs: Date.now() - 5_000,
    log,
    lines,
  };
}

// The production app: middleware plus every context under src/.
export async function makeApp(deps = makeDeps()) {
  const app = createApp(deps);
  const { mounted } = await scanRoutes(app, { deps });
  return { app, deps, mounted };
}

// Demote an account to a player on the allow list, the only account type there is (core#2272).
export function demoteToPlayer(deps: AppDeps, email: string): void {
  const address = email.toLowerCase();
  deps.db
    .insert(schema.allowedUsers)
    .values({ email: address, role: 'player', addedBy: 'test', addedAt: '2026-01-01T00:00:00.000Z' })
    .onConflictDoUpdate({ target: schema.allowedUsers.email, set: { role: 'player' } })
    .run();
}

// Sign-up and allow-list rows for test users whose account type the API reads from the database (core#2272): admin
// for a platform admin, player for a player, maker otherwise.
export function seedAccounts(deps: AppDeps, users: readonly TestUser[]): void {
  for (const user of users) {
    deps.db
      .insert(schema.user)
      .values({
        id: user.userId,
        email: user.email,
        name: user.displayName ?? user.userId,
        emailVerified: true,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      })
      .onConflictDoNothing()
      .run();
    deps.db
      .insert(schema.allowedUsers)
      .values({
        email: user.email.toLowerCase(),
        role: user.platformRole === 'admin' ? 'admin' : user.capability === 'player' ? 'player' : 'maker',
        addedBy: 'test',
        addedAt: '2026-01-01T00:00:00.000Z',
      })
      .onConflictDoNothing()
      .run();
  }
}

/** One ticket's own read, answering from the same tickets the tracker's closed list holds. */
/** Makes a maker a further owner of a game (#5063). */
export function addFurtherOwner(deps: AppDeps, gameId: string, maker: TestUser): void {
  seedAccounts(deps, [maker]);
  const row = { gameId, userId: maker.userId, addedBy: 'test', addedAt: '2027-01-01T00:00:00.000Z' };
  deps.db.insert(schema.gameOwners).values(row).run();
}

export const lookupIn =
  (list: NonNullable<AppDeps['registry']['trackerTickets']>): NonNullable<AppDeps['registry']['trackerTicket']> =>
  async (repo, id) =>
    (await list(repo, 'closed')).tickets.find((item) => item.ticket === id) ?? null;
