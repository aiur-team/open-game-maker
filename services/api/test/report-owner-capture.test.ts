import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { asUser } from './helpers.js';
import { prepareOwnerCaptures } from '../src/reports/owner-captures.js';
import { BUILD_HASH, ids, reportsApp } from './reports-helpers.js';

const plan = {
  title: 'Bug',
  summary: 'Bug: stuck',
  scope: { included: ['Bug: stuck'], excluded: [] },
  tickets: [{ key: 'edit', skills: [], dependsOn: [], acceptanceCriteria: ['fixed'] }],
};

describe('owner bug capture admission', () => {
  it('binds captures added on a retry of a legacy admitted job', async () => {
    const { app, deps, post } = await reportsApp();
    const report = {
      gameId: ids.game,
      buildHash: BUILD_HASH,
      text: 'stuck',
      requestKey: 'bug-legacy',
      skipRepair: true,
    };
    expect((await post(report, ids.owner)).status).toBe(201);
    const admit = () =>
      app.request('/api/v1/jobs', {
        method: 'POST',
        headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
        body: JSON.stringify({
          gameId: ids.game,
          branchId: 'main',
          kind: 'feature',
          complexity: 1,
          plan,
          start: 'now',
          idempotencyKey: 'edit:bug-legacy',
        }),
      });
    const first = await admit();
    expect(first.status).toBe(202);
    const { jobId } = (await first.json()) as { jobId: string };
    const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
      .webp()
      .toBuffer();
    const retried = await post(
      { ...report, captures: [{ label: 'Now', image: `data:image/webp;base64,${image.toString('base64')}` }] },
      ids.owner,
    );
    expect(retried.ok).toBe(true);
    expect((await admit()).status).toBe(202);
    expect(
      deps.db
        .select()
        .from(schema.buildChatAttachments)
        .all()
        .filter((row) => row.jobId === jobId && row.messageId),
    ).toHaveLength(1);
  });
  it('makes report images available before the job dispatch event', async () => {
    const { app, deps, post } = await reportsApp();
    const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
      .webp()
      .toBuffer();
    const captures = [{ label: 'Now', image: `data:image/webp;base64,${image.toString('base64')}` }];
    const reportResponse = await post(
      { gameId: ids.game, buildHash: BUILD_HASH, text: 'stuck', requestKey: 'bug-owner1', skipRepair: true, captures },
      ids.owner,
    );
    expect(reportResponse.status).toBe(201);
    const { reportId } = (await reportResponse.json()) as { reportId: string };
    let atDispatch = -1;
    deps.events.on('job.changed', ({ jobId }) => {
      atDispatch = deps.db
        .select()
        .from(schema.buildChatAttachments)
        .all()
        .filter((attachment) => attachment.jobId === jobId && attachment.messageId).length;
    });
    const response = await app.request('/api/v1/jobs', {
      method: 'POST',
      headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
      body: JSON.stringify({
        gameId: ids.game,
        branchId: 'main',
        kind: 'feature',
        complexity: 1,
        plan,
        start: 'now',
        idempotencyKey: 'edit:bug-owner1',
      }),
    });
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    expect(atDispatch).toBe(1);
    expect(
      deps.db
        .select()
        .from(schema.reports)
        .all()
        .find((row) => row.id === reportId)?.jobId,
    ).toBe(jobId);
    const retry = (summary: string) =>
      app.request('/api/v1/jobs', {
        method: 'POST',
        headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
        body: JSON.stringify({
          gameId: ids.game,
          branchId: 'main',
          kind: 'feature',
          complexity: 1,
          plan: { ...plan, summary },
          start: 'now',
          idempotencyKey: 'edit:bug-owner1',
        }),
      });
    expect((await retry(plan.summary)).status).toBe(202);
    expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(1);
    expect((await retry('A different bug')).status).toBe(409);
    deps.db.update(schema.games).set({ ownerId: ids.player }).where(eq(schema.games.id, ids.game)).run();
    await expect(prepareOwnerCaptures(deps, ids.game, ids.owner, 'edit:bug-owner1')).rejects.toMatchObject({
      code: 'report_capture_conflict',
    });
  });
});
