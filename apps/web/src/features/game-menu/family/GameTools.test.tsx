import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rawControls } from '../raw-controls.testing';
import { CogTools, type ToolGame } from './GameTools';
import '../../../test/all-windows';

vi.mock('../../worker-builds/useWorkers', () => ({
  useWorkers: () => ({
    workers: [
      { ticket: 'g1:41', title: 'Forest road', percent: 55, etaSeconds: null, state: 'in-progress' },
      { ticket: 'g1:73', title: 'Boss door', percent: 20, etaSeconds: null, state: 'parked' },
      { ticket: 'g1:16', title: 'UI kit', percent: null, etaSeconds: null, state: 'human-review' },
      { ticket: 'g1:52', title: 'Cave entrance', percent: null, etaSeconds: null, state: 'queued' },
    ],
    loading: false,
    error: false,
  }),
}));
vi.mock('../../commands-inbox/commands', () => ({
  useCreatorCommands: () => ({ commands: [{ game_id: 'g1', ticket: '73' }], sessions: [] }),
}));
vi.mock('../../build-chat/jobs', () => ({ useMyJobs: () => ({ jobs: [] }), isTerminal: () => false }));
vi.mock('../../worker-builds/usePastTickets', () => ({
  usePastTickets: () => ({
    tickets: [
      { ticket: '3', title: 'Old menu', outcome: 'Cancelled' },
      { ticket: '4', title: 'Title card', outcome: 'Completed' },
    ],
  }),
}));
vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('../../../routes/admin/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../routes/admin/api')>()),
  useAdminMe: () => ({ attested: true, data: { user: { id: 'owner' }, capability: 'creator', platformRole: 'none' } }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const users = [
  { email: 'player@example.test', name: 'Player', userId: 'player', role: 'player', access: 'hide' },
  { email: 'maker@example.test', name: 'Ari', userId: 'maker', role: 'maker', access: 'play' },
  { email: 'owner@example.test', name: 'Owner', userId: 'owner', role: 'maker', access: 'edit' },
  { email: 'invite@example.test', name: null, userId: null, role: 'player', access: 'hide' },
];

const releases = [1, 2].map((n) => ({
  id: `r${n}`,
  version: String(n),
  buildId: `b${n}`,
  publishedAt: '2026-12-01T00:00:00Z',
  changelog: { summary: `Change ${n}`, items: [] },
}));
const allForks = {
  forkedFrom: { id: 'g0', title: 'Blobs VS Blocks' },
  forkReleaseId: 'r2',
  canOffer: false,
  canManageForks: true,
  history: [{ id: 'r2', version: '2', live: true }],
  offers: [] as object[],
  forks: [
    {
      id: 'g2',
      title: 'Blobs Zen',
      creatorName: 'Ada',
      published: true,
      canPlay: true,
      baseReleaseId: 'r2',
      baseVersion: '2',
      versionsAhead: 1,
      features: [],
      status: 'open',
      mergedIntoReleaseId: null,
    },
    {
      id: 'g3',
      title: 'Blobs Night',
      creatorName: 'Owner',
      published: false,
      canPlay: true,
      baseReleaseId: 'r2',
      baseVersion: '2',
      versionsAhead: null,
      features: [],
      status: 'open',
      mergedIntoReleaseId: null,
    },
  ],
};
let forks_: object = allForks;
let forkStatus = 201;
let branches_: object[] = [{ id: 'main', name: 'main', status: 'active', version: '3', latestBuildId: null }];

beforeEach(() => {
  forks_ = allForks;
  forkStatus = 201;
  branches_ = [{ id: 'main', name: 'main', status: 'active', version: '3', latestBuildId: null }];
});
let game_ = { id: 'g1', ownerId: 'owner', visibility: 'private', releaseState: 'released', canManageRelease: true };

function renderCog(game: Partial<ToolGame> = {}) {
  const fetcher = vi.fn(
    async (url: string, init?: RequestInit) =>
      new Response(
        JSON.stringify(
          init?.method === 'PUT'
            ? {}
            : url.endsWith('/budget/estimate')
              ? {
                  sizeClass: 'small',
                  rangeUnits: [2, 4],
                  confidence: 'low',
                  fits: true,
                  allowance: { rangePercent: [2, 4], remainingPercent: 40, overBalance: false },
                }
              : url.endsWith('/take')
                ? { offer: {}, plan: { id: 'merge1', targetBranchId: 'b7' } }
                : url.endsWith('/offers') || url.endsWith('/decline')
                  ? {}
                  : url.endsWith('/fork')
                    ? forkStatus === 201
                      ? { game: { id: 'g9' } }
                      : { rights: [{ asset: 'pack/hero.png' }] }
                    : url.endsWith('/forks')
                      ? forks_
                      : url.endsWith('/fork-check')
                        ? { state: 'ready', refusal: null }
                        : url.includes('/access')
                          ? { users }
                          : url.endsWith('/branches')
                            ? { branches: branches_ }
                            : url.endsWith('/offerable')
                              ? { versions: [{ id: 'main', name: 'main', fromRev: 1, blocked: null }] }
                              : url.endsWith('/builds')
                                ? { builds: [] }
                                : url.endsWith('/releases')
                                  ? { releases }
                                  : game_,
        ),
        {
          status: url.endsWith('/fork') ? forkStatus : 200,
          headers: {
            'content-type': 'application/json',
            'x-ogm-user-id': 'owner',
            'x-ogm-capability': 'creator',
            'x-ogm-platform-role': 'none',
          },
        },
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  const onEscape = vi.fn();
  let path = '';
  function Where() {
    path = useLocation().pathname;
    return null;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/all']}>
        <CogTools game={{ id: 'g1', ownerId: 'owner', canManageAccess: true, ...game }} onEscape={onEscape} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetcher, onEscape, path: () => path };
}

// Ticket 2155: Activity expands where the cog is. #3956: Versions opens in a window over the list.
const forkButton = () => screen.findByText('Fork this game', { selector: 'button:enabled, button:enabled *' });

it('opens Activity in place and Versions in a window, with Back and Escape returning', () => {
  const { onEscape, path } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  expect(screen.getByRole('button', { name: /Forest road/ })).toHaveTextContent('Working');
  expect(screen.getByRole('button', { name: /UI kit/ })).toHaveTextContent('Needs you');
  // An open decision stops even a parked ticket: it must read as waiting, not hide in Build order.
  expect(screen.getByRole('button', { name: /Boss door/ })).toHaveTextContent('Needs you');
  // A task that waits is not being worked on (#3759).
  fireEvent.click(screen.getByRole('button', { name: /^Build order\s*1 next/ }));
  expect(screen.getByRole('button', { name: /Cave entrance/ })).toHaveTextContent('Next');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));
  expect(screen.getByRole('dialog', { name: 'Versions' })).toBeVisible();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Back' }), { key: 'Escape' });
  expect(onEscape).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole('button', { name: /^Versions/ }), { key: 'Escape' });
  expect(onEscape).toHaveBeenCalledOnce();
  expect(path()).toBe('/all');
});

