import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GameDetail } from './GameDetail';
import type { GameSummary, JobView } from './types';

vi.mock('./RequestButton', () => ({ RequestButton: () => null }));
const jobs = vi.hoisted(() => ({ list: [] as JobView[] }));
vi.mock('./useActiveJobs', async (load) => ({
  ...(await load<typeof import('./useActiveJobs')>()),
  useActiveJobs: () => ({ data: jobs.list }),
}));
vi.mock('../../features/game-menu/family/useActivity', () => ({ useActivity: () => ({ rows: [] }) }));

beforeEach(() =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({})),
  ),
);

afterEach(() => {
  jobs.list = [];
  cleanup();
  vi.unstubAllGlobals();
});

const game: GameSummary = {
  id: 'g1',
  title: 'Cozy Adventure',
  ownerId: 'me',
  repo: null,
  createdAt: '',
  canEdit: true,
};
const job = (progressPercent: number | null): JobView => ({
  id: 'j1',
  gameId: 'g1',
  kind: 'new_game',
  state: 'running',
  friendlyState: 'Making your first version',
  progressPercent,
});
const show = (props: Partial<Parameters<typeof GameDetail>[0]>) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <GameDetail game={game} onClose={vi.fn()} onPlay={vi.fn()} onEdit={vi.fn()} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

// #3256: after New Game the card says what the new game is doing, in the job's own words, and never invents a percent.
it('shows the running job, with a bar only for a percent the server gave', () => {
  jobs.list = [job(40)];
  show({});
  expect(screen.getByRole('status')).toHaveTextContent('Making your first version 40%');
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
  cleanup();
  jobs.list = [job(null)];
  show({});
  expect(screen.getByRole('status')).toHaveTextContent('Making your first version');
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.getByRole('button', { name: /edit/i })).toBeEnabled();
  cleanup();
  jobs.list = [{ ...job(null), friendlyState: undefined, state: 'admitted' }];
  show({});
  expect(screen.getByRole('status')).toHaveTextContent('Waiting to start');
});

it('says a setup failed and lets its owner try again', () => {
  const fetch = vi.fn<(url: RequestInfo | URL) => Promise<Response>>(async () => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  show({ game: { ...game, creationStatus: 'failed' } });
  expect(screen.getByRole('alert')).toHaveTextContent('Setup failed.');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(screen.getByRole('status')).toHaveTextContent('Creating…');
  expect(fetch.mock.calls.some(([url]) => String(url).includes('/games/g1/resume'))).toBe(true);
});

it("says a maker's brand-new game is ready once nothing runs, and nothing for an older or played one", () => {
  show({ game: { ...game, createdAt: new Date().toISOString() } });
  expect(screen.getByRole('status')).toHaveTextContent('Ready');
  cleanup();
  show({ game: { ...game, createdAt: new Date().toISOString(), lastPlayedAt: new Date().toISOString() } });
  expect(screen.queryByRole('status')).toBeNull();
  cleanup();
  show({});
  expect(screen.queryByRole('status')).toBeNull();
});
