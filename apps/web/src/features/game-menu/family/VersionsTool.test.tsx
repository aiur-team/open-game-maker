import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { rawControls } from '../raw-controls.testing';
import { VersionsTool } from './VersionsTool';

vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

const releases = [1, 2].map((n) => ({
  id: `r${n}`,
  version: String(n),
  buildId: `b${n}`,
  publishedAt: '2026-12-01T00:00:00Z',
  changelog: { summary: `Change ${n}`, items: [] },
}));
const forest = { id: 'b7', name: 'forest', status: 'active', version: '3', latestBuildId: null };
const branches: object[] = [{ id: 'main', name: 'main', status: 'active', version: '3', latestBuildId: null }, forest];

let path = '';
let players: object | undefined;
const Where = () => {
  path = useLocation().pathname;
  return null;
};

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/all']}>
        <VersionsTool gameId="g1" />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => {
  const answers = {
    get releases() {
      return { releases, players };
    },
    branches: { branches },
    builds: { builds: [] },
    previews: { previews: [] },
    'clashing-offers': { offers: [] },
  };
  const game = { id: 'g1', ownerId: 'owner', visibility: 'listed', releaseState: 'released', canManageRelease: true };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const answer = answers[url.split('/').at(-1) as keyof typeof answers] ?? game;
      return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } });
    }),
  );
  show();
});

afterEach(() => {
  cleanup();
  players = undefined;
  vi.unstubAllGlobals();
});

// Kevin, 2026-12-22 (#3849): the play circle stands in the version's row, beside the arrow that opens it.
it('plays a version from its row, and opens the row without playing it', async () => {
  const row = await screen.findByRole('button', { name: /^v1/ });
  const list = within(screen.getByRole('list', { name: 'Versions' }));
  const plays = list.getAllByRole('link');
  expect(plays.map((play) => [play.getAttribute('aria-label'), play.getAttribute('href')])).toEqual([
    ['Play Main', '/g/g1?v=main&mode=play'],
    ['Play v2', '/g/g1?build=b2'],
    ['Play v1', '/g/g1?build=b1'],
  ]);
  fireEvent.click(row);
  expect(row).toHaveAttribute('aria-expanded', 'true');
  expect(path).toBe('/all');
  expect(list.getAllByRole('link')).toEqual(plays);
  fireEvent.click(row);
  fireEvent.click(plays[2]!);
  expect(row).toHaveAttribute('aria-expanded', 'false');
  expect(path).toBe('/g/g1');
});

// Kevin, 2026-12-22 (#3849): "a clearer button with icon “Roll back”, no need for version or subtext". VersionsOld.dc.html puts it below the notes.
it('offers Roll back below the notes of an older version', async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^v1/ }));
  const rollBack = screen.getByRole('button', { name: 'Roll back to v1' });
  expect(rollBack).toHaveTextContent(/^Roll back$/);
  const notes = screen.getByRole('region', { name: 'Changes in v1' });
  expect(rollBack.compareDocumentPosition(notes)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  expect(rawControls(document.body)).toEqual([]);
});

it('lists the other versions in rows of the same kind, without a play circle', async () => {
  const row = await screen.findByRole('button', { name: /^v1/ });
  const others = within(screen.getByRole('list', { name: 'Other versions' }));
  expect(others.getByRole('button', { name: 'Other versions forest' })).toHaveClass(...row.classList);
  expect(others.queryByRole('link')).toBeNull();
  fireEvent.click(others.getByRole('button', { name: 'Other versions forest' }));
  expect(others.queryByRole('button', { name: /^Other versions/ })).toBeNull();
  expect(others.getByRole('button', { name: 'forest' })).toHaveAttribute('aria-expanded', 'true');
  expect(others.getByRole('button', { name: 'Merge forest' })).toHaveTextContent(/^Merge$/);
});

it('says that a version was changed on GitHub, and what its maker can do', async () => {
  cleanup();
  localStorage.clear();
  const changed = (at: string) => {
    cleanup();
    branches[1] = { ...forest, changedOutside: at };
    show();
  };
  changed('2026-12-30T10:00:00.000Z');
  const folded = 'Other versions Not looked at yet forest · Changed on GitHub';
  fireEvent.click(await screen.findByRole('button', { name: folded }));
  const row = screen.getByRole('button', { name: 'forest Changed on GitHub' });
  expect(row.closest('li')).toHaveTextContent('your changes stay safe here');
  expect(screen.getByRole('button', { name: 'New version from here' })).toBeEnabled();
  /* The mark goes once the version was looked at, and comes back when it is changed outside again after a save. */
  changed('2026-12-30T10:00:00.000Z');
  expect(await screen.findByRole('button', { name: 'Other versions forest' })).toBeInTheDocument();
  changed('2026-12-30T11:00:00.000Z');
  expect(await screen.findByRole('button', { name: folded })).toBeInTheDocument();
  branches[1] = forest;
});

// "Live" was on a version that no player had (#4519).
it('says what players have while a new version is on its way to them, then that it is live', async () => {
  cleanup();
  players = { state: 'saving', version: '1' };
  show();
  expect(await screen.findByRole('button', { name: /^v2 Saving for players…/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^v1 Live/ })).toBeInTheDocument();
  players = { state: 'retrying', version: '1', reason: 'unreachable' };
  const waiting = 'v2 Not with players The players’ server doesn’t answer. Trying again.';
  expect(await screen.findByRole('button', { name: waiting }, { timeout: 5_000 })).toBeInTheDocument();
  players = { state: 'live', version: '2' };
  expect(await screen.findByRole('button', { name: /^v2 Live/ }, { timeout: 5_000 })).toBeInTheDocument();
  expect(screen.getAllByText('Live')).toHaveLength(1);
}, 15_000);

it('calls no version live that stays on this server', async () => {
  cleanup();
  players = { state: 'here' };
  show();
  expect(await screen.findByRole('button', { name: /^v2/ })).toBeInTheDocument();
  expect(screen.queryByText('Live')).toBeNull();
});