it('explains the agent-edit limit on the version edit link', async () => {
  branches_.push({ id: 'b2', name: 'Night sky', status: 'active' });
  renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));
  fireEvent.click((await screen.findByText('Night sky')).closest('button')!);
  const edit = screen.getByRole('link', { name: /^Edit Night sky/ });
  expect(edit).toHaveTextContent('Agent edits are only available on the main version.');
  expect(edit).toHaveAttribute('href', '/g/g1?v=b2&mode=edit');
});

// Core #2423: tiles, rows, folds, segmented choices, orbs and status pills come from the UI library.
it('builds every tool from the UI library', async () => {
  forks_ = {
    ...allForks,
    offers: [
      {
        id: 'offer1',
        title: 'Chain',
        from: { id: 'g2', title: 'Blobs Zen' },
        creatorName: 'Ada',
        estimateSummary: 'Add chain sounds',
      },
    ],
  };
  renderCog();
  const container = document.body;
  expect(screen.getByRole('button', { name: /^Activity/ })).toHaveClass('ogm-glass-menu-item');
  // The queued ticket is not counted as working, as in Activity (#5184).
  expect(screen.getByRole('button', { name: /^Activity/ })).toHaveTextContent('1 working');
  expect(rawControls(container)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('ogm-glass-orb');
  expect(within(screen.getByRole('button', { name: /Forest road/ })).getByText('Working')).toHaveClass(
    'ogm-glass-status',
  );
  fireEvent.click(screen.getByRole('button', { name: /^Completed/ }));
  expect(rawControls(container)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));
  const who = await screen.findByRole('group', { name: 'Who can play' });
  expect(who).toHaveClass('ogm-glass-segmented');
  fireEvent.click(await screen.findByRole('button', { name: /^Main/ }));
  expect(screen.getByRole('button', { name: /^New version/ })).toHaveClass('ogm-glass-button');
  expect(rawControls(container)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: /^Forks/ }));
  expect(screen.getByRole('button', { name: 'Back to game' })).toHaveFocus();
  fireEvent.click(await screen.findByRole('button', { name: /Blobs Zen/ }));
  expect(screen.getByRole('button', { name: 'Decline Chain' })).toHaveClass('ogm-glass-orb');
  fireEvent.click(screen.getByRole('button', { name: 'Back to forks' }));
  expect(screen.getByRole('button', { name: /^Fork this game/ })).toHaveClass('ogm-glass-button');
  expect(rawControls(container)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: /^Access/ }));
  expect(await screen.findByRole('group', { name: 'Ari access' })).toHaveClass('ogm-glass-segmented');
  expect(rawControls(container)).toEqual([]);
  // Access.dc.html is a page over the tiles (#4861): Back closes it.
  const page = screen.getByRole('dialog', { name: 'Access' });
  fireEvent.click(within(page).getByRole('button', { name: 'Back' }));
  expect(page).not.toBeInTheDocument();
});

