import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const fetchStatus = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ api: fetchStatus }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { session: { id: 'session-a' } } }) }));
import { CheckedPlayLink, useReviewPlayGate } from './review-play-gate';

function GateStatus() {
  const gate = useReviewPlayGate('game', `${window.location.origin}/g/game/review`);
  return <p>{gate.checked ? 'ready' : gate.failed ? 'failed' : gate.pending ? 'loading' : 'unchecked'}</p>;
}

it('reports whether a play check is still pending', async () => {
  let resolve!: (value: { state: 'unchecked' }) => void;
  fetchStatus.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GateStatus />
    </QueryClientProvider>,
  );
  expect(screen.getByText('loading')).toBeVisible();
  resolve({ state: 'unchecked' });
  expect(await screen.findByText('unchecked')).toBeVisible();
});

it('reports a failed play check to QA', async () => {
  fetchStatus.mockResolvedValue({ state: 'fail' });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GateStatus />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('failed')).toBeVisible();
});

it.each([
  ['has not run', { state: 'unchecked' }, 'Not checked on iPhone'],
  ['is running', { state: 'checking' }, 'Checking on iPhone'],
  ['failed', { state: 'fail' }, 'iPhone check failed'],
  ['passed without naming the live version', { state: 'pass' }, 'Not checked on iPhone'],
])('says in its own words that the check %s', async (_name, answer, words) => {
  fetchStatus.mockResolvedValue(answer);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckedPlayLink gameId="game" url={`${window.location.origin}/live/demo/42`} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('status')).toHaveTextContent(words);
  expect(screen.queryByRole('link', { name: 'Play' })).toBeNull();
});

it('says nothing while the card is still loading its link', () => {
  const Words = () => {
    const gate = useReviewPlayGate('game', undefined);
    return <p>{gate.checked ? 'ready' : (gate.words ?? 'silent')}</p>;
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Words />
    </QueryClientProvider>,
  );
  expect(screen.getByText('silent')).toBeVisible();
});

it('says a link is not checked when the check cannot be read', async () => {
  fetchStatus.mockRejectedValue(new Error('offline'));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckedPlayLink gameId="game" url={`${window.location.origin}/live/demo/42`} />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('status')).toHaveTextContent('Not checked on iPhone');
});

it('opens a link saved with the other address of the app on the address in use', async () => {
  fetchStatus.mockResolvedValue({ state: 'pass' });
  const saved = 'https://preview.example.test:8444/g/game/play?build=b1&scenario=yard';
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckedPlayLink gameId="game" url={saved} />
    </QueryClientProvider>,
  );
  const link = await screen.findByRole('link', { name: 'Play' });
  expect(link).toHaveAttribute('href', `${window.location.origin}/g/game/play?build=b1&scenario=yard`);
  expect(fetchStatus).toHaveBeenLastCalledWith(`/games/game/review-play-check?url=${encodeURIComponent(saved)}`);
});

it('withholds Play until the exact link has a passing WebKit check', async () => {
  let resolve!: (value: { state: 'pass'; generation: string }) => void;
  fetchStatus.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const url = `${window.location.origin}/live/demo/42?scenario=yard`;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckedPlayLink gameId="game" url={url} />
    </QueryClientProvider>,
  );
  /* The card doesn't yet know, so it doesn't call the link unchecked. */
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Play' })).toBeNull();
  resolve({ state: 'pass', generation: '00000000-0000-0000-0000-000000000000' });
  const link = await screen.findByRole('link', { name: 'Play' });
  expect(link).toHaveAttribute('aria-label', 'Play');
  expect(link).not.toHaveTextContent(/\S/);
  expect(link).toHaveAttribute('href', `${url}&generation=00000000-0000-0000-0000-000000000000`);
  expect(fetchStatus).toHaveBeenCalledWith(`/games/game/review-play-check?url=${encodeURIComponent(url)}`);
});
