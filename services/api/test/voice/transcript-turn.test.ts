import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { listSince } from '../../src/build-chat/store.js';
import { ids } from '../budget/fixture.js';
import { makeApp } from '../helpers.js';
import { worked } from './access-fixture.js';

const SECRET = 'voice-internal-secret-for-tests';

it('stores an agent turn under its own turn id, so the page can match a line that was cut off', async () => {
  const deps = worked();
  deps.config.voiceInternalSecret = SECRET;
  deps.db
    .update(schema.jobs)
    .set({ aiurRepo: 'owner/game', aiurIssueNumber: 7 })
    .where(eq(schema.jobs.id, ids.running))
    .run();
  const { app } = await makeApp(deps);
  const post = async (actor: 'creator' | 'agent', turnId: string, text: string) => {
    const response = await app.request('/internal/voice/transcript', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ogm-internal': SECRET },
      body: JSON.stringify({
        target: { kind: 'build', game_id: ids.game, job_id: ids.running, ticket: '7', creator_id: ids.creator },
        conversation_id: 'conversation-one',
        turn_id: turnId,
        actor,
        text,
      }),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as { message_id: string; inserted: boolean };
  };
  const turnId = 'b28abf9a-ceab-4271-9a60-e04eeb1b61bd';
  const line = "Hey there, are you still with me? I'm ready to help you shape your new game.";

  expect(await post('agent', turnId, line)).toEqual({ message_id: `m_${turnId}`, inserted: true });
  expect(await post('agent', turnId, "Hey there, are you still with me? I'm ready...")).toEqual({
    message_id: `m_${turnId}`,
    inserted: false,
  });
  // Turn ids without a UUID, and the host's own ids for the creator's turns, repeat across calls.
  expect((await post('agent', '26', 'Go ahead.')).message_id).not.toContain('m_26');
  expect((await post('creator', turnId, 'Go on.')).message_id).not.toBe(`m_${turnId}`);

  expect(listSince(deps.sqlite, ids.running, 0).map(({ actor, text }) => [actor, text])).toEqual([
    ['agent', line],
    ['agent', 'Go ahead.'],
    ['creator', 'Go on.'],
  ]);
});
