import { expect, it } from 'vitest';
import { ticketReplies } from '../../src/worker-progress/ticket-replies.js';

it('marks only identified assistant replies for narration', () => {
  const events = [
    { role: 'assistant', body: 'New reply', turn_id: 'turn', timestamp: '2026-12-03T00:00:00Z' },
    { role: 'user', body: 'Private message', turn_id: 'user', timestamp: '2026-12-02T00:00:00Z' },
    { role: 'assistant', body: 'Unidentified', turn_id: null },
  ];
  const replies = ticketReplies(events);
  expect(replies).toHaveLength(2);
  expect(replies[0]).not.toHaveProperty('narrationId');
  expect(replies[1]).toMatchObject({ text: 'New reply', narrationId: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(ticketReplies(events)).toEqual(replies);
});
