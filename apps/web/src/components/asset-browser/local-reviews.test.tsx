import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ComposerAssetDrawer } from '../../features/build-chat/ComposerAssetDrawer';
import { AssetBrowser } from './AssetBrowser';
import { resetLocalReviewDrafts, useLocalReviews } from './local-reviews';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
});

const names = ['Knight', 'Mage', 'Archer', 'Barbarian', 'Druid'];

function stubApi(allowed: readonly string[] = []) {
  const tiles = names.map((title) => ({
    id: title.toLowerCase(),
    title,
    kind: 'sprite',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    previews: {},
    usedIn: [],
  }));
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
    if (url.includes('/assets/allowlist'))
      return Response.json({ ok: true, assets: allowed.map((id) => ({ id })), dislikes: [] });
    if (url === '/api/catalog/browser')
      return Response.json({ trail: [], categories: [], packs: {}, assets: tiles, nextCursor: null });
    return Response.json([]);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function openDrawer(onAttach: (items: readonly unknown[]) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AssetBrowser surface="drawer" game={{ id: 'game', name: 'Sample' }} reviewDraftKey="draft" onAttach={onAttach} />
    </QueryClientProvider>,
  );
}

async function review(name: string, vote: 'Thumbs up' | 'Thumbs down', note?: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Review ${name}` }, { timeout: 15_000 }));
  const dialog = screen.getByRole('dialog', { name });
  fireEvent.click(within(dialog).getByRole('button', { name: vote }));
  if (note) fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: note } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
}

it(
  'keeps unsent thumbs and notes when the drawer closes, then adds them with the picks in one message',
  { timeout: 60_000 },
  async () => {
    const fetch = stubApi();
    const onAttach = vi.fn();
    const first = openDrawer(onAttach);
    await review('Knight', 'Thumbs up');
    await review('Mage', 'Thumbs down', 'Too shiny');
    expect(await screen.findByRole('button', { name: 'Send 2 reviews to the agent' })).toBeVisible();
    first.unmount();

    openDrawer(onAttach);
    expect(await screen.findByRole('button', { name: 'Review Knight, thumbs up' }, { timeout: 15_000 })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Review Mage, thumbs down, has a note' })).toBeVisible();
    for (const name of ['Archer', 'Barbarian', 'Druid'])
      fireEvent.click(screen.getByRole('checkbox', { name: `Select ${name}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '3 selected' })).getByRole('button', { name: 'Done' }));

    await waitFor(() => expect(onAttach).toHaveBeenCalledTimes(1));
    expect(onAttach.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ id: 'knight', review: 'want' }),
      expect.objectContaining({ id: 'mage', review: 'avoid', note: 'Too shiny' }),
      expect.objectContaining({ id: 'archer' }),
      expect.objectContaining({ id: 'barbarian' }),
      expect.objectContaining({ id: 'druid' }),
    ]);
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/games/game/assets/allowlist',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ ids: ['knight'] }) }),
    );
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/games/game/assets/allowlist/dislikes',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ ids: ['mage'], note: 'Too shiny', source: 'Chat' }),
      }),
    );
  },
);

it('keeps the reviews unsent when saving them fails', { timeout: 30_000 }, async () => {
  const fetch = stubApi();
  const onAttach = vi.fn();
  openDrawer(onAttach);
  await review('Knight', 'Thumbs up');
  const browse = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url: string, init?: RequestInit) =>
    init?.method === 'POST' ? new Response(null, { status: 403 }) : browse(url),
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Archer' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '1 selected' })).getByRole('button', { name: 'Done' }));

  expect(await screen.findByText('Could not save reviews. Try again.')).toBeVisible();
  expect(onAttach).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Clear the selection' }));
  expect(screen.getByRole('button', { name: 'Review Knight, thumbs up' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Send 1 review to the agent' })).toBeVisible();
});

it('unchecks only what it sent, not what was ticked meanwhile', { timeout: 30_000 }, async () => {
  stubApi();
  const onAttach = vi.fn();
  openDrawer(onAttach);
  await review('Knight', 'Thumbs up');
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Archer' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '1 selected' })).getByRole('button', { name: 'Done' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Druid' }));
  await waitFor(() => expect(onAttach).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(screen.getByRole('checkbox', { name: 'Select Archer' })).toHaveAttribute('aria-checked', 'false'),
  );
  expect(screen.getByRole('checkbox', { name: 'Select Druid' })).toHaveAttribute('aria-checked', 'true');
});

