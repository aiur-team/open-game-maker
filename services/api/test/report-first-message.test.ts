import { ChatMessagesPage } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';

import { createChatJobDirectory } from '../src/build-chat/job-directory.js';
import { resumeTaskAnswers } from '../src/game-conversation/task-turns.js';
import { asUser } from './helpers.js';
import { BUILD_HASH, ids, reportsApp } from './reports-helpers.js';

const plan = {
  title: 'Bug',
  summary: 'Bug: stuck',
  scope: { included: ['Bug: stuck'], excluded: [] },
  tickets: [{ key: 'edit', skills: [], dependsOn: [], acceptanceCriteria: ['fixed'] }],
};

it('puts the pictures and the log on the first message, exposes their blobs, and answers right away with a short title', async () => {
  const { app, deps, post } = await reportsApp();
  deps.registry.chatJobs = createChatJobDirectory(deps.db);
  const answer = vi.fn(async () => ({
    reply: 'I see the character stays stuck walking. I will check the shift-end state transition first.',
    title: 'Endless walk after the café shift',
  }));
  deps.config.gameConversationEnabled = true;
  deps.gameConversation = { answer };

  const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
    .webp()
    .toBuffer();
  const file = (key: string, captures?: object[]) =>
    post(
      { gameId: ids.game, buildHash: BUILD_HASH, text: 'stuck', requestKey: key, skipRepair: true, captures },
      ids.owner,
    );
  const admit = (key: string) =>
    app.request('/api/v1/jobs', {
      method: 'POST',
      headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
      body: JSON.stringify({
        gameId: ids.game,
        branchId: 'main',
        kind: 'feature',
        complexity: 1,
        plan: {
          ...plan,
          summary: 'stuck',
          scope: { included: ['stuck', 'Log:\ngame g_1\npictures 1/4'], excluded: [] },
        },
        start: 'now',
        idempotencyKey: `edit:${key}`,
      }),
    });
  const captures = [{ label: 'Now', image: `data:image/webp;base64,${image.toString('base64')}` }];
  for (const [key, given, kinds] of [
    ['bug-both', captures, ['image', 'text']],
    ['bug-log', undefined, ['text']],
  ] as const) {
    expect((await file(key, given && [...given])).status).toBe(201);
    const response = await admit(key);
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    await vi.waitFor(() => {
      const own = deps.db
        .select()
        .from(schema.buildChatMessages)
        .where(eq(schema.buildChatMessages.jobId, jobId))
        .all();
      expect(own).toHaveLength(2);
    });
    const own = deps.db.select().from(schema.buildChatMessages).where(eq(schema.buildChatMessages.jobId, jobId)).all();
    expect(own.map(({ actor, text }) => [actor, text])).toEqual([
      ['creator', 'stuck'],
      ['agent', 'I see the character stays stuck walking. I will check the shift-end state transition first.'],
    ]);
    const job = deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).get()!;
    expect(JSON.parse(job.plan)).toMatchObject({ title: 'Endless walk after the café shift' });

    const pageRes = await app.request(`/api/v1/jobs/${jobId}/chat/messages`, { headers: asUser(ids.owner) });
    expect(pageRes.status).toBe(200);
    const page = ChatMessagesPage.parse(await pageRes.json());
    const attached = page.messages[0]?.attachments ?? [];
    expect(attached.map(({ kind }) => kind).sort()).toEqual(kinds);
    const log = attached.find(({ kind }) => kind === 'text')!;
    expect(log).toMatchObject({
      name: 'bug-report-log.txt',
      mime: 'text/plain',
      blob_id: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    });
    const logBlob = await app.request(`/blobs/sha256/${log.blob_id!.slice(7)}`, {
      headers: { ...asUser(ids.owner), cookie: 'session=test' },
    });
    expect(logBlob.status).toBe(200);
    expect(await logBlob.text()).toBe('game g_1\npictures 1/4');
  }

  expect(answer).toHaveBeenCalledWith(expect.objectContaining({ bugReport: true, replyOnly: true }));

  // Resuming an interrupted opening bug-report turn keeps bugReport: true even when turn.seq > 1.
  const latest = deps.db.select().from(schema.gameConversationTurns).all().at(-1)!;
  expect(latest.seq).toBeGreaterThan(1);
  deps.db
    .update(schema.gameConversationTurns)
    .set({ reply: null, repliedAt: null })
    .where(eq(schema.gameConversationTurns.id, latest.id))
    .run();
  answer.mockClear();
  resumeTaskAnswers(deps);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledOnce());
  expect(answer).toHaveBeenCalledWith(expect.objectContaining({ bugReport: true }));
});
