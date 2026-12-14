import { expect, it } from 'vitest';
import { ticketReplies } from '../../src/worker-progress/ticket-replies.js';

it('shows only assistant replies, oldest first', () => {
  const events = [
    { role: 'assistant', body: 'Second', turn_id: 'turn', timestamp: '2026-12-03T00:00:00Z' },
    { role: 'user', body: 'Private message', timestamp: '2026-12-02T00:00:00Z' },
    { role: 'assistant', body: 'First' },
  ];
  expect(ticketReplies(events)).toEqual([{ text: 'First' }, { text: 'Second', at: '2026-12-03T00:00:00Z' }]);
});
