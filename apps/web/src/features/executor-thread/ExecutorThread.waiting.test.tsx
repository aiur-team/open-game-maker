import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ExecutorThread } from './ExecutorThread';
import { pull, useThreadStore } from './thread';

const OWNER = 'u_owner';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// #3955: a message handed to the Executor looks unanswered until the answer is in, also when it was listed long before.
it('shows a handed-over message as waiting until its answer arrives', async () => {
  const message = (pos: number, role: 'operator' | 'executor', text: string) => ({
    id: `ogm-${pos}`,
    pos,
    request_id: role === 'operator' ? pos : null,
    role,
    text,
    attachments: [],
    delivery: 'delivered',
  });
  const pages = [
    {
      messages: [message(1, 'operator', 'Build a lobby'), message(2, 'executor', 'Saved.')],
      next_after: 2,
      queued: [],
      waiting: [1],
    },
    { messages: [message(3, 'executor', 'The lobby is in.')], next_after: 3, queued: [], waiting: [] },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      // The composer reads other routes; only the thread's own reads take a page.
      String(url).includes('/thread/messages') ? Response.json(pages.shift()) : Response.json({}, { status: 404 }),
    ),
  );
  useThreadStore.setState({ owner: undefined, open: true });
  await pull(OWNER);
  render(<ExecutorThread creatorId={OWNER} title="Executor" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
  const row = () => screen.getByText('Build a lobby').closest('.build-chat-row');
  expect(row()?.hasAttribute('data-waiting')).toBe(true);
  expect(screen.getByText('Saved.').closest('.build-chat-row')?.hasAttribute('data-waiting')).toBe(false);
  await act(() => pull(OWNER));
  expect(screen.getByText('The lobby is in.')).toBeTruthy();
  expect(row()?.hasAttribute('data-waiting')).toBe(false);
});
