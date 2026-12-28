import { describe, expect, it } from 'vitest';

import { reduceMessages, type StreamedChatMessage } from './stream';

function message(id: string, text: string): StreamedChatMessage {
  return {
    id,
    job_id: 'j_1',
    at: '2026-11-01T09:00:00Z',
    actor: 'agent',
    kind: 'text',
    text,
  };
}

describe('chat message order', () => {
  const at = (sequence: number, row: StreamedChatMessage) => ({ ...row, sequence });
  const rows = (...incoming: StreamedChatMessage[]) => incoming.reduce(reduceMessages, [] as StreamedChatMessage[]);
  const ids = (...incoming: StreamedChatMessage[]) => rows(...incoming).map(({ id }) => id);

  // Ids are random, and the answer to a send can overtake the stream, so only the stream's number orders rows.
  it('orders rows by their number and keeps a row without one at the end until it gets one', () => {
    const sent = { ...message('m_b', 'question'), actor: 'creator' as const };
    const line = at(1, message('m_c', 'said before the question'));
    expect(ids(sent, line)).toEqual(['m_c', 'm_b']);
    expect(ids(sent, line, at(2, sent), at(3, message('m_a', 'reply')))).toEqual(['m_c', 'm_b', 'm_a']);
    expect(ids(at(2, sent), line)).toEqual(['m_c', 'm_b']);
  });

  it('keeps one row, with its first number, for a message that is sent again', () => {
    const question = message('m_b', 'question');
    const reply = at(2, message('m_a', 'reply'));
    const stored = { ...question, text: 'question, as stored' };
    expect(rows(at(1, question), reply, at(3, stored))).toEqual([at(1, stored), reply]);
    expect(rows(at(1, question), reply, stored)).toEqual([at(1, stored), reply]);
  });

  it('places a command that was numbered anew by its time', () => {
    const line = (sequence: number, id: string, minute: number) =>
      at(sequence, { ...message(id, id), at: `2026-11-01T09:0${minute}:00Z` });
    const answered = { ...line(9, 'card', 1), command: {} as NonNullable<StreamedChatMessage['command']> };
    expect(ids(line(1, 'first', 0), line(2, 'later', 2), answered)).toEqual(['first', 'card', 'later']);
  });
});
