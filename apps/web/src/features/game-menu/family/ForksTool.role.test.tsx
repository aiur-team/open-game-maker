import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { ForksTool } from './ForksTool';
import { playerForks, publisherForks } from './forks-types';
import { setViewAs } from '../../../lib/api/view-as';

const account = vi.hoisted(() => ({ capability: 'creator', platformRole: 'admin', attested: true }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u1' }, session: { id: 's1' } } }),
}));
vi.mock('../../../routes/admin/api', () => ({
  useAdminMe: () => ({ attested: account.attested, data: { user: { id: 'u1' }, ...account } }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  account.capability = 'creator';
  account.platformRole = 'admin';
  account.attested = true;
  setViewAs('u1', null);
});

const roleResponse = (body: unknown, capability = account.capability, platformRole = account.platformRole) =>
  Response.json(body, {
    headers: {
      'x-ogm-user-id': 'u1',
      'x-ogm-capability': capability,
      'x-ogm-platform-role': platformRole,
    },
  });

it('does not reuse private forks or offerable versions after same-session role changes', async () => {
  let resolveCreator!: (response: Response) => void;
  let resolvePlayer!: (response: Response) => void;
  const creator = new Promise<Response>((resolve) => {
    resolveCreator = resolve;
  });
  const player = new Promise<Response>((resolve) => {
    resolvePlayer = resolve;
  });
  const common = { forkedFrom: { id: 'origin', title: 'Original' }, forkReleaseId: null, history: [] };
  const owner = {
    ...common,
    canOffer: true,
    canManageForks: true,
    forks: [{ id: 'private', title: 'Private fork', creatorName: 'Sam', published: false }],
    offers: [],
  };
  let calls = 0;
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith('/branches'))
      return Response.json({ branches: [{ id: 'b1', name: 'Secret branch', status: 'active', headRev: 1 }] });
    if (url.endsWith('/forks')) return ++calls === 1 ? roleResponse(owner) : calls === 2 ? creator : player;
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(view());
  expect(await screen.findByRole('button', { name: /Private fork/ })).toBeVisible();
  expect(await screen.findByText('Secret branch')).toBeVisible();

  account.platformRole = 'none';
  rerender(view());
  expect(screen.queryByRole('button', { name: /Private fork/ })).toBeNull();
  expect(screen.queryByText('Secret branch')).toBeNull();
  await waitFor(() => expect(calls).toBe(2));
  await act(async () =>
    resolveCreator(roleResponse({ ...common, canOffer: true, canManageForks: false, forks: [], offers: [] })),
  );
  expect(await screen.findByText('Secret branch')).toBeVisible();

  account.capability = 'player';
  rerender(view());
  expect(screen.queryByText('Secret branch')).toBeNull();
  await waitFor(() => expect(calls).toBe(3));
  await act(async () =>
    resolvePlayer(roleResponse({ ...common, canOffer: false, canManageForks: false, forks: [], offers: [] })),
  );
  expect(await screen.findByRole('link', { name: /Original/ })).toBeVisible();
  expect(screen.queryByText('Secret branch')).toBeNull();
  expect(screen.queryByText(/Offer to/)).toBeNull();
});

it('keeps owner data hidden when the player request fails', async () => {
  let resolvePlayer!: (response: Response) => void;
  const player = new Promise<Response>((resolve) => {
    resolvePlayer = resolve;
  });
  let calls = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!url.endsWith('/forks')) return Response.json({});
      if (++calls > 1) return player;
      return roleResponse({
        forkedFrom: null,
        forkReleaseId: null,
        canOffer: false,
        canManageForks: true,
        history: [],
        offers: [],
        forks: [{ id: 'private', title: 'Private fork', creatorName: 'Sam', published: false }],
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(view());
  expect(await screen.findByRole('button', { name: /Private fork/ })).toBeVisible();
  account.attested = false;
  rerender(view());
  expect(screen.queryByRole('button', { name: /Private fork/ })).toBeNull();
  account.capability = 'player';
  account.platformRole = 'none';
  account.attested = true;
  rerender(view());
  expect(screen.queryByRole('button', { name: /Private fork/ })).toBeNull();
  await waitFor(() => expect(calls).toBe(2));
  await act(async () => resolvePlayer(Response.json({ error: 'offline' }, { status: 503 })));
  expect(await screen.findByRole('alert')).toHaveTextContent('Forks unavailable');
  expect(screen.queryByRole('button', { name: /Private fork/ })).toBeNull();
});

it('rejects an owner-shaped response authenticated as a different role', async () => {
  account.capability = 'player';
  account.platformRole = 'none';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      roleResponse(
        {
          forkedFrom: null,
          forkReleaseId: null,
          canOffer: false,
          history: [],
          forks: [{ id: 'private', title: 'Private fork', creatorName: 'Sam', published: false }],
          offers: [],
        },
        'creator',
        'admin',
      ),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Forks unavailable');
  expect(screen.queryByRole('button', { name: /Private fork/ })).toBeNull();
});

it('preserves administrator access when the account capability is player', async () => {
  account.capability = 'player';
  account.platformRole = 'admin';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      roleResponse({
        forkedFrom: null,
        forkReleaseId: null,
        canOffer: false,
        canManageForks: true,
        history: [],
        forks: [{ id: 'private', title: 'Private fork', creatorName: 'Sam', published: false }],
        offers: [],
      }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: /Private fork/ })).toBeVisible();
});

