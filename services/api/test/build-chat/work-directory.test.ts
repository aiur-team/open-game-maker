import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { createChatJobDirectory } from '../../src/build-chat/job-directory.js';
import { makeDeps } from '../helpers.js';

const NOW = '2026-11-01T00:00:00.000Z';

// With aiur stopped a game has no daemon row, so its chat must find the ticket the work runner filed (#3432).
it('names the work runner ticket of an app-filed job, and none for an aiur one', async () => {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: NOW,
    })
    .run();
  for (const [id, issue] of [
    ['j_work', 142],
    ['j_aiur', 143],
  ] as const)
    deps.db
      .insert(schema.jobs)
      .values({
        id,
        gameId: 'g_1',
        branchId: 'main',
        creatorId: 'u_1',
        kind: 'feature',
        complexity: 1,
        state: 'running',
        start: 'now',
        slot: 'edit',
        plan: '{}',
        reservation: '{"amountMicroUsd":500000,"sizeClass":"small","confidence":"low"}',
        hardCapMicroUsd: 500_000,
        aiurRepo: 'owner/game',
        aiurIssueNumber: issue,
        createdAt: NOW,
        updatedAt: NOW,
      })
      .run();
  deps.db
    .insert(schema.workEvents)
    .values({ repo: 'owner/game', issue: 142, kind: 'ticket.queued', at: NOW, detail: '{}' })
    .run();

  const directory = createChatJobDirectory(deps.db);
  expect(await directory.get('j_work')).toMatchObject({ aiur: null, work: { repo: 'owner/game', issue: 142 } });
  expect(await directory.get('j_aiur')).not.toHaveProperty('work');
});
