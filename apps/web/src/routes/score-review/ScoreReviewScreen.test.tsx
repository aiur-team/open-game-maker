import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import * as client from '../../lib/api/client';
import { initFocus } from '../../lib/input';
import { ScoreReviewScreen } from './ScoreReviewScreen';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 's1' } } }),
}));

const basePath = '/games/g1/scores';
const entries = [
  {
    id: 'device:25',
    board: 'high',
    boardTitle: 'High score',
    player: 'Sam',
    value: 99_999,
    source: 'device',
    deviceName: 'Miyoo Mini',
    at: '2026-12-12T12:00:00Z',
    flags: ['implausible_value'],
  },
  {
    id: 'web_2',
    board: 'daily',
    boardTitle: 'Daily challenge',
    player: 'Ada',
    value: 241,
    source: 'web',
    at: '2026-12-12T12:00:00Z',
    flags: ['too_fast'],
  },
];

function renderReview() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/g/g1/scores/review']}>
        <Routes>
          <Route path="/g/:gameId/scores/review" element={<ScoreReviewScreen />} />
          <Route path="/all" element={<p>Library</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('explains why scores are waiting and removes each one after an acknowledged decision', async () => {
  initFocus();
  let pending = [...entries];
  const api = vi.spyOn(client, 'api').mockImplementation(async (path, init) => {
    if (path === '/games/g1') return { canReviewScores: true, ownerId: 'owner' };
    if (path === `${basePath}/review`) return { entries: pending };
    const id = decodeURIComponent(path.split('/').at(-1)!);
    pending = pending.filter((entry) => entry.id !== id);
    return { id, review: (init?.json as { action: string }).action };
  });

  renderReview();
  const back = screen.getByRole('button', { name: 'Back' });
  expect(back).toHaveFocus();
  expect(await screen.findByText('Score outside the expected range')).toBeVisible();
  expect(screen.getByText(/Sam · High score · Miyoo Mini/u)).toBeVisible();
  expect(screen.getByText(/Ada · Daily challenge · Web/u)).toBeVisible();
  expect(screen.getByText(/Approval adds a score to its shared leaderboard/u)).toBeVisible();
  const approve = screen.getByRole('button', { name: 'Approve score by Sam' });
  approve.focus();
  fireEvent.keyDown(approve, { key: 'Enter' });
  await waitFor(() => expect(approve).not.toBeInTheDocument());
  expect(back).toHaveFocus();
  expect(api).toHaveBeenCalledWith(`${basePath}/device%3A25`, {
    method: 'PATCH',
    json: { action: 'approve' },
    signal: expect.any(AbortSignal),
  });

  fireEvent.click(screen.getByRole('button', { name: 'Hide score by Ada' }));
  expect(await screen.findByText('No scores need review.')).toBeVisible();
  expect(api).toHaveBeenCalledWith(`${basePath}/web_2`, {
    method: 'PATCH',
    json: { action: 'hide' },
    signal: expect.any(AbortSignal),
  });
  fireEvent.click(back);
  expect(screen.getByText('Library')).toBeVisible();
});

it('does not request the private queue without game-level review access', async () => {
  const api = vi.spyOn(client, 'api').mockResolvedValue({ canReviewScores: false, ownerId: 'someone-else' });
  renderReview();

  expect(await screen.findByRole('alert')).toHaveTextContent('You don’t have access to review these scores.');
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith('/games/g1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(screen.queryByRole('list', { name: 'Scores awaiting review' })).not.toBeInTheDocument();
});

it('keeps the pending score available when saving a decision fails', async () => {
  vi.spyOn(client, 'api').mockImplementation(async (path, init) => {
    if (path === '/games/g1') return { canReviewScores: true, ownerId: 'owner' };
    if (init?.method === 'PATCH') throw new client.ApiError(500, {});
    return { entries: [entries[0]] };
  });
  renderReview();

  const approve = await screen.findByRole('button', { name: 'Approve score by Sam' });
  fireEvent.click(approve);
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save that decision. Try again.');
  expect(approve).toBeVisible();
  expect(approve).toHaveAttribute('aria-disabled', 'false');
});

it('lets the owner retry when a score decision stalls', async () => {
  vi.spyOn(client, 'api').mockImplementation(async (path, init) => {
    if (path === '/games/g1') return { canReviewScores: true, ownerId: 'owner' };
    if (init?.method === 'PATCH') return new Promise(() => {});
    return { entries: [entries[0]] };
  });
  renderReview();
  const approve = await screen.findByRole('button', { name: 'Approve score by Sam' });

  vi.useFakeTimers();
  try {
    fireEvent.click(approve);
    await act(() => vi.advanceTimersByTimeAsync(10_100));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save that decision. Try again.');
    expect(approve).toHaveAttribute('aria-disabled', 'false');
  } finally {
    vi.useRealTimers();
  }
});
