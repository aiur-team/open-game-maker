import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import type { MemberJob } from '@ogm/contracts';

import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { ExternalGameScreen } from './ExternalGameScreen';
import { route } from './route';

let fakeJobs: MemberJob[] = [];
let admitAutomatically = true;
let answers: object[] = [];
let keepsAnswers = true;
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../../features/build-chat/Chat', () => ({
  Chat: ({
    draft,
    openingRequest,
    jobId,
    job,
    onAdmitted,
  }: {
    draft: { gameId: string; idempotencyKey: string };
    openingRequest?: { text: string; summary: string; expectedUserId: string };
    jobId?: string;
    job?: MemberJob;
    onAdmitted(id: string): void;
  }) => {
    useEffect(() => {
      if (!openingRequest || jobId || !admitAutomatically) return;
      const newJob = buildChatJob({
        id: `job-${fakeJobs.length + 1}`,
        creatorId: openingRequest.expectedUserId,
        gameId: draft.gameId,
        idempotencyKey: draft.idempotencyKey,
      });
      newJob.plan.summary = openingRequest.summary;
      newJob.plan.scope.included = [openingRequest.text];
      fakeJobs.push(newJob);
      onAdmitted(newJob.id);
    }, [draft, openingRequest, jobId, onAdmitted]);
    return (
      <div>
        <p>{openingRequest?.summary ?? job?.plan.summary}</p>
        <p>Key: {draft.idempotencyKey}</p>
        <p>Conversation: {jobId ?? 'draft'}</p>
        <p>State: {job?.state ?? 'none'}</p>
      </div>
    );
  },
}));

const revision = '1'.repeat(40);
const nextRevision = '2'.repeat(40);
const source = {
  imported: true,
  title: 'Imported game',
  fork: 'owner/game',
  upstream: 'upstream/game',
  importedRevision: revision,
  updateStatus: 'unknown',
  verified: true,
};
const available = { status: 'available', currentRevision: revision, upstreamRevision: nextRevision };

function openScreen(
  update: object | Error | Promise<object>,
  record: object = source,
  state?: object,
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
    if (input.endsWith('/upstream-update/answer')) {
      answers.push(JSON.parse(String(init!.body)) as object);
      return new Response(null, { status: keepsAnswers ? 204 : 503, headers: { 'x-ogm-user-id': 'owner' } });
    }
    if (input.endsWith('/upstream-update') && update instanceof Error) return new Response(null, { status: 503 });
    const body = input.endsWith('/external-source')
      ? record
      : input.endsWith('/upstream-update')
        ? await update
        : { jobs: fakeJobs };
    return Response.json(body, { headers: { 'x-ogm-user-id': 'owner' } });
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[{ pathname: '/all/game/g1/source', state }]}>
        <Link to="/all/game/g2/source">Other game</Link>
        <Routes>
          <Route path="/all/game/:gameId/source" element={<ExternalGameScreen />} />
          <Route path="/all" element={<p>Back to games</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return queryClient;
}

afterEach(() => {
  cleanup();
  fakeJobs = [];
  answers = [];
  keepsAnswers = true;
  admitAutomatically = true;
  vi.unstubAllGlobals();
});

it('recovers an admitted integration from server jobs when a later upstream check fails', async () => {
  openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }, { timeout: 5_000 }));
  await screen.findByText('Conversation: job-1');
  cleanup();
  openScreen(new Error('offline'));
  expect(await screen.findByText('Integration in progress', {}, { timeout: 5_000 })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open agent chat' }));
  expect(screen.getByText('Integrate upstream update 1111111 → 2222222')).toBeVisible();
  expect(screen.getByText('Conversation: job-1')).toBeVisible();
  expect(screen.getByText('Conversation: job-1').closest('.ex-chat.external-chat')).not.toBeNull();
  expect(fakeJobs).toHaveLength(1);
}, 15_000);

