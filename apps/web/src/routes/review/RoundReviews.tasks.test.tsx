import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { queryClient } from '../../app/query';
import { RoundCard } from './RoundReviews';

const send = vi.fn().mockResolvedValue({ status: 'answered' });
vi.mock('../../lib/api/client', () => ({ api: (...args: unknown[]) => send(...args) }));

it('answers the real linked Command when a creator gives a round verdict', async () => {
  const command: CreatorCommand = {
    game_id: 'g1',
    game_title: 'Game',
    job_id: null,
    ticket: '42',
    title: 'Round',
    command_id: 'dec_0000000000000001',
    decision_id: 'dec_0000000000000001',
    review_round_id: 'round',
    version: 2,
    question: 'How is it?',
    blocking: false,
    opened_at: '2026-12-16T00:00:00.000Z',
    options: [
      { id: 'approved', label: 'Looks right' },
      { id: 'needs_work', label: 'Needs work' },
    ],
  };
  render(
    <QueryClientProvider client={queryClient}>
      <RoundCard
        gameId="g1"
        creatorId="u1"
        taskCommand={command}
        round={{ id: 'round', ticket: '42', question: 'How is it?', media: [] }}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('region', { name: 'Review for ticket 42' })).toBeVisible();
  expect(document.body).not.toHaveTextContent(command.decision_id);
  fireEvent.click(screen.getByRole('button', { name: 'Open A: Review this round' }));
  fireEvent.click(screen.getByRole('button', { name: 'Needs changes' }));
  fireEvent.click(screen.getByRole('dialog').querySelector<HTMLButtonElement>('[aria-label="Send review"]')!);
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/games/g1/commands/dec_0000000000000001/answer',
      expect.objectContaining({
        json: expect.objectContaining({
          option_id: 'needs_work',
          version: 2,
          review: expect.objectContaining({ likes: ['needs_work'], dislikes: [] }),
        }),
      }),
    ),
  );
  expect(send).not.toHaveBeenCalledWith('/games/g1/review-rounds/round/answer', expect.anything());
});
