import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';
import { queryClient } from '../../app/query';
import { PreviewCard } from './PreviewReviews';

const api = vi.hoisted(() => vi.fn().mockResolvedValue({ status: 'answered', rev: 0, doc: {} }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('../../features/commands-inbox/review-play-gate', () => ({ useReviewPlayGate: () => ({ checked: true }) }));
vi.mock('../../features/editor/frame', () => ({ mountGameFrame: () => ({ dispose() {} }) }));

it('answers a live sibling Command even if the shared preview has an earlier pending verdict', async () => {
  const buildId = 'preview-00000000-0000-4000-8000-000000000001';
  const command: CreatorCommand = {
    game_id: 'g',
    game_title: 'Game',
    job_id: null,
    ticket: '42',
    title: 'Review',
    command_id: 'dec_0000000000000002',
    decision_id: 'dec_0000000000000002',
    version: 1,
    question: 'How is it?',
    blocking: false,
    opened_at: '2026-12-16T00:00:00Z',
    options: [
      { id: 'approved', label: 'Looks right' },
      { id: 'needs_work', label: 'Needs work' },
    ],
  };
  render(
    <QueryClientProvider client={queryClient}>
      <PreviewCard
        gameId="g"
        taskCommand={command}
        preview={{
          ticket: '42',
          buildId,
          createdAt: '2026-12-16',
          pendingMessage: `Preview review of ${buildId}: needs work.\nOlder note`,
        }}
      />
    </QueryClientProvider>,
  );
  expect(screen.getByRole('region', { name: 'Preview for ticket 42' })).toBeVisible();
  expect(document.body).not.toHaveTextContent(command.decision_id);
  expect(screen.getByRole('button', { name: 'A, thumbs up' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      '/games/g/commands/dec_0000000000000002/answer',
      expect.objectContaining({ json: expect.objectContaining({ option_id: 'approved', version: 1 }) }),
    ),
  );
});
