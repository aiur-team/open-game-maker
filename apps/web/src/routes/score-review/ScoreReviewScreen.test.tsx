import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import * as client from '../../lib/api/client';
import { clearViewAs, setViewAs } from '../../lib/api/view-as';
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

function renderReview(queryClient = new QueryClient()) {
  render(
    <QueryClientProvider client={queryClient}>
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
  onlineManager.setOnline(true);
  clearViewAs();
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
  expect(api).toHaveBeenCalledWith(`${basePath}/review`, {
    headers: { 'x-ogm-score-account': 'owner' },
    signal: expect.any(AbortSignal),
  });
  expect(screen.getByText(/Sam · High score · Miyoo Mini/u)).toBeVisible();
  expect(screen.getByText(/Ada · Daily challenge · Web/u)).toBeVisible();
  expect(screen.getByText(/Approval adds a score to its shared leaderboard/u)).toBeVisible();
  const approve = screen.getByRole('button', { name: 'Approve score by Sam' });
  approve.focus();
  fireEvent.keyDown(approve, { key: 'Enter' });
  await waitFor(() => expect(approve).not.toBeInTheDocument());
  expect(back).toHaveFocus();
  expect(api).toHaveBeenCalledWith(`${basePath}/device%3A25`, {
    headers: { 'x-ogm-score-account': 'owner' },
    method: 'PATCH',
    json: { action: 'approve' },
    signal: expect.any(AbortSignal),
  });

  fireEvent.click(screen.getByRole('button', { name: 'Hide score by Ada' }));
  expect(await screen.findByText('No scores need review.')).toBeVisible();
  expect(api).toHaveBeenCalledWith(`${basePath}/web_2`, {
    headers: { 'x-ogm-score-account': 'owner' },
    method: 'PATCH',
    json: { action: 'hide' },
    signal: expect.any(AbortSignal),
  });
  fireEvent.click(back);
  expect(screen.getByText('Library')).toBeVisible();
});

it('does not request another owner’s queue in View As Creator', async () => {
  setViewAs('owner', 'creator');
  const api = vi.spyOn(client, 'api').mockResolvedValue({ canReviewScores: true, ownerId: 'someone-else' });
  renderReview();

  expect(await screen.findByRole('alert')).toHaveTextContent('You don’t have access to review these scores.');
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith('/games/g1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(screen.queryByRole('list', { name: 'Scores awaiting review' })).not.toBeInTheDocument();
});

it('lets the review endpoint authorize reviewers who cannot play the game', async () => {
  const api = vi.spyOn(client, 'api').mockImplementation(async (path) => {
    if (path === '/games/g1') throw new client.ApiError(403, { error: 'game_hidden' });
    return { entries: [entries[0]] };
  });
  renderReview();

  expect(await screen.findByRole('button', { name: 'Approve score by Sam' })).toBeEnabled();
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith(`${basePath}/review`, expect.objectContaining({ signal: expect.any(AbortSignal) }));
});

it('shows access denied when the review endpoint rejects the viewer', async () => {
  vi.spyOn(client, 'api').mockRejectedValue(new client.ApiError(403, {}));
  renderReview();

  expect(await screen.findByRole('alert')).toHaveTextContent('You don’t have access to review these scores.');
  expect(screen.queryByRole('list', { name: 'Scores awaiting review' })).not.toBeInTheDocument();
});

it('refreshes the reviewer’s catalogue after approval can change their best score', async () => {
  let pending = true;
  vi.spyOn(client, 'api').mockImplementation(async (path, init) => {
    if (path === '/games/g1') return { canReviewScores: true, ownerId: 'owner' };
    if (init?.method === 'PATCH') {
      pending = false;
      return { id: entries[0]!.id, review: 'approved' };
    }
    return { entries: pending ? [entries[0]] : [] };
  });
  const queryClient = new QueryClient();
  const catalogue = ['games', 'owner', 'creator'];
  queryClient.setQueryData(catalogue, [{ id: 'g1' }]);
  renderReview(queryClient);

  fireEvent.click(await screen.findByRole('button', { name: 'Approve score by Sam' }));
  await waitFor(() => expect(queryClient.getQueryState(catalogue)?.isInvalidated).toBe(true));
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

it('keeps Hide available when a score’s leaderboard is no longer published', async () => {
  vi.spyOn(client, 'api').mockImplementation(async (path) => {
    if (path === '/games/g1') return { canReviewScores: true, ownerId: 'owner' };
    return { entries: [{ ...entries[0], boardTitle: undefined }] };
  });
  renderReview();

  expect(await screen.findByText('Leaderboard unavailable in the current release')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Approve score by Sam' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Hide score by Sam' })).toBeEnabled();
});

it('returns focus to Back when the owner loses review access while saving', async () => {
  vi.spyOn(client, 'api').mockImplementation(async (path, init) => {
    if (path === '/games/g1') return { canReviewScores: true, ownerId: 'owner' };
    if (init?.method === 'PATCH') throw new client.ApiError(403, {});
    return { entries: [entries[0]] };
  });
  renderReview();

  const approve = await screen.findByRole('button', { name: 'Approve score by Sam' });
  approve.focus();
  fireEvent.click(approve);
  expect(await screen.findByRole('alert')).toHaveTextContent('You don’t have access');
  const back = screen.getByRole('button', { name: 'Back' });
  expect(back).toHaveFocus();
  fireEvent.keyDown(back, { key: 'Escape' });
  expect(screen.getByText('Library')).toBeVisible();
});

it('returns focus to Back when the focused retry button is removed', async () => {
  let failed = false;
  vi.spyOn(client, 'api').mockImplementation(async (path) => {
    if (path === '/games/g1') return { canReviewScores: true, ownerId: 'owner' };
    if (!failed) {
      failed = true;
      throw new client.ApiError(500, {});
    }
    return { entries: [] };
  });
  renderReview();

  const retry = await screen.findByRole('button', { name: 'Try again' });
  retry.focus();
  fireEvent.click(retry);
  expect(await screen.findByText('No scores need review.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
});

it('goes back on Escape when no score control has focus', async () => {
  vi.spyOn(client, 'api').mockResolvedValue({ entries: [entries[0]] });
  renderReview();

  const approve = await screen.findByRole('button', { name: 'Approve score by Sam' });
  approve.focus();
  approve.blur();
  expect(document.body).toHaveFocus();

  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.getByText('Library')).toBeVisible();
});

it('stays on the review screen on Enter after Back loses focus', async () => {
  initFocus();
  vi.spyOn(client, 'api').mockResolvedValue({ entries: [] });
  renderReview();

  await screen.findByText('No scores need review.');
  screen.getByRole('button', { name: 'Back' }).blur();
  expect(document.body).toHaveFocus();

  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(screen.getByRole('heading', { name: 'Review scores' })).toBeVisible();
});

it('does not retry on Enter after Try again loses focus', async () => {
  initFocus();
  const api = vi.spyOn(client, 'api').mockRejectedValue(new client.ApiError(500, {}));
  renderReview();

  const retry = await screen.findByRole('button', { name: 'Try again' });
  retry.focus();
  retry.blur();
  expect(document.body).toHaveFocus();

  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'Enter' });
  });
  expect(api).toHaveBeenCalledTimes(1);
});

