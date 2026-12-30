import { cleanup, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { useThreadStore } from '../features/executor-thread/thread';
import { ExecutorThread } from './menu-windows';
import { ReviewInbox, TicketConversation } from './windows';

vi.mock('./windows-script', async () => ({
  ReviewInbox: () => (
    <div className="review-request-frame">
      <button>Approve</button>
    </div>
  ),
  TicketConversation: () => <p>The task</p>,
}));
vi.mock('./menu-windows-script', () => ({ ExecutorThread: () => <p>The thread</p> }));

afterEach(cleanup);

const inbox = { workers: [], reviews: [], commands: [], targets: [], error: false, incomplete: false };

it('covers the page while a window is on its way', async () => {
  render(<TicketConversation ticket={{ gameId: 'forest', ticket: '3', title: 'Trees' }} onClose={() => {}} />);
  expect(screen.getByRole('status').closest('.ogm-glass-scrim')).toBeTruthy();
  expect(await screen.findByText('The task')).toBeTruthy();
  expect(document.querySelector('.ogm-glass-scrim')).toBeNull();
});

it('shows a request loading in its list, and gives its first button the focus of the row it replaced', async () => {
  render(<ReviewInbox {...inbox} inline onClose={() => {}} />);
  expect(screen.getByRole('status').textContent).toBe('Loading request…');
  expect(document.querySelector('.ogm-glass-scrim')).toBeNull();
  const button = await screen.findByRole('button', { name: 'Approve' });
  await vi.waitFor(() => expect(document.activeElement).toBe(button));
});

it('asks for the thread at its first opening, and keeps it from then on', async () => {
  const props = { creatorId: 'kim', title: 'Forest', context: { screen: '/all' }, commands: [] };
  render(<ExecutorThread {...props} onOpenCommand={() => {}} />);
  expect(document.body.textContent).toBe('');
  act(() => useThreadStore.setState({ open: true }));
  expect(await screen.findByText('The thread')).toBeTruthy();
  act(() => useThreadStore.setState({ open: false }));
  expect(screen.getByText('The thread')).toBeTruthy();
});
