import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MemberJob } from '@ogm/contracts';
import { MemoryRouter } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';

import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { api, ApiError } from '../../lib/api/client';
import { EditChange } from './EditChange';
import type { ChangeRelease } from './EditRelease';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'kit' }, session: { id: 's1' } } }),
}));
vi.mock('../../lib/api/client', async (original) => ({ ...(await original<object>()), api: vi.fn() }));

let change: ChangeRelease | null;
let past: object[];
let refuse = false;
const retried = vi.fn();
beforeEach(() => {
  [change, past, refuse] = [null, [], false];
  retried.mockClear();
  vi.mocked(api).mockImplementation((path: string) => {
    const answer = (value: unknown) => Promise.resolve(value) as Promise<never>;
    if (path.endsWith('/promotion/retry')) {
      retried(path);
      if (refuse) return Promise.reject(new Error('gone'));
      change = { ...sent, step: 'publishing' };
      return answer({});
    }
    if (path.endsWith('/change-release')) return answer({ change });
    if (path.includes('historyTicket')) return answer({ rounds: past });
    return answer({
      commands: [],
      previews: [],
      reviews: [],
      rounds: [],
      timeline: [],
      workflow: { title: '', stages: [] },
    });
  });
});
const sent = { roundId: 'r2', jobId: 'job', title: 'Wider bend near the camp', step: 'merging' } as const;
const show = (job?: Partial<MemberJob>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/g/game?mode=edit']}>
        <EditChange
          gameId="game"
          job={job && buildChatJob({ id: 'job', ...job })}
          folded={{ current: false }}
          onReviewOpen={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const card = () => screen.findByRole('region', { name: 'Your change' });
const now = () => document.querySelector('.rl-steps .now')?.textContent;

it.each<[Partial<ChangeRelease>, string, string]>([
  [{ step: 'merging' }, 'Merged', '25'],
  [{ step: 'publishing' }, 'Uploading new files', '50'],
  [{ step: 'promoting' }, 'Live on prod', '75'],
  [{ step: 'publishing', waitsFor: 'somebody' }, 'Goes live when nobody plays', '67'],
])('shows an approved change on its way after its work ended: %o', async (at, step, percent) => {
  change = { ...sent, ...at };
  show();
  expect(await card()).toHaveTextContent('Going liveWider bend near the campApprovedMerged');
  expect(now()).toBe(step);
  expect(screen.getByRole('progressbar', { name: 'Going live' })).toHaveAttribute('aria-valuenow', percent);
});

it('says which version players have, and plays it', async () => {
  change = { ...sent, step: 'live', version: '1.4.0', liveAt: new Date().toISOString() };
  show();
  expect(await card()).toHaveTextContent('LiveWider bend near the campv1.4.0 · just now');
  expect(screen.getByRole('link', { name: 'Play on prod' })).toHaveAttribute('href', '/g/game?mode=play');
});

it('says what stopped and what players still have, and tries again', async () => {
  change = { ...sent, step: 'failed', failedStep: 'publishing', mayRetry: true, playersHave: '1.3.0' };
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent('The upload to prod stopped. Prod still runs v1.3.0.');
  expect(screen.getByRole('link', { name: 'Report it' })).toHaveAttribute('href', '/g/game?mode=edit&menu=bug');
  /* The shoulder buttons stop at the card while it has something to press. */
  expect(document.querySelector('[data-focus-zone="editor-change"]')).not.toBeNull();
  refuse = true;
  screen.getByRole('button', { name: 'Try again' }).focus();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('It could not start again.'));
  refuse = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(now()).toBe('Uploading new files'));
  expect(screen.getByRole('region', { name: 'Your change' })).toHaveFocus();
  expect(retried).toHaveBeenCalledWith('/games/game/review-rounds/r2/promotion/retry');
});

it('names no version when the last step stopped, and offers no second try to somebody who may not release', async () => {
  change = { ...sent, step: 'failed', failedStep: 'promoting', mayRetry: false, playersHave: '1.3.0' };
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent(/^The last step to prod stopped\.$/);
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('says that the game went back to another version, which no second try changes', async () => {
  change = { ...sent, step: 'failed', failedStep: 'promoting', reason: 'taken_back', mayRetry: false };
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent(/^The game went back to another version\.$/);
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('keeps the card of a change whose worker still ends, and gives the place to other work', async () => {
  change = { ...sent };
  const view = show({ stage: 'building', aiurIssueNumber: 57 });
  expect(await screen.findByRole('progressbar', { name: 'Going live' })).toBeVisible();
  view.unmount();
  past = [
    { id: 'r2', postedAt: '2026-12-01T10:00:00Z', verdict: 'approved', media: [] },
    { id: 'r3', postedAt: '2026-12-01T11:00:00Z', verdict: 'needs_work', media: [] },
  ];
  const second = show({ stage: 'building', aiurIssueNumber: 57 });
  expect(await screen.findByText('Reworking the preview')).toBeVisible();
  second.unmount();
  show({ id: 'other', stage: 'building', aiurIssueNumber: 58 });
  expect(await card()).toHaveTextContent('Working');
});

it('calls a change of a private game ready, for its maker', async () => {
  change = { ...sent, step: 'publishing', private: true };
  const view = show();
  expect(await card()).toHaveTextContent('Uploading new filesIn your game');
  view.unmount();
  change = { ...sent, step: 'drafted', private: true, liveAt: new Date().toISOString() };
  show();
  expect(await card()).toHaveTextContent('ReadyWider bend near the campIn your game · just now');
});

it('goes on asking after a failed read, and lets the time it names get older', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    change = { ...sent };
    show();
    expect(await card()).toHaveTextContent('Going live');
    const answers = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(() => Promise.reject(new ApiError(502, 'bad_gateway')));
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    vi.mocked(api).mockImplementation(answers);
    change = { ...sent, step: 'live', version: '1.4.0', liveAt: new Date().toISOString() };
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(await screen.findByText('v1.4.0 · just now')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(3 * 60_000));
    expect(screen.getByText(/^v1\.4\.0 · [23] minutes ago$/)).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});