it('does not carry an already sent review into a later message', { timeout: 30_000 }, async () => {
  stubApi();
  const onAttach = vi.fn();
  openDrawer(onAttach);
  await review('Knight', 'Thumbs up');
  fireEvent.click(await screen.findByRole('button', { name: 'Send 1 review to the agent' }));
  await waitFor(() => expect(onAttach).toHaveBeenCalledTimes(1));
  expect(onAttach.mock.calls[0]![0]).toEqual([expect.objectContaining({ id: 'knight', review: 'want' })]);

  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Knight, thumbs up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '1 selected' })).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(onAttach).toHaveBeenCalledTimes(2));
  expect(onAttach.mock.calls[1]![0]).toEqual([expect.not.objectContaining({ review: 'want' })]);
});

it('keeps a chat draft’s unsent reviews with the game they were made for', { timeout: 30_000 }, async () => {
  stubApi();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const drawer = (game: string) => (
    <QueryClientProvider client={client}>
      <ComposerAssetDrawer game={{ id: game, name: game }} draftKey="thread" onAttach={vi.fn()} onClose={vi.fn()} />
    </QueryClientProvider>
  );
  const view = render(drawer('castle'));
  await review('Knight', 'Thumbs up');
  view.rerender(drawer('forest'));
  expect(await screen.findByRole('button', { name: 'Review Knight' }, { timeout: 5000 })).toBeVisible();
  view.rerender(drawer('castle'));
  expect(await screen.findByRole('button', { name: 'Review Knight, thumbs up' }, { timeout: 15_000 })).toBeVisible();
});

const ratings = () => within(screen.getByRole('dialog', { name: 'Ratings' }));

it('sends what the ratings list says after a change and a removal', { timeout: 30_000 }, async () => {
  const fetch = stubApi();
  const onAttach = vi.fn();
  openDrawer(onAttach);
  await review('Knight', 'Thumbs up');
  await review('Mage', 'Thumbs up');
  await review('Archer', 'Thumbs down');
  fireEvent.click(await screen.findByRole('button', { name: /^Edit ratings/ }));
  fireEvent.click(ratings().getByRole('button', { name: 'Thumbs down on Knight' }));
  fireEvent.click(ratings().getByRole('button', { name: 'Remove Archer' }));
  fireEvent.click(ratings().getByRole('button', { name: 'Close ratings' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Send 2 reviews to the agent' }));

  await waitFor(() => expect(onAttach).toHaveBeenCalledTimes(1));
  const sent = onAttach.mock.calls[0]![0] as { id: string; review?: string }[];
  expect(Object.fromEntries(sent.map((item) => [item.id, item.review]))).toEqual({ knight: 'avoid', mage: 'want' });
  const saved = fetch.mock.calls.filter(([url, init]) => url.includes('/assets/allowlist') && init?.method === 'POST');
  expect(saved.map(([, init]) => (JSON.parse(String(init!.body)) as { ids: string[] }).ids).sort()).toEqual([
    ['knight'],
    ['mage'],
  ]);
});

it('shows what the game has again once an unsent rating is removed', { timeout: 30_000 }, async () => {
  stubApi(['knight']);
  openDrawer(vi.fn());
  fireEvent.click(await screen.findByRole('button', { name: 'Review Knight, thumbs up' }, { timeout: 15_000 }));
  const review = within(screen.getByRole('dialog', { name: 'Knight' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs down' }));
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Edit ratings, 0 thumbs up, 1 thumbs down/ }));
  fireEvent.click(ratings().getByRole('button', { name: 'Remove Knight' }));
  expect(await screen.findByRole('button', { name: 'Review Knight, thumbs up' })).toBeVisible();
});

it('shows the saved thumb again when only the unsent thumb is taken back', { timeout: 30_000 }, async () => {
  stubApi(['knight']);
  openDrawer(vi.fn());
  fireEvent.click(await screen.findByRole('button', { name: 'Review Knight, thumbs up' }, { timeout: 15_000 }));
  const review = within(screen.getByRole('dialog', { name: 'Knight' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs down' }));
  fireEvent.change(review.getByRole('textbox'), { target: { value: 'Too shiny' } });
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Edit ratings/ }));
  fireEvent.click(ratings().getByRole('button', { name: 'Thumbs down on Knight' }));
  fireEvent.click(ratings().getByRole('button', { name: 'Close ratings' }));
  expect(await screen.findByRole('button', { name: 'Review Knight, thumbs up, has a note' })).toBeVisible();
});

it('sends a checked asset without a rating that was removed after it was checked', { timeout: 30_000 }, async () => {
  stubApi();
  const onAttach = vi.fn();
  openDrawer(onAttach);
  await review('Knight', 'Thumbs up', 'Lead hero');
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Knight, thumbs up, has a note' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review Knight, thumbs up, has a note' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Knight' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Thumbs up' }));
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: '' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Done' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add a note to the selection' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '1 selected' })).getByRole('button', { name: 'Done' }));

  await waitFor(() => expect(onAttach).toHaveBeenCalledTimes(1));
  const [sent] = onAttach.mock.calls[0]![0] as { id: string; review?: string; note?: string }[];
  expect([sent?.id, sent?.review, sent?.note]).toEqual(['knight', undefined, undefined]);
});