it('keeps the selected job when integration finishes', async () => {
  const client = openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  await screen.findByText('State: running');
  // The chat's cards are drawn for dark only, the source page follows the theme.
  expect(screen.getByRole('main')).toHaveAttribute('data-ogm-theme', 'dark');
  fakeJobs[0] = { ...fakeJobs[0]!, state: 'done' };
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['game-jobs', 'g1'] });
  });
  expect(screen.getByText('Conversation: job-1')).toBeVisible();
  expect(await screen.findByText('State: done')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('main')).not.toHaveAttribute('data-ogm-theme');
  expect(screen.getByText('Integration finished; source not yet confirmed')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Integrate with an agent' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Review finished integration' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(screen.getByText(/^Key:/)).toHaveTextContent(':2:retry');
});

it('keeps the open chat, and how its task is doing, while its game gets no answer, until that is refused', async () => {
  const client = openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  await screen.findByText('State: running');
  const others = fetch;
  let game = () => Promise.reject<Response>(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', (input: string) => (input.endsWith('/external-source') ? game() : others(input)));
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

  void client.refetchQueries({ queryKey: ['external-source'] });
  await wait();
  expect(screen.getByText('Conversation: job-1')).toBeVisible();
  fakeJobs[0] = { ...fakeJobs[0]!, state: 'done' };
  void client.invalidateQueries({ queryKey: ['game-jobs', 'g1'] });
  await wait();
  expect(screen.getByText('State: done')).toBeVisible();

  const lost = game;
  game = async () => Response.json({ error: 'forbidden' }, { status: 403 });
  await wait(31_000);
  expect(screen.queryByText('Conversation: job-1')).toBeNull();
  game = lost;
  void client.refetchQueries({ queryKey: ['external-source'] });
  await wait();
  expect(screen.queryByText('Conversation: job-1')).toBeNull();
});

it('never carries a selected conversation into another game', async () => {
  openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  await screen.findByText('Conversation: job-1');
  fireEvent.click(screen.getByRole('link', { name: 'Other game' }));
  expect(await screen.findByRole('heading', { name: 'Source & updates' })).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  expect(await screen.findByText('Conversation: job-2')).toBeVisible();
  expect(screen.getByText(/Key: edit:external-update:g2:/)).toBeVisible();
});

it('reuses the same admission key if the page is left before a response', async () => {
  admitAutomatically = false;
  openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  const firstKey = screen.getByText(/^Key:/).textContent;
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Integrate with an agent' }));
  expect(screen.getByText(/^Key:/)).toHaveTextContent(firstKey!);
});

it('shows recorded source and leaves unchecked adapter capabilities unclaimed', async () => {
  openScreen({ status: 'unknown' });
  expect(await screen.findByText('Update status unknown')).toBeVisible();
  expect(screen.getByText('owner/game')).toBeVisible();
  expect(screen.getByText('upstream/game')).toBeVisible();
  expect(screen.getAllByText('Not checked')).toHaveLength(5);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Back to games')).toBeVisible();
});

it('explains what the remote update check verifies', async () => {
  openScreen({ status: 'upToDate' });
  expect(await screen.findByText('Up to date')).toBeVisible();
  expect(screen.getByText('Up to date')).toHaveAttribute('title', 'Checks the declared pin, not integrated files');
  expect(screen.queryByText('Checks the declared pin, not integrated files')).toBeNull();
  expect(screen.queryByText(/host’s checkout/)).toBeNull();
});

it('defers a verified update and sends the request when the creator chooses to integrate', async () => {
  openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Later' }, { timeout: 5_000 }));
  expect(screen.getByText('Update saved for later')).toBeVisible();
  await waitFor(() => expect(answers).toEqual([{ upstreamRevision: nextRevision, answer: 'later' }]));
  expect(fakeJobs).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'View update' }));
  expect(fakeJobs).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Integrate with an agent' }));
  expect(await screen.findByText('Integrate upstream update 1111111 → 2222222')).toBeVisible();
  expect(fakeJobs).toHaveLength(1);
  expect(answers.at(-1)).toEqual({ upstreamRevision: nextRevision, answer: 'integrate' });
  expect(fakeJobs[0]!.creatorId).toBe('owner');
  expect(fakeJobs[0]!.plan.scope.included[0]).not.toContain('upstream/game');
  expect(fakeJobs[0]!.plan.scope.included[0]).toContain(nextRevision);
  expect(fakeJobs[0]!.plan.scope.included[0]).toContain('upstream/source/');
  expect(fakeJobs[0]!.plan.scope.included[0]).toContain('Obtain fresh documented Executor approval');
  expect(fakeJobs[0]!.plan.scope.included[0]).toContain('only after a successful integration');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(screen.getByText('Integration in progress')).toBeVisible());
}, 15_000);