it('groups game access by owner, users and invites while keeping the access controls', async () => {
  const { fetcher } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Access/ }));
  const members = await screen.findByRole('list', { name: 'Users' });
  const maker = within(members).getByRole('group', { name: 'Ari access' });
  // Access.dc.html, approved in #2583: the choices are words, and the chosen one takes the info blue.
  expect(
    within(maker)
      .getAllByRole('button')
      .map(({ textContent }) => textContent),
  ).toEqual(['Hide', 'Play', 'Edit']);
  expect(maker).toHaveAttribute('data-tone', 'info');
  expect(within(members).getByText('Maker')).toBeVisible();
  expect(within(screen.getByRole('list', { name: 'Owner' })).queryByRole('group')).toBeNull();
  const invited = screen.getByRole('list', { name: 'Invited' });
  expect(within(invited).getByRole('group', { name: 'invite@example.test access' })).toBeVisible();
  expect(
    within(within(members).getByRole('group', { name: 'Player access' })).getByRole('button', { name: 'Edit' }),
  ).toBeDisabled();
  fireEvent.click(within(maker).getByRole('button', { name: 'Edit' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/games/g1/access/maker%40example.test',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ access: 'edit' }) }),
    ),
  );
});

it('sends a play invitation for this game and only submits once while sending', async () => {
  const { fetcher } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Access/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Invite by email' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Invite by email' }));
  fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'guest@example.test' } });

  let finishSend: (response: Response) => void = () => {};
  fetcher.mockImplementationOnce(() => new Promise((resolve) => (finishSend = resolve)));
  fireEvent.click(dialog.getByRole('button', { name: 'Send invitation' }));
  const sending = await dialog.findByRole('button', { name: 'Sending…' });
  expect(sending).toBeDisabled();
  fireEvent.click(sending);
  expect(fetcher.mock.calls.filter(([path]) => path === '/api/v1/invites')).toHaveLength(1);
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/invites',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ kind: 'play', email: 'guest@example.test', gameId: 'g1' }),
    }),
  );

  finishSend(new Response(null, { status: 201 }));
  expect(await screen.findByRole('status')).toHaveTextContent('Invitation sent.');
  expect(screen.queryByRole('dialog', { name: 'Invite by email' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Access' })).toBeVisible();
});

it('keeps the invitation address and lets the owner retry after a sending error', async () => {
  const { fetcher } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Access/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Invite by email' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Invite by email' }));
  const email = dialog.getByLabelText('Email');
  fireEvent.change(email, { target: { value: 'guest@example.test' } });

  fetcher.mockResolvedValueOnce(new Response(null, { status: 502 }));
  fireEvent.click(dialog.getByRole('button', { name: 'Send invitation' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('Couldn’t send the invitation.');
  expect(email).toHaveValue('guest@example.test');
  fetcher.mockResolvedValueOnce(new Response(null, { status: 201 }));
  fireEvent.click(dialog.getByRole('button', { name: 'Send invitation' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Invitation sent.');
});

it('counts who can play or edit the game and nobody it is hidden from (#5261)', async () => {
  renderCog();
  expect(await screen.findByText('2 people')).toBeVisible();
});

// An admin may release another creator's coming-soon game but not manage its people.
it('leaves Access out for someone who can only release the game', () => {
  const { fetcher } = renderCog({ canManageAccess: false });
  expect(screen.getByRole('button', { name: /^Versions/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Access/ })).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

// Kevin asked what Completed counts: closed work, with cancelled never counted as done.
it('says what Completed counts and opens it in place', () => {
  renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Activity/ }));
  const completed = screen.getByRole('button', { name: /^Completed/ });
  expect(completed).toHaveTextContent('1 done · 1 cancelled');
  fireEvent.click(completed);
  expect(screen.getByText('Old menu')).toBeVisible();
});

// Only an older release can be rolled back to; the live one is already what players have.
it('lists releases newest first and offers roll back only for older ones', async () => {
  renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));
  fireEvent.click(await screen.findByRole('button', { name: /^v2/ }));
  expect(screen.queryByRole('button', { name: /^Roll back/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^v1/ }));
  expect(screen.getByRole('button', { name: /^Roll back to v1/ })).toBeVisible();
  const play = screen.getByRole('link', { name: 'Play v1' });
  expect(play).toHaveAttribute('href', '/g/g1?build=b1');
  expect(play).not.toHaveTextContent(/\S/);
});

it('makes a private game playable by listing and releasing it', async () => {
  const { fetcher } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));
  expect(await screen.findByRole('button', { name: 'Private' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Playable' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/games/g1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ visibility: 'listed', releaseState: 'released' }),
      }),
    ),
  );
});

