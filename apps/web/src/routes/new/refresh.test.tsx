import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import {
  packAssets,
  press,
  selectionBar,
  stubCatalogue,
} from '../../components/asset-browser/new-game-browser.testing';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { scopeTransport } from '../../features/scope-chat/transport';
import { NewGameScreen, route } from './route';

beforeAll(() => NewGameScreen.load());

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));
vi.mock('../admin/api', () => ({
  useAdminMe: () => ({ data: { user: { id: 'creator' }, capability: 'creator' }, attested: true }),
}));

const conversation = [
  { id: 'm1', actor: 'agent', text: 'What should the player do first?', at: '2026-12-21T12:00:00Z' },
  { id: 'm2', actor: 'creator', text: 'Find a lantern.', at: '2026-12-21T12:00:01Z' },
].map((message) => ({ ...message, job_id: 'draft:d_1', kind: 'text' }) as StreamedChatMessage);

async function open(entry: string) {
  const router = createMemoryRouter(
    [
      { path: '/new', element: route.element },
      { path: '/all', element: <p>Games</p> },
    ],
    { initialEntries: [entry] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  // The wizard opens once the server has said whether another device went on with the game.
  await waitFor(() => expect(view.container).not.toBeEmptyDOMElement());
  const address = () => `${router.state.location.pathname}${router.state.location.search}`;
  return { view, address, go: (to: string) => act(() => router.navigate(to)) };
}

/** A browser drops the page without running React's clean-up, so put back what that clean-up removes. */
function refresh({ view, address }: Awaited<ReturnType<typeof open>>, entry = address()) {
  const kept = [sessionStorage, localStorage].map((store) => [store, Object.entries(store)] as const);
  view.unmount();
  for (const [store, entries] of kept) for (const [key, value] of entries) store.setItem(key, value as string);
  return open(entry);
}

const pick = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json([])),
  );
  vi.spyOn(scopeTransport, 'createSession').mockResolvedValue({ sessionId: 'd_1', jobId: 'draft:d_1' });
  vi.spyOn(scopeTransport, 'getSession').mockResolvedValue({
    sessionId: 'd_1',
    chatJobId: 'draft:d_1',
    status: 'open',
  });
  vi.spyOn(scopeTransport, 'abandonSession').mockResolvedValue(undefined);
  vi.spyOn(scopeTransport, 'subscribe').mockImplementation((_job, onMessage) => {
    for (const message of conversation) onMessage(message, true);
    return () => undefined;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('comes back to the same Talk conversation and picks after a refresh', async () => {
  const wizard = await open('/new?step=genre');
  fireEvent.click(pick('Adventure'));
  await wizard.go('/new?step=talk');
  await screen.findByText('Find a lantern.');

  await refresh(wizard);
  expect(await screen.findByText('Find a lantern.')).toBeVisible();
  expect(within(screen.getByRole('group', { name: 'Your picks' })).getByText('Adventure')).toBeVisible();
  // A second draft would be a new conversation, and one without the picks would make a different game.
  expect(scopeTransport.createSession).toHaveBeenCalledTimes(1);
});

it('turns the picks into the finished card once the plan is ready, and keeps the talk open', async () => {
  vi.mocked(scopeTransport.getSession).mockResolvedValue({
    sessionId: 'd_1',
    chatJobId: 'draft:d_1',
    status: 'agreed',
    scope: {
      session_id: 'd_1',
      revision: 1,
      title: 'Lantern Isle',
      tagline: 'Relight the harbour before night falls.',
      summary: 'A cozy island adventure.',
      scope: { included: [], excluded: [] },
      tickets: [{ key: 'a', title: 'Island', skills: [], dependsOn: [], acceptanceCriteria: ['It loads.'] }],
      complexity: 1,
      open_questions: [],
      ideas: [],
    },
  });
  const wizard = await open('/new?step=genre');
  fireEvent.click(pick('Adventure'));
  await wizard.go('/new?step=talk');

  const card = await screen.findByRole('region', { name: 'Lantern Isle' });
  expect(within(card).getByText('Relight the harbour before night falls.')).toBeVisible();
  expect(within(card).getByRole('group', { name: 'Your picks' })).toHaveTextContent('Adventure');
  expect(screen.getAllByRole('group', { name: 'Your picks' })).toHaveLength(1);
  expect(screen.getByText('Find a lantern.')).toBeVisible();
});

it('keeps the first pick through a refresh on the page a New Game link opens', async () => {
  const wizard = await open('/new');
  fireEvent.click(pick('Adventure'));
  await refresh(wizard);
  expect(pick('Adventure')).toHaveAttribute('aria-pressed', 'true');
});

// What is checked is wanted, so without its thumb the game would be planned with what the creator turned down.
it.each([
  { step: 'adjust', assets: packAssets('Knight', 'sprite', 1), pick: 'Knight 1' },
  { step: 'sound', assets: packAssets('Rain', 'music', 1), pick: 'Rain 1' },
])(
  'keeps a thumbs-down that still waits for its check mark in $step',
  { timeout: 30_000 },
  async ({ step, assets, pick }) => {
    stubCatalogue(assets);
    const wizard = await open(`/new?step=${step}`);
    await press(`Select ${pick}`);
    fireEvent.click(selectionBar().getByRole('button', { name: 'Thumbs down on the selection' }));

    await (await refresh(wizard)).go('/new?step=talk');
    const assetPreferences = [expect.objectContaining({ name: pick, review: 'avoid' })];
    await waitFor(() =>
      expect(scopeTransport.createSession).toHaveBeenCalledWith(
        'new-draft',
        expect.objectContaining({ assetPreferences }),
      ),
    );
  },
);

it('keeps New Game and its conversation when the maker steps out to another page (#3256)', async () => {
  const wizard = await open('/new?step=genre');
  fireEvent.click(pick('Adventure'));
  await wizard.go('/new?step=talk');
  await screen.findByText('Find a lantern.');
  await wizard.go('/all');
  expect(scopeTransport.abandonSession).not.toHaveBeenCalled();

  await wizard.go('/new');
  fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
  expect(wizard.address()).toBe('/new?step=talk');
  await screen.findByText('Find a lantern.');
  expect(scopeTransport.createSession).toHaveBeenCalledTimes(1);
});

it('offers a wizard closed with the app back from a New Game link, and lets the maker start over (#3256)', async () => {
  const wizard = await open('/new?step=genre');
  fireEvent.click(pick('Adventure'));
  const again = await refresh(wizard, '/new');
  expect(await screen.findByRole('dialog', { name: 'Continue your new game?' })).toBeVisible();
  expect(again.address()).toBe('/new?step=genre');
  fireEvent.click(pick('Continue'));
  expect(pick('Adventure')).toHaveAttribute('aria-pressed', 'true');
  await refresh(again, '/new');
  fireEvent.click(await screen.findByRole('button', { name: 'Start over' }));
  await waitFor(() => expect(pick('Adventure')).toHaveAttribute('aria-pressed', 'false'));
  expect(screen.queryByRole('dialog', { name: 'Continue your new game?' })).toBeNull();
});
