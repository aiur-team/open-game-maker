import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { ReviewInbox } from './ReviewInbox';

const api = vi.hoisted(() => vi.fn().mockResolvedValue({ status: 'answered', reviews: [] }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('./TicketConversation', () => ({ TicketConversation: () => null }));
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const command: CreatorCommand = {
  game_id: 'g',
  game_title: 'Game',
  job_id: null,
  ticket: '42',
  title: 'Round',
  command_id: 'dec_0000000000000001',
  decision_id: 'dec_0000000000000001',
  review_round_id: 'round',
  version: 1,
  question: 'How is it?',
  blocking: false,
  opened_at: '2026-12-16T00:00:00Z',
  options: [
    { id: 'approved', label: 'Looks right' },
    { id: 'needs_work', label: 'Needs work' },
  ],
};
const round = {
  id: 'round',
  ticket: '42',
  question: 'How is it?',
  media: [{ kind: 'still' as const, url: '/fixture.png' }],
};

it.each([
  { label: 'version', next: { ...command, version: 2 } },
  { label: 'identity', next: { ...command, command_id: 'dec_0000000000000002', decision_id: 'dec_0000000000000002' } },
])('uses the updated linked Command $label with unchanged review metadata', async ({ next }) => {
  const first = { kind: 'round' as const, gameId: 'g', round, taskCommand: command };
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ReviewInbox reviews={[first]} commands={[]} initialReview={first} creatorId="creator" onClose={() => {}} />
    </QueryClientProvider>,
  );
  view.rerender(
    <QueryClientProvider client={queryClient}>
      <ReviewInbox reviews={[{ ...first, taskCommand: next }]} commands={[]} creatorId="creator" onClose={() => {}} />
    </QueryClientProvider>,
  );
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(api).toHaveBeenCalledWith(
    `/games/g/commands/${next.decision_id}/answer`,
    expect.objectContaining({ json: expect.objectContaining({ version: next.version, option_id: 'approved' }) }),
  );
});
