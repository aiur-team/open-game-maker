import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { setup as setupChat } from '../../src/build-chat/routes.js';
import { insertChatRow, listSince, type NewChatRow } from '../../src/build-chat/store.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { appendVoiceTranscript } from '../../src/voice/transcript.js';
import { ids } from '../budget/fixture.js';
import { as, chatJob, JOB_ID, makeChatApp, users } from '../build-chat/setup.js';
import { worked } from './access-fixture.js';

it('saves the words of a spoken reply, and an empty line for one that is only a voice direction', async () => {
  const deps = worked();
  setupChat(deps);
  const draft = gameDrafts.create(deps.db, {
    creatorId: ids.creator,
    choices: {
      genre: 'platformer',
      vibe: 'cozy',
      family: 'chunky-low-poly',
      world: 'cavern',
      players: 'single',
      pov: 'side-on',
    },
  });
  const target = { kind: 'scope', game_id: draft.id, session_id: draft.id, creator_id: ids.creator } as const;
  const say = (actor: 'creator' | 'agent', turn_id: string, text: string) =>
    appendVoiceTranscript(deps, { target, conversation_id: 'call', turn_id, actor, text });

  await say('creator', 'user-1', '[ ] a lamp, [x] a gate');
  await say('agent', 'reply-1', '[excited] Here is the bridge. [fast] It falls next.');
  // New Game waits for an answer while the creator's line is the last one.
  await say('creator', 'user-2', 'Thanks.');
  await say('agent', 'reply-2', '[concerned]');

  expect(listSince(deps.sqlite, `draft:${draft.id}`, 0).map(({ actor, text }) => [actor, text])).toEqual([
    ['creator', '[ ] a lamp, [x] a gate'],
    ['agent', 'Here is the bridge. It falls next.'],
    ['creator', 'Thanks.'],
    ['agent', ''],
  ]);
});

it('hides the voice directions in replies saved before, and no one else loses a bracket', async () => {
  const { app, deps } = await makeChatApp();
  const at = '2026-12-01T09:00:00.000Z';
  const save = (actor: 'creator' | 'agent', id: string, text: string, other: Partial<NewChatRow> = {}) =>
    insertChatRow(deps.sqlite, { id, jobId: JOB_ID, at, actor, kind: 'text', text, ...other });
  save('creator', 'm_0b7de4a1-3c58-4f60-8d19-6e2a90c4b753', '[ ] a lamp, like [this map](https://example.com)');
  save('agent', 'm_3f1b7c52-90ad-4e1b-8c27-5d0c9e7a1f64', '[concerned] It seems like you might be away.');
  save('agent', 'm_8d40c6be-2f17-4a9c-8b03-71e5f0a2d9c6', '[concerned]');
  save('agent', '01JBX2Q7M3K8V5N4R6T9W0YZAB', 'Open [Tasks] to follow it.');
  const turn = '7c2e9d08-51fa-4b36-8a4e-c03f1d6b8e95';
  deps.db
    .insert(schema.gameConversationTurns)
    .values({
      id: turn,
      gameId: chatJob().gameId,
      userId: users.owner.userId,
      scope: `task:${JOB_ID}`,
      requestId: 'm_question',
      message: 'How do I open the gate?',
      sentAt: '2026-12-22T00:00:00.000Z',
    })
    .run();
  save('agent', `m_${turn}`, 'Press [E] beside the gate.');
  save('agent', 'm_e4170b9c-6a2d-4d85-8f36-b90c5e2a7d13', 'Which one, [rope] or [stone]?', { kind: 'command' });
  save('agent', 'm_5bb7b4de-1cc4-4e32-8e59-980d4df48db8', 'Is it [day] or [night]?', {
    at: '2027-01-01T00:00:00.000Z',
  });

  const response = await app.request(`/api/v1/jobs/${JOB_ID}/chat/messages`, { headers: as('owner') });
  const { messages } = (await response.json()) as { messages: { text: string }[] };
  expect(messages.map(({ text }) => text)).toEqual([
    '[ ] a lamp, like [this map](https://example.com)',
    'It seems like you might be away.',
    '',
    'Open [Tasks] to follow it.',
    'Press [E] beside the gate.',
    'Which one, [rope] or [stone]?',
    'Is it [day] or [night]?',
  ]);
});
