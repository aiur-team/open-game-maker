import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { ReviewInbox } from './ReviewInbox';
import { clearHistorySending } from './useHistorySending';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' }, session: { id: 'session' } } }),
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
afterEach(() => {
  cleanup();
  clearHistorySending();
  queryClient.clear();
  vi.clearAllMocks();
});

it('sends the selected option and note together and opens its ticket conversation', async () => {
  api.mockImplementation(async (path: string) =>
    path.endsWith('/conversation')
      ? {
          messages: [{ text: 'Liked Blue\nMore contrast', actor: 'creator' }, { text: 'I will adjust it.' }],
          workerState: 'running',
          workerUnavailable: false,
        }
      : path === '/me'
        ? { user: { id: 'creator' }, capability: 'creator', platformRole: 'none' }
        : { status: 'answered', reviews: [] },
  );
  const command = {
    game_id: 'g',
    game_title: 'Game',
    job_id: null,
    ticket: '45',
    title: 'Castle',
    command_id: 'c',
    decision_id: 'd',
    version: 1,
    question: 'Which?',
    blocking: true,
    opened_at: '2026-01-01T00:00:00Z',
    options: [{ id: 'b', label: 'Blue', media: { url: '/blue.png', width: 10, height: 10 } }],
  };
  render(
    <QueryClientProvider client={queryClient}>
      <ReviewInbox
        reviews={[]}
        commands={[command]}
        creatorId="creator"
        answerScope={{
          scope: 'game',
          context: { gameId: 'g' },
          games: ['g'],
          creatorId: 'creator',
          sessionId: 'session',
          includeLedger: true,
        }}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole('button', { name: 'Send review' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  const input = screen.getByRole('textbox', { name: 'Review note' });
  fireEvent.change(input, { target: { value: 'First line' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(api.mock.calls.some(([path]) => String(path).endsWith('/answer'))).toBe(false);
  fireEvent.change(input, { target: { value: 'More contrast' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      '/games/g/commands/d/answer',
      expect.objectContaining({
        json: expect.objectContaining({
          option_id: 'b',
          review: expect.objectContaining({ likes: ['b'], notes: 'More contrast' }),
        }),
      }),
    ),
  );
  const picked = await screen.findByText('Blue', { selector: '.pill.done' });
  expect(picked.closest('.past')).toHaveTextContent('Which?');
  // The PR 3149 ticket chat shows progress in its header; it has no separate Working line.
  expect(screen.queryByText('Working')).toBeNull();
  expect(screen.getByText('I will adjust it.')).toBeVisible();
  expect(api).toHaveBeenCalledWith('/games/g/tickets/45/conversation');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('region', { name: 'Answered reviews' })).toHaveTextContent('More contrast');
});