it.each(['Approve', 'Hide'])('does not %s a score on Enter after its button loses focus', async (action) => {
  initFocus();
  const api = vi.spyOn(client, 'api').mockResolvedValue({ entries: [entries[0]] });
  renderReview();

  const button = await screen.findByRole('button', { name: `${action} score by Sam` });
  button.focus();
  button.blur();
  expect(document.body).toHaveFocus();

  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'Enter' });
  });
  expect(api).not.toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ method: 'PATCH' }));
});

it('clears the visible queue if a decision finds that the signed-in account changed', async () => {
  vi.spyOn(client, 'api').mockImplementation(async (path, init) => {
    if (path === '/games/g1') return { canReviewScores: true, ownerId: 'owner' };
    if (init?.method === 'PATCH') throw new client.ApiError(409, { error: 'account_changed' });
    return { entries: [entries[0]] };
  });
  renderReview();

  fireEvent.click(await screen.findByRole('button', { name: 'Approve score by Sam' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Your account changed. Reload this page to review scores.',
  );
  expect(screen.queryByRole('list', { name: 'Scores awaiting review' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();
});

it.each([
  ['normal view', `${basePath}/review`],
  ['View As Creator', '/games/g1'],
])('offers a retry when opening the review screen offline in %s', async (view, path) => {
  if (view === 'View As Creator') setViewAs('owner', 'creator');
  onlineManager.setOnline(false);
  const api = vi.spyOn(client, 'api').mockRejectedValue(new TypeError('Network unavailable'));
  renderReview();

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the scores.');
  expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  expect(api).toHaveBeenCalledWith(path, expect.objectContaining({ signal: expect.any(AbortSignal) }));
});

it('reports a failed offline decision immediately so the reviewer can retry it', async () => {
  const api = vi.spyOn(client, 'api').mockImplementation(async (_path, init) => {
    if (init?.method === 'PATCH') throw new TypeError('Network unavailable');
    return { entries: [entries[0]] };
  });
  renderReview();
  const approve = await screen.findByRole('button', { name: 'Approve score by Sam' });

  act(() => onlineManager.setOnline(false));
  fireEvent.click(approve);

  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save that decision. Try again.');
  expect(approve).toHaveAttribute('aria-disabled', 'false');
  expect(api).toHaveBeenCalledWith(`${basePath}/device%3A25`, expect.objectContaining({ method: 'PATCH' }));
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
