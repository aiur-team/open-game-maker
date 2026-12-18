import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import type { MemberJob } from '@ogm/contracts';

import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { ExternalGameScreen } from './ExternalGameScreen';
import { route } from './route';

let fakeJobs: MemberJob[] = [];
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../../features/build-chat/Chat', () => ({
  Chat: ({
    draft,
    jobId,
    job,
    onAdmitted,
  }: {
    draft: { gameId: string; initialDraft: string; idempotencyKey: string };
    jobId?: string;
    job?: MemberJob;
    onAdmitted(id: string): void;
  }) => (
    <div>
      <p>{draft.initialDraft}</p>
      <p>Key: {draft.idempotencyKey}</p>
      <p>Conversation: {jobId ?? 'draft'}</p>
      <p>State: {job?.state ?? 'none'}</p>
      <button
        onClick={() => {
          fakeJobs.push(
            buildChatJob({
              id: 'job-1',
              creatorId: 'owner',
              gameId: draft.gameId,
              idempotencyKey: draft.idempotencyKey,
            }),
          );
          onAdmitted('job-1');
        }}
      >
        Send request
      </button>
    </div>
  ),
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

function openScreen(update: object | Error, record: object = source) {
  const fetcher = vi.fn(async (input: string) => {
    if (input.endsWith('/upstream-update') && update instanceof Error) return new Response(null, { status: 503 });
    const body = input.endsWith('/external-source')
      ? record
      : input.endsWith('/upstream-update')
        ? update
        : { jobs: fakeJobs };
    return Response.json(body, { headers: { 'x-ogm-user-id': 'owner' } });
  });
  vi.stubGlobal('fetch', fetcher);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/all/game/g1/source']}>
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
  localStorage.clear();
  fakeJobs = [];
  vi.unstubAllGlobals();
});

it('recovers an admitted integration from server jobs when a later upstream check fails', async () => {
  openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  cleanup();
  openScreen(new Error('offline'));
  expect(await screen.findByText('Integration in progress')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open agent chat' }));
  expect(screen.getByText(/Review and integrate/)).toHaveTextContent(nextRevision);
  expect(screen.getByText('Conversation: job-1')).toBeVisible();
});

it('keeps the selected job when integration finishes', async () => {
  const client = openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  await screen.findByText('State: running');
  fakeJobs[0] = { ...fakeJobs[0]!, state: 'done' };
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['game-jobs', 'g1'] });
  });
  expect(screen.getByText('Conversation: job-1')).toBeVisible();
  expect(await screen.findByText('State: done')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByText('Integration finished; source not yet confirmed')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Integrate with an agent' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Review finished integration' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(screen.getByText(/^Key:/)).toHaveTextContent(':2:retry');
});

it('never carries a selected conversation into another game', async () => {
  openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  fireEvent.click(screen.getByRole('link', { name: 'Other game' }));
  expect(await screen.findByRole('heading', { name: 'Source & updates' })).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Integrate with an agent' }));
  expect(screen.getByText('Conversation: draft')).toBeVisible();
  expect(screen.getByText(/Key: edit:external-update:g2:/)).toBeVisible();
});

it('reuses the same admission key if the page is left before a response', async () => {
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

it('defers a verified update and opens an actionable draft without sending it', async () => {
  openScreen(available);
  fireEvent.click(await screen.findByRole('button', { name: 'Later' }));
  expect(screen.getByText('Update saved for later')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'View update' }));
  fireEvent.click(screen.getByRole('button', { name: 'Integrate with an agent' }));
  expect(screen.getByText(/Review and integrate/)).toHaveTextContent(nextRevision);
  expect(screen.getByText(/Review and integrate/)).toHaveTextContent('upstream/source/');
  expect(screen.getByText(/Review and integrate/)).toHaveTextContent('only after a successful integration');
  expect(screen.queryByText('Integration in progress')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(screen.getByText('Integration in progress')).toBeVisible());
});

it('ports the ExternalGames board shell and update card', async () => {
  openScreen(available);
  expect(route.chrome).toBe('bare');
  expect(await screen.findByText('2222222')).toHaveClass('tag');
  expect(screen.getByText('Update Available')).toHaveClass('h3');
  expect(screen.getByRole('heading', { name: 'Source & updates' }).closest('.top')).not.toBeNull();
  expect(screen.getByText('Your fork').closest('.ex-list .row')).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Refresh status' })).toBeNull();
});

it('keeps an unverified upstream to the bare repo and names it in the tooltip', async () => {
  openScreen({ status: 'unknown' }, { ...source, verified: false });
  expect(await screen.findByText('upstream/game')).toHaveAttribute('title', 'upstream/game · Unverified source record');
});
