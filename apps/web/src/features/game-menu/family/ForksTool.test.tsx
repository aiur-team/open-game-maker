import type { OfferContents } from '@ogm/contracts/browser';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { ForksTool } from './ForksTool';
import { playerForks, type Forks, type OfferableVersion } from './forks-types';

const account = vi.hoisted(() => ({ userId: 'owner', sessionId: 'session-owner' }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: account.userId }, session: { id: account.sessionId } } }),
}));
vi.mock('../../../routes/admin/api', () => ({
  useAdminMe: () => ({
    attested: true,
    data: { user: { id: account.userId }, capability: 'creator', platformRole: 'none' },
  }),
}));

const data: Forks = {
  forkedFrom: null,
  forkReleaseId: 'r10',
  canOffer: false,
  canManageForks: true,
  history: [
    { id: 'r10', version: '10', live: true, summary: 'Boss rush' },
    { id: 'r8', version: '8', live: false, summary: 'Combo meter' },
  ],
  forks: [
    {
      id: 'night',
      title: 'Night Mode',
      creatorName: 'Sam',
      published: true,
      canPlay: true,
      baseReleaseId: 'r8',
      baseVersion: '8',
      versionsAhead: 2,
      features: [{ text: 'Lantern pickups', version: '2', description: 'Lanterns light nearby blocks.' }],
      status: 'offered',
      mergedIntoReleaseId: null,
    },
  ],
  offers: [
    {
      id: 'offer1',
      title: 'Night changes',
      from: { id: 'night', title: 'Night Mode' },
      creatorName: 'Sam',
      estimateSummary: 'Add lantern pickups',
      features: [{ text: 'Lantern pickups', version: '2', description: 'Lanterns light nearby blocks.' }],
    },
  ],
};
const leftOut: NonNullable<Forks['offers'][number]['leftOut']> = {
  changes: [{ kind: 'scene', name: 'Harbour' }, { kind: 'assets' }],
  checked: true,
};
const contents: OfferContents = {
  ...{ values: 3, assets: true },
  saved: [
    { kind: 'scene', name: 'Harbour', change: 'new' },
    { kind: 'preset', name: 'Fast', change: 'deleted' },
  ],
  code: { files: ['src/main.ts'], count: 1 },
  history: { commits: [{ subject: 'editor: save castle', at: '2026-12-22T10:00:00Z' }], count: 1 },
};
const send = async () => {
  const button = await screen.findByRole('button', { name: 'Offer to Castle' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};
const estimate = {
  sizeClass: 'small',
  rangeUnits: [2, 4],
  confidence: 'low',
  fits: true,
  allowance: { rangePercent: [2, 4], remainingPercent: 40, overBalance: false },
};
const forkResponse = (value: unknown) =>
  Response.json(value, {
    headers: {
      'x-ogm-user-id': account.userId,
      'x-ogm-capability': 'creator',
      'x-ogm-platform-role': 'none',
    },
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  account.userId = 'owner';
  account.sessionId = 'session-owner';
});

function setup(
  response: Forks = data,
  quote: unknown = estimate,
  take?: Promise<Response>,
  decline?: Promise<Response>,
  version: OfferableVersion = { id: 'b1', name: 'main', fromRev: 1, blocked: null },
  becomesPublic = false,
  contents?: OfferContents | null,
) {
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/forks')) return forkResponse(response);
    if (url.endsWith('/fork-check')) return Response.json({ state: 'ready', refusal: null });
    if (url.endsWith('/budget/estimate')) return Response.json(typeof quote === 'function' ? quote() : quote);
    if (url.endsWith('/take') && take) return take;
    if (url.endsWith('/decline') && decline) return decline;
    if (url.endsWith('/offerable'))
      return Response.json({ versions: [version], becomesPublic, listed: contents !== undefined });
    if (url.includes('/offerable/')) return Response.json({ contents });
    if (url.endsWith('/offers')) return Response.json({ ...data.offers[0], leftOut });
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { fetcher, client };
}

it('shows the fork at its base and opens real feature notes and a merge estimate', async () => {
  const { fetcher } = setup();
  const fork = await screen.findByRole('button', { name: /Night Mode/ });
  expect(screen.getByRole('list', { name: 'Fork version history' })).toHaveTextContent('from v8');
  fireEvent.click(fork);
  expect(screen.getByRole('heading', { name: 'Fork details' })).toBeVisible();
  fireEvent.click(screen.getByText('Lantern pickups'));
  expect(screen.getByText('Lanterns light nearby blocks.')).toBeVisible();
  expect(await screen.findByRole('img', { name: /Estimated cost 2–4%/ })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Merge into main' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Review offer' })).toBeEnabled();
  expect(fetcher).toHaveBeenCalledWith('/api/v1/budget/estimate', expect.objectContaining({ method: 'POST' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back to forks' }));
  expect(screen.getByRole('button', { name: /Night Mode/ })).toBeVisible();
});

it('hides merge controls from a player and preserves play', async () => {
  setup({ ...data, canManageForks: false, offers: [], forks: [{ ...data.forks[0]!, status: 'open' }] });
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.getByRole('button', { name: 'Play this fork' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Merge into main' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Staging step' })).toBeNull();
  expect(screen.queryByText('Estimated merge cost')).toBeNull();
});

it('labels an incomplete multi-release history as known changes', async () => {
  setup({
    ...data,
    canManageForks: false,
    offers: [],
    forks: [
      {
        ...data.forks[0]!,
        features: [{ text: 'Night music', version: '1.1.0' }],
        featuresComplete: false,
        featuresScope: 'latest',
        publisherView: {
          versionsAhead: 2,
          featuresComplete: false,
          featuresScope: 'history',
          features: [
            { text: 'Lantern pickups', version: '1.0.0' },
            { text: 'Night music', version: '1.1.0' },
          ],
        },
        status: 'open',
      },
    ],
  });
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.getByRole('heading', { name: 'Known release changes' })).toBeVisible();
  expect(screen.getByText('Lantern pickups')).toBeVisible();
  expect(screen.getByText('Night music')).toBeVisible();
});

it('removes the owner-only offered status in the player preview', () => {
  const preview = playerForks({
    ...data,
    publicLiveReleaseId: 'r10',
    forks: [{ ...data.forks[0]!, publiclyVisible: true }],
  });
  expect(preview.forks[0]).toMatchObject({
    status: 'open',
    mergedIntoReleaseId: null,
    baseReleaseId: null,
    baseVersion: null,
  });
  expect(preview.history.map((release) => release.id)).toEqual(['r10']);
  expect(preview.offers).toEqual([]);
});

it('disables an over-budget merge and shows the remaining allowance', async () => {
  setup(data, {
    ...estimate,
    fits: false,
    allowance: { rangePercent: [12, 12], remainingPercent: 8, overBalance: true },
  });
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(await screen.findByText('8% left')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Merge into main' })).toBeDisabled();
});

it('keeps a merge disabled when the estimate is unavailable', async () => {
  setup(data, {});
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(await screen.findByText('Estimate unavailable')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Merge into main' })).toBeDisabled();
});

it('explains why staging and the direct merge are unavailable', async () => {
  setup();
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  const staging = screen.getByRole('region', { name: 'Staging step' });
  expect(staging).toHaveTextContent('Unavailable');
  expect(staging).toHaveTextContent(/Private staging isn’t available yet/);
  const merge = screen.getByRole('button', { name: 'Merge into main' });
  expect(merge).toBeDisabled();
  expect(merge).toHaveAccessibleDescription(expect.stringContaining('Private staging isn’t available yet'));
});

it('shows review preparation while an offered change is being opened', async () => {
  setup(data, estimate, new Promise<Response>(() => {}));
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Review offer' }));
  expect((await screen.findByText('Preparing Night Mode')).closest('[role="status"]')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Preparing review…' })).toBeDisabled();
  expect(screen.getByText('Opening the changes in a new version. Main stays unchanged.')).toBeVisible();
});

it('disables the merge while decline is pending', async () => {
  setup(data, estimate, undefined, new Promise<Response>(() => {}));
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.getByRole('button', { name: 'Review offer' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Decline Night changes' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Review offer' })).toBeDisabled());
});

it('does not reuse a quote after a failed refresh', async () => {
  let valid = true;
  const { client } = setup(data, () => (valid ? estimate : {}));
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  await screen.findByRole('img', { name: /Estimated cost/ });
  valid = false;
  await client.invalidateQueries({ queryKey: ['fork-merge-estimate'] });
  expect(await screen.findByText('Estimate unavailable')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Merge into main' })).toBeDisabled();
});

it('supports the previous forks API response during an independent deployment', async () => {
  const old = {
    forkedFrom: null,
    forkReleaseId: null,
    canOffer: false,
    offers: [],
    forks: [{ id: 'legacy', title: 'Old fork', creatorName: 'Sam', published: true }],
  } as unknown as Forks;
  setup(old);
  fireEvent.click(await screen.findByRole('button', { name: /Old fork/ }));
  expect(screen.getByRole('button', { name: 'Play this fork' })).toBeEnabled();
});

it('does not show an earlier account’s cached forks while the new account loads', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => (account.userId === 'owner' ? forkResponse(data) : new Promise<Response>(() => {}))),
  );
  const view = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(view());
  expect(await screen.findByRole('button', { name: /Night Mode/ })).toBeVisible();
  account.userId = 'player';
  account.sessionId = 'session-player';
  rerender(view());
  expect(screen.queryByRole('button', { name: /Night Mode/ })).toBeNull();
});

