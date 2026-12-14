import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';
import { settlePreviewChanges } from '../../src/review-rounds/preview-changed.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('exposes a standalone completion only after its exact PR is integrated', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  deps.db.update(schema.games).set({ githubOwner: 'owner', githubRepo: 'repo' }).where(eq(schema.games.id, GAME)).run();
  const sha = 'b'.repeat(40);
  deps.db
    .insert(schema.appMeta)
    .values([
      {
        key: 'review:preview-verdict:preview-id',
        value: JSON.stringify({ gameId: GAME, ticket: '42', at: '2026-01-01', reReview: false }),
      },
      { key: `review:latest-preview:${GAME}:42`, value: 'preview-id' },
      { key: 'review:changed:preview-id:42', value: sha },
      { key: 'review:changed-pr:preview-id:42', value: '123' },
    ])
    .run();
  const integrated = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const marker = () =>
    deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, 'review:changed-advance:preview-id')).get();
  await settlePreviewChanges(deps.db, { integrated });
  expect(marker()).toBeUndefined();
  await settlePreviewChanges(deps.db, { integrated });
  expect(integrated).toHaveBeenCalledWith('owner/repo', sha, 123);
  expect(marker()?.value).toBe(sha);
});

it('continues reconciling other previews when one PR lookup fails', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  deps.db.update(schema.games).set({ githubOwner: 'owner', githubRepo: 'repo' }).where(eq(schema.games.id, GAME)).run();
  for (const ticket of ['42', '43']) {
    const id = `preview-${ticket}`;
    deps.db
      .insert(schema.appMeta)
      .values([
        {
          key: `review:preview-verdict:${id}`,
          value: JSON.stringify({ gameId: GAME, ticket, at: '2026-01-01', reReview: false }),
        },
        { key: `review:latest-preview:${GAME}:${ticket}`, value: id },
        { key: `review:changed:${id}:${ticket}`, value: 'b'.repeat(40) },
        { key: `review:changed-pr:${id}:${ticket}`, value: ticket },
      ])
      .run();
  }
  const integrated = vi.fn().mockRejectedValueOnce(new Error('review_pr_changed')).mockResolvedValueOnce(true);
  await settlePreviewChanges(deps.db, { integrated });
  expect(
    deps.db.select().from(schema.appMeta).where(eq(schema.appMeta.key, 'review:changed-advance:preview-43')).get()
      ?.value,
  ).toBe('b'.repeat(40));
});