it('keeps the totals in place while the last rating is being changed', { timeout: 30_000 }, async () => {
  stubApi();
  openDrawer(vi.fn());
  await review('Knight', 'Thumbs up');
  fireEvent.click(await screen.findByRole('button', { name: /^Edit ratings/ }));
  fireEvent.click(ratings().getByRole('button', { name: 'Thumbs up on Knight' }));
  expect(screen.getByRole('button', { name: /^Edit ratings, 0 thumbs up, 0 thumbs down/ })).toBeVisible();
  fireEvent.click(ratings().getByRole('button', { name: 'Thumbs down on Knight' }));
  fireEvent.click(ratings().getByRole('button', { name: 'Close ratings' }));
  expect(await screen.findByRole('button', { name: 'Send 1 review to the agent' })).toBeVisible();
});

it('holds no more removals for the chat than one request can take', () => {
  const { result } = renderHook(() =>
    useLocalReviews({ draftKey: 'chat', limit: 2, saved: () => ({ vote: 'want' }), hasGame: true }),
  );
  const takeBack = (...ids: string[]) => {
    let taken: boolean | undefined;
    const items = ids.map((id) => ({ id, name: id }));
    act(() => void (taken = result.current.apply(items, null)));
    return taken;
  };
  expect(takeBack('a', 'b')).toBe(true);
  expect(takeBack('c')).toBe(false);
  expect(result.current.pending.map(({ item }) => item.id)).toEqual(['a', 'b']);
});

it('still shows the rating of a category when it opens again, because the game has none', async () => {
  const openHook = () =>
    renderHook(() => useLocalReviews({ draftKey: 'chat', limit: 2, saved: () => ({}), hasGame: true }));
  const { result, unmount } = openHook();
  const category = { id: 'category:visual', name: 'Visual', categoryPath: ['visual'] };
  act(() => void result.current.apply([{ id: 'a', name: 'a' }, category], 'avoid'));
  await act(() => result.current.send(async () => ({ notes: [], assets: [] })));
  unmount();
  expect(Object.values(openHook().result.current.reviews)).toEqual([
    expect.objectContaining({ item: category, vote: 'avoid', pending: false }),
  ]);
});
