import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RoundCard } from './RoundReviews';
import { PreviewCard } from './PreviewReviews';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ api: request }));
vi.mock('../../features/commands-inbox/review-play-gate', () => ({ useReviewPlayGate: () => ({ checked: true }) }));
vi.mock('../../features/editor/frame', () => ({ mountGameFrame: () => ({ dispose: () => undefined }) }));

afterEach(() => {
  cleanup();
  request.mockReset();
});
const wrapper = (child: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {child}
  </QueryClientProvider>
);

it.each(['round', 'preview'])(
  'binds a %s verdict to the displayed creator and does not save a rejected answer',
  async (kind) => {
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/answer')) throw new Error('account changed');
      return { rev: 0, doc: {} };
    });
    const onAnswered = vi.fn();
    render(
      wrapper(
        kind === 'round' ? (
          <RoundCard
            gameId="g"
            creatorId="u1"
            round={{ id: 'r', ticket: '1', question: null, media: [] }}
            onAnswered={onAnswered}
          />
        ) : (
          <PreviewCard
            gameId="g"
            creatorId="u1"
            preview={{ ticket: '1', buildId: 'build', createdAt: '2026-01-01' }}
            onAnswered={onAnswered}
          />
        ),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'A, thumbs up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.stringMatching(/\/answer$/),
        expect.objectContaining({ expectedUserId: 'u1' }),
      ),
    );
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0);
    expect(onAnswered).not.toHaveBeenCalled();
  },
);
