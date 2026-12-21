import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { afterEach, expect, it, vi } from 'vitest';
import { pointTarget } from '../chat-bar/point';
import { ExecutorThread } from './ExecutorThread';
import { useThreadStore, type ThreadMessage } from './thread';

vi.mock('../build-chat/AiurComposer', () => ({ AiurComposer: () => null }));

afterEach(() => {
  cleanup();
  useThreadStore.setState({ open: false, journal: [], queued: [], local: [], pointed: undefined });
});

it('names the actual chat sheet and reports queued or review status from the thread', () => {
  const queued: ThreadMessage = {
    id: 'req_1',
    request_id: 1,
    role: 'operator',
    text: 'Make the torches warmer',
    attachments: [],
    delivery: 'queued',
  };
  useThreadStore.setState({ open: true, journal: [], queued: [queued], local: [], pointed: undefined });
  const command: CreatorCommand = {
    game_id: 'g_1',
    game_title: 'Dusk Helm',
    job_id: null,
    ticket: null,
    title: 'Which one?',
    command_id: 'cmd',
    decision_id: 'decision',
    version: 1,
    question: 'Which look?',
    options: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    recommend: 'b',
    blocking: false,
    opened_at: '2026-12-21T00:00:00Z',
  };

  const props = {
    creatorId: 'owner',
    title: 'Dusk Helm',
    context: { game_id: 'g_1' },
    onOpenCommand: vi.fn(),
  };
  const view = render(<ExecutorThread {...props} commands={[]} />);
  const dialog = screen.getByRole('dialog', { name: 'Dusk Helm' });
  const title = within(dialog).getByRole('heading', { name: 'Dusk Helm' });
  expect(pointTarget(title)).toEqual({ element: dialog, component: 'GlassChatSheet' });
  expect(within(dialog).getByText('Executor')).toBeVisible();
  expect(within(dialog).getByText('Queued')).toBeVisible();

  view.rerender(<ExecutorThread {...props} commands={[command]} />);
  expect(within(dialog).getByText('Needs you')).toBeVisible();
  expect(within(dialog).queryByText('Queued')).toBeNull();
  expect(within(within(dialog).getByRole('button', { name: 'B' })).getByText("Builder's pick")).toBeVisible();

  view.rerender(<ExecutorThread {...props} commands={[]} />);
  act(() => useThreadStore.setState({ journal: [{ ...queued, delivery: 'delivered' }] }));
  expect(within(dialog).queryByText('Queued')).toBeNull();
  expect(within(dialog).queryByText('Needs you')).toBeNull();
});
