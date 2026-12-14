import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { serve } from '@hono/node-server';
import { FsBlobStore } from '@ogm/blob-store';
import { migrate, openDb, schema } from '@ogm/db';

import { createAppEvents } from '../../src/app/events.js';
import {
  createRegistry,
  type AiurClientResolver,
  type DraftScopeAssistant,
  type RepoProvisioner,
} from '../../src/app/registry.js';
import type { AppDeps } from '../../src/app/types.js';
import { createChatJobDirectory } from '../../src/build-chat/job-directory.js';
import { BLOB_KEY, installUsers, INTERNAL_TOKEN, JOB_SECRET, makeApp } from '../helpers.js';

const user = {
  kind: 'user' as const,
  userId: 'u_system',
  platformRole: 'none' as const,
  capability: 'creator' as const,
  email: 'creator@example.test',
};

/** Start the real API with the existing test principal resolver and isolated disk state. */
export async function startLocalApi(
  root: string,
  options: {
    repoProvisioner?: RepoProvisioner;
    draftScopeAssistant?: DraftScopeAssistant;
    aiurClientFor?: AiurClientResolver;
  } = {},
) {
  mkdirSync(root, { recursive: true });
  const { sqlite, db } = openDb(join(root, 'api.sqlite'));
  try {
    migrate({ sqlite });
    const log = () => {};
    const deps: AppDeps = {
      db,
      sqlite,
      config: {
        internalToken: INTERNAL_TOKEN,
        artifactProofSecret: 'test-artifact-proof-secret',
        jobTokenSecret: JOB_SECRET,
        blobSigningKey: BLOB_KEY,
        appOrigin: 'http://127.0.0.1:43179',
        publicOrigin: 'http://127.0.0.1:43179',
        roomsInternalUrl: 'http://127.0.0.1:4302',
        roomsInternalSecret: 'rooms-internal-secret-for-tests',
        roomGrantSecret: 'room-grant-secret-for-tests-with-32-bytes',
        gamesOrigin: 'http://127.0.0.1:43179',
        commitInternalUrl: 'http://127.0.0.1:4301',
        commitServiceToken: 'commit-service-token-for-tests',
        gameTemplateRef: 'game-2d@1',
        instanceRepo: { owner: 'instance', name: 'games' },
        instanceOwnerId: user.userId,
        gamesRoot: join(root, 'games'),
        vapidKeyFile: join(root, 'vapid.json'),
        vapidSubject: 'mailto:operator@example.test',
        designDefaultMs: 300_000,
        analyticsRetentionDays: 90,
        defaultDailyAllowanceMicroUsd: 100_000_000,
        resetZoneDefault: 'America/Los_Angeles',
        reportBundleMaxBytes: 2 * 1024 * 1024,
        blobPutMaxBytes: 1024,
        narrationConcurrency: 2,
      },
      blobStore: new FsBlobStore({
        root: join(root, 'blobs'),
        signingKey: BLOB_KEY,
        publicOrigin: 'http://127.0.0.1:43179',
      }),
      events: createAppEvents(log),
      registry: createRegistry(),
      aiurClientForGame: async () => {
        throw new Error('system test tracker not configured');
      },
      version: 'system-test',
      startedAtMs: Date.now(),
      log,
    };
    installUsers(deps, [user]);
    // Drafts reach aiur only through an operator-registered daemon for the instance repo (daemonRowForRepo).
    db.insert(schema.gameDaemons)
      .values({
        slug: 'instance',
        repo: 'instance/games',
        checkoutPath: join(root, 'instance'),
        unit: 'aiur-main@instance',
        envFile: join(root, 'instance', '.aiur', 'config'),
        port: 4011,
        status: 'running',
        createdAt: new Date().toISOString(),
      })
      .run();
    deps.registry.chatJobs = createChatJobDirectory(db);
    deps.registry.aiurClientFor = options.aiurClientFor ?? null;
    deps.registry.repoProvisioner = options.repoProvisioner ?? null;
    deps.registry.draftScopeAssistant = options.draftScopeAssistant ?? null;
    const { app } = await makeApp(deps);
    // The system test's header principal still needs a real session for the
    // authenticated asset endpoints and their per-request session checks.
    const sessionId = `system-${randomUUID()}`;
    const sessionToken = randomUUID();
    const now = Date.now();
    sqlite
      .prepare('INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
      .run(user.userId, 'Creator', user.email, now, now);
    sqlite
      .prepare('INSERT INTO session (id, token, user_id, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sessionId, sessionToken, user.userId, now + 86_400_000, now, now);
    deps.registry.principalResolvers.unshift(async (c) => {
      if (c.req.header('x-test-user') === user.userId) c.set('sessionId', sessionId);
      return null;
    });
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    return {
      origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      userId: user.userId,
      sessionToken,
      deps,
      async close() {
        try {
          await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
        } finally {
          sqlite.close();
        }
      },
    };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}
