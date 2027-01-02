import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { ChatLimit, readyRequest } from './ChatLimit';
import type { GameConversationTurn } from './game-conversation-turns';

const chat = { gameId: 'g_1', branchId: 'main' };
const at = '2026-12-10T12:00:00.000Z';
const refused: GameConversationTurn = {
  ...{ seq: 1, id: 'turn_1', requestId: 'a', message: 'Warmer torches', sentAt: at, reply: 'On it.', repliedAt: at },
  ...{ proposal: null, jobId: null, stopJobId: null, attachments: [] },
  ...{ admissionError: 'energy_limit_reached', admissionResetsAt: new Date(Date.now() + 60_000).toISOString() },
};
const past = { ...refused, admissionResetsAt: '2026-12-10T17:00:00.000Z' };
const answered = { ...refused, seq: 2, id: 'turn_2', admissionError: null, admissionResetsAt: null };
const sheet = () => screen.queryByRole('dialog', { name: 'Out of Minerals' });

beforeEach(() => localStorage.clear());
afterEach(cleanup);

// #5031: the request must not be lost, and must not come back for ever.
it('keeps a refused request until agents start again, and until something else was asked', () => {
  const { rerender } = render(<ChatLimit {...chat} turns={[refused]} />);
  expect(sheet()).toHaveTextContent('“Warmer torches” is saved');
  expect(readyRequest(chat)).toBeUndefined();
  localStorage.setItem(
    'ogm.limit-request.edit-g_1-main',
    JSON.stringify({ text: refused.message, resetsAt: past.admissionResetsAt }),
  );
  rerender(<ChatLimit {...chat} turns={[past]} />);
  expect(sheet()).toBeNull();
  expect(readyRequest(chat)).toBe('Warmer torches');
  rerender(<ChatLimit {...chat} turns={[past, { ...answered, reply: null, delivery: 'sending' }]} />);
  expect(readyRequest(chat)).toBe('Warmer torches');
  rerender(<ChatLimit {...chat} turns={[past, answered]} />);
  expect(readyRequest(chat)).toBeUndefined();
});

it('opens for no other limit, and for no older server', () => {
  render(<ChatLimit {...chat} turns={[{ ...refused, admissionError: 'allowance_exceeded' }]} />);
  expect(sheet()).toBeNull();
  cleanup();
  render(<ChatLimit {...chat} turns={[{ ...refused, admissionResetsAt: undefined }]} />);
  expect(sheet()).toBeNull();
});
