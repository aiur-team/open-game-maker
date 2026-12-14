import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { answerRound, postRound } from '../src/review-rounds/store.js';
import { BUILD_HASH, ids, reportsApp } from './reports-helpers.js';

it('lets an admin file on any game, while others need an open live review', async () => {
  const { deps, post } = await reportsApp();
  postRound(deps.db, {
    id: 'live-round',
    gameId: ids.privateGame,
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: JSON.stringify([{ kind: 'build', ref: 'live-live-round' }]),
    postedAt: '2026-11-14T00:00:00Z',
  });
  const report = {
    gameId: ids.privateGame,
    buildHash: BUILD_HASH,
    text: 'A problem',
    liveTicket: '42',
    skipRepair: true,
  };
  expect((await post(report, ids.admin)).status).toBe(201);
  // Kevin 2026-12-09: admin sees and does everything, so an admin may also file outside a live review.
  expect((await post({ ...report, skipRepair: false }, ids.admin)).status).toBe(201);
  expect((await post({ ...report, error: { type: 'Error', message: 'x', frames: [] } }, ids.admin)).status).toBe(201);
  expect((await post({ ...report, liveTicket: '43' }, ids.admin)).status).toBe(201);
  expect((await post(report, ids.outsider)).status).toBe(404);
  deps.db
    .update(schema.games)
    .set({ delistedAt: '2026-11-15T00:00:00Z' })
    .where(eq(schema.games.id, ids.privateGame))
    .run();
  expect((await post(report, ids.admin)).status).toBe(404);
  deps.db.update(schema.games).set({ delistedAt: null }).where(eq(schema.games.id, ids.privateGame)).run();
  answerRound(deps.db, ids.privateGame, 'live-round', {
    verdict: 'approved',
    notes: null,
    source: 'preview',
    at: '2026-11-15T00:00:00Z',
  });
  expect((await post(report, ids.admin)).status).toBe(201);
});
