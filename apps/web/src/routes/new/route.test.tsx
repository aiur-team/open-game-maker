import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { cloneElement, useEffect, type ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const access = vi.hoisted(() => ({ capability: 'player' as 'player' | 'creator', failed: false, attested: true }));
const abandonDraft = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'user' } } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () =>
    access.failed
      ? { data: undefined, isError: true }
      : { data: { user: { id: 'user' }, capability: access.capability }, isError: false, attested: access.attested },
}));
vi.mock('./NewGameScreen', () => ({
  NewGameScreen: () => {
    useEffect(() => abandonDraft, []);
    return (
      <label>
        Creation
        <input aria-label="Game title" />
      </label>
    );
  },
}));

import { NewGameScreen, route } from './route';

beforeAll(() => NewGameScreen.load());

let client: QueryClient;
let newGames: { limit: number | null; remaining: number | null };
beforeEach(() => {
  // A wizard that was under way stays kept on the device (#3256); each case starts from none.
  localStorage.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  newGames = { limit: 2, remaining: 2 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ weeklyJobs: { newGames, resetsAt: '2026-11-09T08:00:00.000Z' } })),
  );
});
afterEach(() => vi.unstubAllGlobals());

function newRoute(entry = '/new') {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/new" element={cloneElement(route.element as ReactElement)} />
          <Route path="/all" element={<p>Games</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderNew(entry?: string) {
  return render(newRoute(entry));
}

/** The wizard opens once the server has said whether another device went on with the game. */
const gameTitle = () => screen.findByRole('textbox', { name: 'Game title' });

describe('new game route', () => {
  it('redirects a player who follows a creation link', async () => {
    access.capability = 'player';
    access.failed = false;
    access.attested = true;
    renderNew();
    expect(await screen.findByText('Games')).toBeVisible();
    expect(screen.queryByText('Creation')).toBeNull();
  });

  it('opens creation for a game maker', async () => {
    access.capability = 'creator';
    access.failed = false;
    access.attested = true;
    renderNew();
    expect(await screen.findByText('Creation')).toBeVisible();
  });

  it('does not expose creation when the account lookup fails', () => {
    access.capability = 'creator';
    access.failed = true;
    renderNew();
    expect(screen.queryByText('Creation')).toBeNull();
    expect(screen.queryByText('Games')).toBeNull();
  });

  it('does not expose creation from an unverified cached role', () => {
    access.capability = 'creator';
    access.failed = false;
    access.attested = false;
    renderNew();
    expect(screen.queryByRole('textbox', { name: 'Game title' })).toBeNull();
    expect(screen.queryByText('Games')).toBeNull();
  });

  it('keeps the same creator’s draft while the renewed session is being verified', async () => {
    abandonDraft.mockClear();
    access.capability = 'creator';
    access.failed = false;
    access.attested = true;
    const { rerender } = renderNew();
    fireEvent.change(await gameTitle(), { target: { value: 'Lantern Bay' } });

    access.attested = false;
    rerender(newRoute());
    expect(screen.queryByRole('textbox', { name: 'Game title' })).toBeNull();
    expect(abandonDraft).not.toHaveBeenCalled();

    access.attested = true;
    rerender(newRoute());
    expect(screen.getByRole('textbox', { name: 'Game title' })).toHaveValue('Lantern Bay');
  });

  it('keeps an opened wizard through an account lookup failure while hiding its controls', async () => {
    abandonDraft.mockClear();
    access.capability = 'creator';
    access.failed = false;
    access.attested = true;
    const { rerender } = renderNew();
    fireEvent.change(await gameTitle(), { target: { value: 'Lantern Bay' } });

    access.failed = true;
    rerender(newRoute());
    expect(screen.queryByRole('textbox', { name: 'Game title' })).toBeNull();
    expect(abandonDraft).not.toHaveBeenCalled();

    access.failed = false;
    rerender(newRoute());
    expect(screen.getByRole('textbox', { name: 'Game title' })).toHaveValue('Lantern Bay');
  });
});

describe('the last new game of the week', () => {
  const sheet = () => screen.queryByRole('dialog', { name: 'Last new game this week' });
  /** The wizard has the week's count, so a pop-up that isn't there is not merely late. */
  const counted = () => waitFor(() => expect(client.getQueryData(['energy'])).toBeDefined());
  beforeEach(() => {
    access.capability = 'creator';
    access.failed = false;
    access.attested = true;
  });

  it('says so as soon as the creator starts it, and lets them carry on', async () => {
    newGames = { limit: 2, remaining: 1 };
    renderNew();
    expect(await screen.findByRole('dialog', { name: 'Last new game this week' })).toHaveTextContent(
      /New games start again .*\.Editing your games doesn’t count/,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(sheet()).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Game title' })).toBeVisible();
  });

  it('lets the creator keep it for later', async () => {
    newGames = { limit: 2, remaining: 1 };
    renderNew();
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(await screen.findByText('Games')).toBeVisible();
  });

  it('counts afresh rather than trusting what an earlier screen read', async () => {
    client.setQueryData(['energy'], { weeklyJobs: { newGames, resetsAt: '2026-11-09T08:00:00.000Z' } });
    newGames = { limit: 2, remaining: 1 };
    renderNew();
    expect(await screen.findByRole('dialog', { name: 'Last new game this week' })).toBeVisible();
  });

  it.each([
    ['more than one is left', { limit: 2, remaining: 2 }],
    ['none is left', { limit: 2, remaining: 0 }],
    ['new games are unlimited', { limit: null, remaining: null }],
  ])('stays away when %s', async (_name, left) => {
    newGames = left;
    renderNew();
    await counted();
    expect(sheet()).toBeNull();
  });

  it('stays away from a wizard already under way, also when its own game brings the count to one', async () => {
    newGames = { limit: 2, remaining: 1 };
    const underWay = renderNew('/new?step=talk');
    expect(sheet()).toBeNull();
    underWay.unmount();
    client.clear();
    localStorage.clear();

    newGames = { limit: 2, remaining: 2 };
    renderNew();
    await counted();
    newGames = { limit: 2, remaining: 1 };
    await client.refetchQueries({ queryKey: ['energy'] });
    expect(sheet()).toBeNull();
  });
});
