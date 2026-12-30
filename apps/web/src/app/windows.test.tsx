import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { QuestionSession as SessionOfQuestions } from '@ogm/contracts/browser';

import { useThreadStore } from '../features/executor-thread/thread';
import { ExecutorThread, QuestionSession } from './menu-windows';
import { ReviewInbox, TicketConversation } from './windows';

vi.mock('./windows-script', async () => ({
  ReviewInbox: () => (
    <div className="review-request-frame">
      <button>Approve</button>
    </div>
  ),
  TicketConversation: () => <p>The task</p>,
}));
vi.mock('./menu-windows-script', async () => {
  const { GlassDialog } = await import('../components/glass');
  return {
    ExecutorThread: () => <p>The thread</p>,
    QuestionSession: ({ onClose }: { onClose(): void }) => (
      <GlassDialog title="Questions" onClose={onClose}>
        <button onClick={onClose}>Close</button>
      </GlassDialog>
    ),
  };
});

afterEach(cleanup);

const questions = { creatorId: 'kim', session: { game_id: 'forest', count: 1 } as SessionOfQuestions };
const inbox = { workers: [], reviews: [], commands: [], targets: [], error: false, incomplete: false };

it('covers the page while a window is on its way', async () => {
  render(<TicketConversation ticket={{ gameId: 'forest', ticket: '3', title: 'Trees' }} onClose={() => {}} />);
  expect(screen.getByRole('status').closest('.ogm-glass-scrim')).toBeTruthy();
  expect(await screen.findByText('The task')).toBeTruthy();
  expect(document.querySelector('.ogm-glass-scrim')).toBeNull();
});

it('gives the focus back to who opened a window, though they were hidden before it was there', async () => {
  function Page() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button hidden={open} onClick={() => setOpen(true)}>
          Open
        </button>
        {open ? <QuestionSession {...questions} onClose={() => setOpen(false)} /> : null}
      </>
    );
  }
  render(<Page />);
  const opener = screen.getByRole('button', { name: 'Open' });
  opener.focus();
  act(() => opener.click());
  opener.blur();
  fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
  expect(document.activeElement).toBe(opener);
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