// The server lists a coming-soon game as it releases it unless told to keep visibility: Private must say so.
it('never lists a coming-soon game when asked to make it private', async () => {
  const before = game_;
  game_ = { ...before, releaseState: 'coming_soon' };
  const { fetcher } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Private' }));
  await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true));
  const [, init] = fetcher.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
  expect(JSON.parse(String(init!.body))).toMatchObject({ visibility: 'private', preserveVisibility: true });
  game_ = before;
});

// An admin who is not the owner can show the Soon card, so the same button has to take it down again.
it('lets a non-owner turn Soon off without listing the game', async () => {
  const before = game_;
  game_ = { ...before, ownerId: 'someone', releaseState: 'coming_soon' };
  const { fetcher } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));
  expect(await screen.findByRole('button', { name: 'Playable' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Soon' }));
  await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true));
  const [, init] = fetcher.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
  expect(JSON.parse(String(init!.body))).toEqual({ releaseState: 'released', preserveVisibility: true });
  game_ = before;
});

// The rollback dialog is portalled out of the tool: its Escape must close it and leave the cog where it was.
it('goes from the rollback step to the list with Escape, and closes nothing', async () => {
  const { onEscape } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Versions/ }));
  fireEvent.click(await screen.findByRole('button', { name: /^v1/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Roll back to v1' }));
  const window = within(screen.getByRole('dialog', { name: 'Versions' }));
  expect(window.getByRole('heading', { name: 'Back to v1' })).toBeVisible();
  fireEvent.keyDown(window.getByRole('button', { name: 'Back' }), { key: 'Escape' });
  expect(window.getByRole('heading', { name: 'Versions' })).toBeVisible();
  expect(window.getByRole('button', { name: 'Roll back to v1' })).toHaveFocus();
  expect(onEscape).not.toHaveBeenCalled();
});

// Ticket 1455: a game's copies sit under it; someone else's shows once published, and anyone may make their own.
it('lists the original and the forks, and makes your own version from the published release', async () => {
  const { fetcher, path } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Forks/ }));
  expect(await screen.findByRole('link', { name: /Blobs VS Blocks\s*Original/ })).toHaveAttribute('href', '/g/g0');
  fireEvent.click(screen.getByRole('button', { name: /Blobs Zen/ }));
  expect(screen.getByRole('button', { name: 'Play this fork' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Back to forks' }));
  expect(screen.getByRole('button', { name: /Blobs Night/ })).toBeVisible();
  fireEvent.click(await forkButton());
  await waitFor(() => expect(path()).toBe('/g/g9'));
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/games/g1/fork',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ releaseId: 'r2', visibility: 'private' }) }),
  );
});

