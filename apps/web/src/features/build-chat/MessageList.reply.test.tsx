import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { encodeReply } from '../worker-builds/ticket-reply';
import { MessageRows } from './MessageList';
import type { StreamedChatMessage } from './stream';

// A reply that starts a build is stored with a marker for the worker. The creator reads the quote and their own words.
it('shows a creator’s reply with the message it answers instead of its marker', () => {
  const text = encodeReply({ key: 'answer:doors', text: 'Do these doors fit?' }, 'Make them taller');
  const base = { job_id: 'j_1', at: '2026-11-01T09:00:00Z' };
  const reply: StreamedChatMessage = { ...base, id: 'm_reply', actor: 'creator', kind: 'text', text };
  render(<MessageRows messages={[reply]} />);
  expect(screen.getByText('Do these doors fit?')).toBeVisible();
  expect(screen.getByText('Make them taller')).toBeVisible();
  expect(screen.queryByText(/^Reply to/u)).toBeNull();
  // This chat does not hold the message, so there is nowhere to go.
  expect(screen.queryByRole('button', { name: 'Show what this answers' })).toBeNull();
});
