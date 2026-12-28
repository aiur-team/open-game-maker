import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReviewInbox } from './ReviewInbox';

const api = vi.hoisted(() => vi.fn().mockResolvedValue({ status: 'asked' }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const first = {
  kind: 'round' as const,
  gameId: 'g',
  round: { id: 'a', ticket: '12', question: 'First?', media: [{ kind: 'still' as const, url: '/a.png' }] },
};
const second = {
  kind: 'round' as const,
  gameId: 'g',
  round: { id: 'b', ticket: '13', question: 'Second?', media: [] },
};
const mediaPath = '/games/g/review-rounds/b/missing-media';
const asked = () => api.mock.calls.filter(([path]) => path === mediaPath);

function review(initialReview: typeof first | typeof second, inline = false) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewInbox
        commands={[]}
        reviews={[first, second]}
        initialReview={initialReview}
        inline={inline}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
}

it('asks for missing media on later cards without waiting for the creator to open them in the modal queue', async () => {
  review(first);
  expect(screen.getByText('First?')).toBeVisible();
  await waitFor(() => expect(api).toHaveBeenCalledWith(mediaPath, { method: 'POST' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Asked the agent for media in the next round.')).toBeVisible();
  expect(asked()).toHaveLength(1);
});

it('asks only for the expanded review in an inline list because each expanded card mounts independently', async () => {
  const firstView = review(first, true);
  expect(screen.getByText('First?')).toBeVisible();
  expect(asked()).toHaveLength(0);
  firstView.unmount();

  review(second, true);
  expect(await screen.findByText('Asked the agent for media in the next round.')).toBeVisible();
  expect(asked()).toHaveLength(1);
});