it('says why a game whose assets are protected cannot be copied', async () => {
  forkStatus = 422;
  renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Forks/ }));
  fireEvent.click(await forkButton());
  expect(await screen.findByRole('alert')).toHaveTextContent('This game uses assets that can’t be copied');
});

it('offers no copy when the game cannot be copied', async () => {
  forks_ = { ...allForks, forkedFrom: null, forkReleaseId: null, canOffer: false, forks: [], offers: [] };
  const { fetcher } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Forks/ }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/v1/games/g1/forks', expect.anything()));
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Fork this game' })).toBeNull();
});

// Ticket 2340: a copy's maker offers a version's changes back; the original's owner reviews it in a new version or
// declines it.
it("lists what was offered back, and reviews an offer in a new version's merge or declines it", async () => {
  forks_ = {
    ...allForks,
    offers: [
      {
        id: 'offer1',
        title: 'Chain counter sound',
        from: { id: 'g2', title: 'Blobs Zen' },
        creatorName: 'Ada',
        estimateSummary: 'Add chain sounds',
      },
    ],
  };
  const { fetcher, path } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Forks/ }));
  fireEvent.click(await screen.findByRole('button', { name: /Blobs Zen/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Decline Chain counter sound' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/games/g1/offers/offer1/decline',
      expect.objectContaining({ method: 'POST' }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Review offer' }));
  await waitFor(() => expect(path()).toBe('/g/g1/merge/merge1'));
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/games/g1/offers/offer1/take',
    expect.objectContaining({ method: 'POST' }),
  );
});

it("offers a copy's changed versions back to the original", async () => {
  forks_ = { ...allForks, canOffer: true };
  const { fetcher } = renderCog();
  fireEvent.click(screen.getByRole('button', { name: /^Forks/ }));
  const group = await screen.findByRole('group', { name: 'Offer back to Blobs VS Blocks' });
  fireEvent.click(within(group).getByRole('button', { name: /All my changes/ }));
  await waitFor(() =>
    expect(within(group).getByRole('button', { name: /All my changes/ })).toHaveTextContent('Offered'),
  );
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/games/g1/offers',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ branchId: 'main', fromRev: 1 }) }),
  );
});