it('ports the ExternalGames board shell and update card', async () => {
  openScreen(available);
  expect(route.chrome).toBe('bare');
  expect(await screen.findByText('1111111 → 2222222')).toHaveClass('tag');
  expect(screen.getByText('Update available')).toHaveClass('h3');
  expect(screen.getByRole('heading', { name: 'Source & updates' }).closest('.top')).not.toBeNull();
  expect(screen.getByText('Your fork').closest('.ex-list .row')).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Refresh status' })).toBeNull();
});

it('keeps an unverified upstream to the bare repo and names it in the tooltip', async () => {
  openScreen({ status: 'unknown' }, { ...source, verified: false });
  expect(await screen.findByText('upstream/game')).toHaveAttribute('title', 'upstream/game · Unverified source record');
});

it('keeps an update that the account put off before out of the way', async () => {
  openScreen({ ...available, deferred: true });
  expect(await screen.findByText('Update saved for later')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'View update' }));
  expect(screen.getByRole('button', { name: 'Integrate with an agent' })).toBeVisible();
});

it('offers the update again when Later could not be kept', async () => {
  keepsAnswers = false;
  openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Later' }));
  expect(screen.getByText('Update saved for later')).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Later' })).toBeVisible();
});

it('starts the integration chosen on the notice, but not one for another revision', async () => {
  openScreen(available, source, { integrate: nextRevision });
  expect(await screen.findByText('Conversation: job-1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByText('Integration in progress')).toBeVisible();
  cleanup();
  fakeJobs = [];
  openScreen(available, source, { integrate: '3'.repeat(40) });
  expect(await screen.findByRole('button', { name: 'Integrate with an agent' })).toBeVisible();
  expect(fakeJobs).toEqual([]);
});

it('still says saved for later when the screen is opened again within a minute', async () => {
  const client = openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Later' }));
  await waitFor(() => expect(answers).toHaveLength(1));
  await act(async () => {});
  cleanup();
  openScreen(available, source, undefined, client);
  expect(await screen.findByText('Update saved for later')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
});

it('waits for a new answer before it starts the integration chosen on the notice', async () => {
  const client = openScreen({ status: 'upToDate' });
  await screen.findByText('Up to date');
  cleanup();
  await client.invalidateQueries({ queryKey: ['external-update'] });
  let answer!: (update: object) => void;
  openScreen(new Promise<object>((resolve) => (answer = resolve)), source, { integrate: nextRevision }, client);
  expect(await screen.findByText('Up to date')).toBeVisible();
  await act(async () => answer(available));
  expect(await screen.findByText('Conversation: job-1')).toBeVisible();
});

it('says what to do when the original cannot be read', async () => {
  openScreen({ status: 'unreadable' });
  expect(await screen.findByText(/^The original can’t be read\. If it is private, ask an administrator/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Integrate with an agent' })).toBeNull();
  cleanup();
  openScreen({ status: 'unreadable', ownerMustConnect: true });
  const connect = 'The original can’t be read. If it is private, its owner must connect their GitHub account.';
  expect(await screen.findByText(connect)).toBeVisible();
});

it('names the original to other editors only when the check found it public', async () => {
  const { upstream, ...unnamed } = source;
  let answer!: (update: object) => void;
  openScreen(new Promise<object>((resolve) => (answer = resolve)), unnamed);
  expect(await screen.findByText('Checking…')).toBeVisible();
  expect(screen.queryByText('Shown to the owner only')).toBeNull();
  await act(async () => answer({ ...available, upstream }));
  expect(await screen.findByText('upstream/game')).toBeVisible();
  cleanup();
  for (const update of [new Error('offline'), { status: 'unreadable' }]) {
    openScreen(update, unnamed);
    expect(await screen.findByText('Not known')).toBeVisible();
    expect(screen.queryByText('Shown to the owner only')).toBeNull();
    cleanup();
  }
  openScreen(available, unnamed);
  expect(await screen.findByText('Shown to the owner only')).toBeVisible();
});