it('hides retained private data after access is revoked in the same session', async () => {
  let allowed = true;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => (allowed ? forkResponse(data) : Response.json({ error: 'not_found' }, { status: 404 }))),
  );
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: /Night Mode/ })).toBeVisible();
  allowed = false;
  await client.invalidateQueries({ queryKey: ['game', 'g1', 'forks'] });
  expect(await screen.findByRole('alert')).toHaveTextContent('Forks unavailable');
  expect(screen.queryByRole('button', { name: /Night Mode/ })).toBeNull();
});

it('shows an empty state when there are no visible forks', async () => {
  setup({ ...data, forks: [], offers: [] });
  expect(await screen.findByText('No forks yet')).toBeVisible();
});

it('places an unmerged fork above the release it has caught up to, as on the board', async () => {
  setup({
    ...data,
    history: [
      { id: 'r10', version: '10', live: true },
      { id: 'r9', version: '9', live: false },
      { id: 'r8', version: '8', live: false },
      { id: 'r7', version: '7', live: false },
      { id: 'r6', version: '6', live: false },
    ],
    forks: [
      data.forks[0]!,
      {
        ...data.forks[0]!,
        id: 'chain',
        title: 'Chain sounds',
        baseReleaseId: 'r6',
        status: 'merged',
        mergedIntoReleaseId: 'r7',
      },
    ],
  });
  const list = await screen.findByRole('list', { name: 'Fork version history' });
  const rows = [...list.querySelectorAll('[role="listitem"]')].map(
    (row) => row.textContent?.match(/v\d+|Night Mode|Chain sounds/)?.[0],
  );
  expect(rows).toEqual(['v10', 'Night Mode', 'v9', 'v8', 'v7', 'Chain sounds', 'v6']);
  expect(screen.getByText('Merged')).toHaveClass('ft-pill', 'merged');
  expect(screen.getByRole('button', { name: 'Chain sounds fork' })).toHaveTextContent(/· merged into v7$/);
});