it('preserves granted private forks and the Original link for an authenticated player', async () => {
  account.capability = 'player';
  account.platformRole = 'none';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      roleResponse({
        forkedFrom: { id: 'origin', title: 'Original game' },
        forkReleaseId: null,
        canOffer: true,
        canManageForks: true,
        history: [],
        offers: [],
        forks: [{ id: 'private', title: 'Shared fork', creatorName: 'Sam', published: true, canPlay: true }],
      }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: /Shared fork/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /Original game/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Shared fork/ }));
  expect(screen.queryByRole('button', { name: 'Merge into main' })).toBeNull();
});

it('projects an administrator response to public data when viewing as creator', async () => {
  account.platformRole = 'none';
  setViewAs('u1', 'creator');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      roleResponse(
        {
          forkedFrom: null,
          forkReleaseId: null,
          canOffer: false,
          canManageForks: true,
          history: [],
          offers: [],
          forks: [{ id: 'private', title: 'Private fork', creatorName: 'Sam', published: false }],
        },
        'creator',
        'admin',
      ),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('No forks yet')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Private fork/ })).toBeNull();
});

it('projects a public fork back to its player-visible release when previewing a lower role', () => {
  const latest = { text: 'Night music', version: '1.1.0' };
  const data = {
    publicLiveReleaseId: 'live',
    forkedFrom: null,
    forkReleaseId: null,
    canOffer: false,
    canManageForks: true,
    history: [{ id: 'live', version: '1.0.0', live: true }],
    offers: [],
    forks: [
      {
        id: 'fork',
        title: 'Night Mode',
        creatorName: 'Sam',
        published: true,
        baseReleaseId: 'base',
        baseVersion: '1.0.0',
        canPlay: true,
        publiclyVisible: true,
        status: 'open' as const,
        mergedIntoReleaseId: null,
        versionsAhead: null,
        featuresComplete: false,
        featuresScope: 'latest' as const,
        features: [latest],
        publisherView: {
          versionsAhead: 2,
          featuresComplete: false,
          featuresScope: 'history' as const,
          features: [{ text: 'Private old note', version: '1.0.0' }, latest],
        },
      },
    ],
  };

  expect(playerForks(data).forks[0]).toMatchObject({
    versionsAhead: null,
    featuresComplete: false,
    featuresScope: 'latest',
    features: [latest],
  });
  expect(playerForks(data).forks[0]).not.toHaveProperty('publisherView');
  expect(publisherForks(data).forks[0]).toMatchObject({
    featuresScope: 'history',
    features: [{ text: 'Private old note', version: '1.0.0' }, latest],
  });
});

it('rejects responses without authenticated role headers', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        forkedFrom: null,
        forkReleaseId: null,
        canOffer: false,
        canManageForks: true,
        history: [],
        offers: [],
        forks: [{ id: 'private', title: 'Private fork', creatorName: 'Sam', published: false }],
      }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Forks unavailable');
  expect(screen.queryByRole('button', { name: /Private fork/ })).toBeNull();
});
