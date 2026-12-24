import { schema } from '@ogm/db';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { asUser } from './helpers.js';
import { BUILD_HASH, ids, reportsApp } from './reports-helpers.js';

const plan = {
  title: 'Bug',
  summary: 'Bug: stuck',
  scope: { included: ['Bug: stuck'], excluded: [] },
  tickets: [{ key: 'edit', skills: [], dependsOn: [], acceptanceCriteria: ['fixed'] }],
};

it('puts the pictures and the log on the first message, which holds only what the player wrote', async () => {
  const { app, deps, post } = await reportsApp();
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
    const messages = deps.db.select().from(schema.buildChatMessages).all();
    const own = messages.filter((row) => row.jobId === jobId);
    expect(own.map(({ text }) => text)).toEqual(['stuck']);
    const files = deps.db.select().from(schema.buildChatAttachments).all();
    const attached = files.filter((row) => row.messageId === own[0]!.id);
    expect(attached.map(({ kind }) => kind).sort()).toEqual(kinds);
    const log = attached.find(({ kind }) => kind === 'text')!;
    expect(log).toMatchObject({ name: 'bug-report-log.txt', mime: 'text/plain' });
  }
});