it('opens What’s new rows as the board’s accordion', async () => {
  setup();
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.getByText('Lantern pickups').closest('details')).toHaveClass('fd-feature');
  expect(screen.getByText('Lanterns light nearby blocks.')).not.toBeVisible();
  fireEvent.click(screen.getByText('Lantern pickups'));
  expect(screen.getByText('Lanterns light nearby blocks.')).toBeVisible();
});

it('names what an offer leaves out to the owner who reviews it', async () => {
  setup({ ...data, offers: [{ ...data.offers[0]!, leftOut }] });
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.getByText('Not included: scene Harbour, asset choices')).toBeVisible();
});

it('tells the owner when an offer could not be checked', async () => {
  setup({ ...data, offers: [{ ...data.offers[0]!, leftOut: { changes: [], checked: false } }] });
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.getByText('Some changes couldn’t be checked')).toBeVisible();
});

it('names what an offer leaves out to the maker who sent it', async () => {
  setup({ ...data, canOffer: true, forkedFrom: { id: 'g0', title: 'Castle' }, forks: [], offers: [] });
  fireEvent.click(await screen.findByRole('button', { name: /All my changes/ }));
  expect(await screen.findByText(/Not included/)).toHaveTextContent('Not included: scene Harbour, asset choices');
});

const copy: Forks = { ...data, canOffer: true, forkedFrom: { id: 'g0', title: 'Castle' }, forks: [], offers: [] };

