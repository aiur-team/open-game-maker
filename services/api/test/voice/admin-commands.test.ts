import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { voiceActor } from '../../src/voice/access.js';
import { answerVoiceCommand } from '../../src/voice/command-answer.js';
import { ids } from '../budget/fixture.js';
import { worked } from './access-fixture.js';

// A voice session outlives the request that opened it, so the rule of #4915 reads the allow list at every callback.
it('hears the answers and core tickets of an administrator while they are one, and never for the Executor', async () => {
  const deps = worked();
  deps.config.instanceOwnerId = ids.other;
  deps.db
    .update(schema.jobs)
    .set({ aiurRepo: 'owner/game', aiurIssueNumber: 7 })
    .where(eq(schema.jobs.id, ids.running))
    .run();
  const role = (name: 'admin' | 'maker') =>
    deps.db
      .update(schema.allowedUsers)
      .set({ role: name })
      .where(eq(schema.allowedUsers.email, 'c@example.test'))
      .run();
  const target = {
    kind: 'build' as const,
    game_id: ids.game,
    job_id: ids.running,
    ticket: '7',
    creator_id: ids.creator,
  };
  const answer = async () =>
    (await answerVoiceCommand(deps, { target, command_id: 'gone', choice: 'ship', idempotency_key: 'k' })).status;
  const coreTicket = () =>
    voiceActor(
      deps.db,
      { kind: 'ticket', game_id: 'core', ticket: '7', creator_id: ids.creator },
      deps.config.instanceOwnerId,
    );
  const executor = () =>
    voiceActor(deps.db, { kind: 'executor', creator_id: ids.creator }, deps.config.instanceOwnerId);

  role('admin');
  // Allowed, and told that this Command is no longer open.
  expect(await answer()).toBe('stale');
  expect(coreTicket()).not.toBeNull();
  expect(executor()).toBeNull();
  role('maker');
  expect(await answer()).toBe('failed');
  expect(coreTicket()).toBeNull();
});
