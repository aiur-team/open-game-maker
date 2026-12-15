import { expect, it, vi } from 'vitest';
import { schema } from '@ogm/db';

import { insertChatRow, listCommands, listCommandsForGame } from '../src/build-chat/store.js';
import { makeDeps } from './helpers.js';

it('compiles the Command query once, because background loops read every job on every pass', () => {
  const deps = makeDeps();
  const prepare = vi.spyOn(deps.sqlite, 'prepare');

  for (const jobId of ['first', 'second', 'third']) expect(listCommands(deps.sqlite, jobId)).toEqual([]);

  expect(prepare).toHaveBeenCalledTimes(1);
});

it('reads every Command for one game with one cached query', () => {
  const deps = makeDeps();
  for (const [gameId, jobId] of [
    ['g_first', 'j_first'],
    ['g_first', 'j_second'],
    ['g_other', 'j_other'],
  ]) {
    deps.db
      .insert(schema.games)
      .values({
        id: gameId,
        ownerId: 'u_owner',
        title: gameId,
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: '2026-12-15T00:00:00.000Z',
      })
      .onConflictDoNothing()
      .run();
    deps.sqlite
      .prepare(
        `INSERT INTO jobs
         (id, game_id, branch_id, creator_id, kind, complexity, state, start, slot, plan, reservation,
          hard_cap_micro_usd, usage_micro_usd, created_at, updated_at)
         VALUES (?, ?, 'main', 'u_owner', 'feature', 1, 'done', 'now', 'edit', '{}', '{}', 0, 0, 'now', 'now')`,
      )
      .run(jobId, gameId);
    insertChatRow(deps.sqlite, {
      id: `m_${jobId}`,
      jobId,
      actor: 'agent',
      kind: 'command',
      command: { decision_id: `d_${jobId}`, question: 'Pick', options: [], status: 'open' },
    });
  }
  const prepare = vi.spyOn(deps.sqlite, 'prepare');

  expect(listCommandsForGame(deps.sqlite, 'g_first').map(({ jobId }) => jobId)).toEqual(['j_first', 'j_second']);
  expect(listCommandsForGame(deps.sqlite, 'g_first')).toHaveLength(2);

  expect(prepare).toHaveBeenCalledTimes(1);
});
