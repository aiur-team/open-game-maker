import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { createChatJobDirectory } from '../src/build-chat/job-directory.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

it('atomically blocks competing integrations across editors and revisions', async () => {
  const deps = makeDeps();
  const gameId = 'g_50000000-0000-4000-8000-000000000001';
  const owner = 'u_50000000-0000-4000-8000-000000000001';
  const guest = 'u_50000000-0000-4000-8000-000000000002';
  const now = new Date();
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: owner,
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: now.toISOString(),
    })
    .run();
  installUsers(deps, [
    { kind: 'user', userId: owner, platformRole: 'none', capability: 'creator', email: 'owner@example.test' },
    { kind: 'user', userId: guest, platformRole: 'none', capability: 'creator', email: 'guest@example.test' },
  ]);
  deps.db
    .insert(schema.user)
    .values({
      id: guest,
      email: 'guest@example.test',
      name: 'Guest',
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  deps.db
    .insert(schema.gameAccess)
    .values({ gameId, email: 'guest@example.test', access: 'edit', updatedBy: owner, updatedAt: now.toISOString() })
    .run();
  const { app } = await makeApp(deps);
  const key = (target: string) => `edit:external-update:${gameId}:${'a'.repeat(40)}:${target.repeat(40)}:1`;
  const create = (userId: string, target: string, idempotencyKey = key(target)) =>
    app.request('/api/v1/jobs', {
      method: 'POST',
      headers: { ...asUser(userId), 'content-type': 'application/json' },
      body: JSON.stringify({
        gameId,
        branchId: 'main',
        kind: 'feature',
        complexity: 1,
        start: 'now',
        idempotencyKey,
        plan: {
          title: 'Update',
          summary: 'Update',
          scope: { included: ['Update'], excluded: [] },
          tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['Done'] }],
        },
      }),
    });
  const first = await create(owner, 'b');
  expect(first.status).toBe(202);
  const { jobId } = (await first.json()) as { jobId: string };
  expect(await (await create(owner, 'b')).json()).toMatchObject({ jobId, reused: true });
  const competing = await create(guest, 'c');
  expect(competing.status).toBe(409);
  expect(await competing.json()).toMatchObject({ error: 'external_integration_in_progress' });
  deps.db.update(schema.jobs).set({ state: 'done' }).where(eq(schema.jobs.id, jobId)).run();
  deps.registry.chatJobs = createChatJobDirectory(deps.db);
  const lateMessage = await app.request(`/api/v1/jobs/${jobId}/chat`, {
    method: 'POST',
    headers: { ...asUser(owner), 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Late follow-up' }),
  });
  expect(lateMessage.status).toBe(409);
  expect(await lateMessage.json()).toMatchObject({ error: 'external_integration_finished' });
  const retryKey = `${key('b').slice(0, -1)}2`;
  const staleRetry = await create(owner, 'b', retryKey);
  expect(staleRetry.status).toBe(409);
  expect(await staleRetry.json()).toMatchObject({ error: 'external_integration_unverified' });
  const explicitRetry = await create(owner, 'b', `${retryKey}:retry`);
  expect(explicitRetry.status).toBe(202);
  const retriedJob = (await explicitRetry.json()) as { jobId: string };
  deps.db.update(schema.jobs).set({ state: 'failed' }).where(eq(schema.jobs.id, retriedJob.jobId)).run();
  expect((await create(guest, 'c')).status).toBe(202);
});