it('tells a copy’s maker before sending why it can’t be offered', async () => {
  setup(copy, undefined, undefined, undefined, { id: 'b1', name: 'main', fromRev: 4, blocked: 'new_build' });
  expect(await screen.findByRole('button', { name: /All my changes/ })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent(
    'This copy has a new build, so its changes can’t be offered yet. Changes you make from now on can.',
  );
});

it('tells a copy’s maker before sending when everyone can read the original', async () => {
  const said = 'Everyone can read the files of Castle, so also your change once it is taken.';
  setup(copy, undefined, undefined, undefined, undefined, true);
  await screen.findByRole('button', { name: /All my changes/ });
  expect(screen.getByText(said)).toBeVisible();
  cleanup();
  setup(copy);
  await screen.findByRole('button', { name: /All my changes/ });
  expect(screen.queryByText(said)).toBeNull();
});

it('offers what was changed since the last build', async () => {
  const { fetcher } = setup(copy, undefined, undefined, undefined, {
    ...{ id: 'b1', name: 'main', fromRev: 4, blocked: null },
  });
  fireEvent.click(await screen.findByRole('button', { name: /My changes since the last build/ }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringMatching(/\/offers$/),
      expect.objectContaining({ body: JSON.stringify({ branchId: 'b1', fromRev: 4 }) }),
    ),
  );
});

const listed = () => screen.getAllByRole('listitem').map((item) => item.textContent);

it('shows a copy’s maker what goes along before anything is sent', async () => {
  const { fetcher } = setup(copy, undefined, undefined, undefined, undefined, false, contents);
  fireEvent.click(await screen.findByRole('button', { name: /All my changes/ }));
  expect(await screen.findByText('Code: 1 file')).toBeVisible();
  expect(listed()).toEqual(expect.arrayContaining(['3 settings', 'Scene Harbour new', 'Preset Fast deleted']));
  expect(listed()).toEqual(expect.arrayContaining(['Asset choices', 'src/main.ts', 'Dec 22 · editor: save castle']));
  expect(screen.getByText('1 save')).toBeVisible();
  expect(screen.queryByText(/runs .* code in your game/)).toBeNull();
  const sent = [expect.stringMatching(/\/offers$/), expect.anything()] as const;
  expect(fetcher).not.toHaveBeenCalledWith(...sent);
  await send();
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith(...sent));
});

it('says why a game can’t be forked only where nobody came to offer changes', async () => {
  const text = 'This game has no published version to fork yet.';
  const refused = { ...copy, forkReleaseId: null, forkRefusal: 'not_published' as const };
  setup(refused);
  expect(await screen.findByRole('button', { name: /All my changes/ })).toBeVisible();
  expect(screen.queryByText(text)).toBeNull();
  cleanup();
  setup({ ...refused, canOffer: false });
  expect(await screen.findByText(text)).toBeVisible();
});

it('names code as code to the owner before taking an offer', async () => {
  const code = { files: ['.github/workflows/ci.yml', 'src/main.ts'], count: 2 };
  setup({ ...data, offers: [{ ...data.offers[0]!, contents: { ...contents, code } }] });
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.getByText('Code: 1 file')).toBeVisible();
  expect(listed()).toContain('src/main.ts');
  expect(screen.getByText('Code that isn’t taken: 1 GitHub workflow file')).toBeVisible();
  expect(screen.getByText(/^Taking the offer runs .+’s code in your game\.$/)).toBeVisible();
  cleanup();
  setup({ ...data, offers: [{ ...data.offers[0]!, contents: { ...contents, code: { files: [], count: 0 } } }] });
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.queryByText(/code in your game/)).toBeNull();
});

it('lets the owner read and decline, not take, an offer whose maker lost access', async () => {
  setup({ ...data, offers: [{ ...data.offers[0]!, contents, senderLostAccess: true }] });
  fireEvent.click(await screen.findByRole('button', { name: /Night Mode/ }));
  expect(screen.getByText(/no longer has access to this copy/)).toBeVisible();
  expect(screen.getByText('Code: 1 file')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Review offer' })).toBeDisabled();
  expect(screen.getByRole('button', { name: /^Decline / })).toBeEnabled();
});

it('does not tell the maker of a copy that there are no forks', async () => {
  setup(copy);
  expect(await screen.findByRole('heading', { name: 'Fork of Castle' })).toBeVisible();
  expect(screen.queryByText(/No forks/)).toBeNull();
});

it('sends nothing when nothing changed, and only a range of changes when git can’t compare the games', async () => {
  const nothing = { ...contents, values: 0, saved: [], assets: false, code: { files: [], count: 0 } };
  setup(copy, undefined, undefined, undefined, undefined, false, nothing);
  fireEvent.click(await screen.findByRole('button', { name: /All my changes/ }));
  expect(await screen.findByText('No changes yet')).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Offer to/ })).toBeNull();
  cleanup();

  const version = { id: 'b1', name: 'main', fromRev: 1, blocked: null };
  const range = (asRange: OfferableVersion['asRange']) =>
    setup(copy, undefined, undefined, undefined, { ...version, asRange }, false, null);
  const { fetcher } = range({ fromRev: 4, blocked: null });
  fireEvent.click(await screen.findByRole('button', { name: /All my changes/ }));
  await send();
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringMatching(/\/offers$/),
      expect.objectContaining({ body: JSON.stringify({ branchId: 'b1', fromRev: 4 }) }),
    ),
  );
  cleanup();
  range({ fromRev: 4, blocked: 'new_build' });
  fireEvent.click(await screen.findByRole('button', { name: /All my changes/ }));
  expect(await screen.findByText(/This copy has a new build/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Offer to/ })).toBeNull();
});
