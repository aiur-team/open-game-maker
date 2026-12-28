import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameCommand } from '@ogm/contracts';

import { resetReviewDrafts } from '../../features/commands-inbox/drafts';
import { api, ApiError } from '../../lib/api/client';
import { ShortReviewScreen } from './ReviewScreen';

// #3051: the game's review list follows the ReportReviewList board, and a missing, answered or hidden review is an
// ordinary state, so it reads as plain copy rather than as a failure.

vi.mock('../../lib/api/client', async (original) => {
  const actual = await original<typeof import('../../lib/api/client')>();
  return { ...actual, api: vi.fn() };
});
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u_owner' }, session: { id: 'session_1' } } }),
}));

const mockedApi = vi.mocked(api);
const game = { id: 'g_blobs', ownerId: 'u_owner', title: 'Blobs', slug: 'blobs', visibility: 'listed' as const };

const report: GameCommand = {
  job_id: null,
  ticket: null,
  title: 'Bug report',
  command_id: 'c_door',
  decision_id: 'd_door',
  version: 1,
  question: 'Fix this?',
  options: [
    { id: 'approve', label: 'Approve' },
    { id: 'decline', label: 'Decline' },
  ],
  blocking: false,
  opened_at: '2026-12-14T10:00:00.000Z',
  review_number: 1,
  report: {
    reporter: { role: 'player' },
    created_at: '2026-12-14T10:00:00.000Z',
    text: 'The door is stuck.',
    build_label: 'Latest build',
    diagnostics: [],
  },
};

// `commands` answers the game's open Commands; an ApiError stands for a read this account may not make.
function serve(commands: GameCommand[] | ApiError) {
  mockedApi.mockImplementation(async (path: string) => {
    if (path.startsWith('/games/resolve/')) return { game };
    if (path === `/games/${game.id}/commands`) {
      if (commands instanceof ApiError) throw commands;
      return { commands };
    }
    if (path === `/games/${game.id}/review-drafts`) return { drafts: [] };
    if (path === `/games/${game.id}/previews`) return { previews: [] };
    if (path === `/games/${game.id}/review-rounds`) return { rounds: [] };
    if (path.startsWith('/me/') || path.startsWith('/jobs')) return { commands: [], jobs: [] };
    throw new Error(`unexpected ${path}`);
  });
}

function renderAt(entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/:slug/review" element={<ShortReviewScreen />} />
          <Route path="/:slug/review/:number" element={<ShortReviewScreen />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resetReviewDrafts();
  mockedApi.mockReset();
});

it('heads the game’s list Reviews and says plainly when it is empty', async () => {
  serve([]);
  renderAt('/blobs/review');

  expect(await screen.findByText('No reviews right now.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Reviews' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Blobs' })).not.toBeInTheDocument();
});

it('lists the game’s bug reports under Reviews', async () => {
  serve([report]);
  renderAt('/blobs/review');

  expect(await screen.findByRole('link', { name: /Bug report · The door is stuck\./ })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Reviews' })).toBeVisible();
  expect(screen.queryByText('No reviews right now.')).not.toBeInTheDocument();
});

it('says there is nothing to review, not an error, for a review that is not open', async () => {
  serve([report]);
  renderAt('/blobs/review/7');

  expect(await screen.findByText('Nothing to review here.')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

// A failed read of the game's reviews must not claim the list is empty.
it('offers Retry, not the empty copy, when the game’s reviews fail to load', async () => {
  serve(new ApiError(500, { error: 'boom' }));
  renderAt('/blobs/review');

  expect(await screen.findByText('Reviews could not be loaded.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(screen.queryByText('No reviews right now.')).not.toBeInTheDocument();
});

// An answer can get lost, as when a phone sleeps in the middle of it. The page must not stay empty for good (#3724).
it.each([
  ['previews', 'Previews could not be loaded.'],
  ['review-rounds', 'Previews could not be loaded.'],
  ['commands', 'Reviews could not be loaded.'],
])('says so when the answer for the %s never comes, and asks again', async (list, message) => {
  vi.useFakeTimers();
  serve([]);
  const answer = mockedApi.getMockImplementation()!;
  let lost = true;
  mockedApi.mockImplementation((path, init) =>
    lost && path === `/games/${game.id}/${list}` ? new Promise(() => {}) : answer(path, init),
  );
  renderAt('/blobs/review');
  await act(() => vi.advanceTimersByTimeAsync(21_000));
  expect(screen.getByRole('alert')).toHaveTextContent(message);

  lost = false;
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText('No reviews right now.')).toBeVisible();
});

// The browser asks for the link again when somebody comes back to the tab, often before the connection is back (#3825).
it('keeps an open review while its link gets no answer, until the link is refused', async () => {
  serve([report]);
  const client = renderAt('/blobs/review/1');
  const review = await screen.findByText(/The door is stuck/);
  vi.useFakeTimers();
  const askAgain = async (error: Error) => {
    mockedApi.mockRejectedValue(error);
    // A lost request is asked again by itself after a second or two (#3979), so the answer comes a few seconds later.
    await act(async () => {
      void client.refetchQueries({ queryKey: ['play-link'] });
      await vi.advanceTimersByTimeAsync(4_000);
    });
  };
  await askAgain(new TypeError('Failed to fetch'));
  expect(review).toBeVisible();
  await askAgain(new ApiError(404, null));
  expect(review).not.toBeInTheDocument();
  await askAgain(new TypeError('Failed to fetch'));
  expect(screen.queryByText(/The door is stuck/)).not.toBeInTheDocument();
});

// The list follows the same rule: a list this account may not see is not a load failure to retry.
it('says the list is empty, without Retry, when the reviews are not open to this account', async () => {
  serve(new ApiError(403, { error: 'forbidden' }));
  renderAt('/blobs/review');

  expect(await screen.findByText('No reviews right now.')).toBeVisible();
  expect(screen.queryByText('Reviews could not be loaded.')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
});

// Retrying cannot help a review this account may not see, so it gets the plain copy and no Retry.
it('shows plain copy without Retry when the reviews are not open to this account', async () => {
  serve(new ApiError(403, { error: 'forbidden' }));
  renderAt('/blobs/review/1');

  expect(await screen.findByText('Nothing to review here.')).toBeVisible();
  expect(screen.queryByText('The review could not be loaded.')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
});

// A real load failure still says so and offers Retry: only the ordinary states changed.
it('keeps Retry for a review that failed to load', async () => {
  serve(new ApiError(500, { error: 'boom' }));
  renderAt('/blobs/review/1');

  expect(await screen.findByText('The review could not be loaded.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
});
