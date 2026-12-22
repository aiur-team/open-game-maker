import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AssetBrowserItem } from '../glass/asset-browser/types';
import { AssetBrowser } from './AssetBrowser';
import { resetLocalReviewDrafts, useLocalReviews } from './local-reviews';
import { packAssets, press, selectionBar } from './new-game-browser.testing';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));

type Rating = { vote: 'want' | 'avoid'; note?: string };
type Save = { ids: string[]; note?: string };
const assets = packAssets('Knight', 'sprite', 3);
/** What the game has on record, as its server keeps it. */
let game: Map<string, Rating>;
let reads: number;
let readsFail: boolean;
/** Runs before each save, and can refuse it. */
let onSave: (save: Save) => Promise<Response | undefined>;

beforeEach(() => {
  game = new Map();
  reads = 0;
  readsFail = false;
  onSave = async () => undefined;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/browser'))
      return Response.json({ trail: [], categories: [], packs: { knight: 3 }, assets, nextCursor: null });
    if (!url.includes('/games/game/assets')) return Response.json([]);
    if (init?.body) {
      const save = JSON.parse(String(init.body)) as Save;
      const refused = await onSave(save);
      if (refused) return refused;
      for (const id of save.ids) {
        if (url.endsWith('/decisions')) game.delete(id);
        else game.set(id, url.endsWith('/dislikes') ? { vote: 'avoid', note: save.note } : { vote: 'want' });
      }
      return Response.json({ ok: true });
    }
    reads++;
    if (readsFail) return new Response(null, { status: 502 });
    const having = (vote: Rating['vote']) => [...game].filter(([, rating]) => rating.vote === vote);
    return Response.json({
      assets: having('want').map(([id]) => ({ id })),
      dislikes: having('avoid').map(([id, { note }]) => ({ id, note, at: '2026-12-22T00:00:00Z', source: 'Chat' })),
    });
  });
});
afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
});

const slow = { timeout: 30_000 };
const open = (onAttach?: (items: readonly AssetBrowserItem[]) => void) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AssetBrowser surface="picks" game={{ id: 'game', name: 'Sample' }} onAttach={onAttach} />
    </QueryClientProvider>,
  );
const onRecord = () => Object.fromEntries(game);
/** Opens an asset's window, taps a thumb there, writes a note, and closes it with its check. */
async function review(name: string, thumb?: 'up' | 'down', note?: string) {
  await press(new RegExp(`^Review ${name}`));
  const dialog = within(screen.getByRole('dialog', { name }));
  if (thumb) fireEvent.click(dialog.getByRole('button', { name: `Thumbs ${thumb}` }));
  if (note !== undefined) fireEvent.change(dialog.getByRole('textbox', { name: 'Note' }), { target: { value: note } });
  fireEvent.click(dialog.getByRole('button', { name: 'Done' }));
}
/** Holds the next save until the returned function is called. */
function holdSave() {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  onSave = async () => void (await held);
  return () => release();
}

it('saves what was rated during a save, even when the sheet has closed by then', slow, async () => {
  const release = holdSave();
  const sheet = open();
  await review('Knight 1', 'up');
  await review('Knight 2', 'down', 'Too dark');
  sheet.unmount();
  expect(onRecord()).toEqual({});
  release();
  await waitFor(() =>
    expect(onRecord()).toEqual({ 'knight-1': { vote: 'want' }, 'knight-2': { vote: 'avoid', note: 'Too dark' } }),
  );
});

it('keeps a rating that could not be saved for when the sheet opens again', slow, async () => {
  onSave = async () => new Response(null, { status: 503 });
  const sheet = open();
  await review('Knight 1', 'down', 'Too dark');
  expect(await screen.findByText('Could not save reviews. Try again.')).toBeVisible();
  sheet.unmount();

  onSave = async () => undefined;
  open();
  expect(await screen.findByRole('button', { name: 'Review Knight 1, thumbs down, has a note' })).toBeVisible();
  await press('Send 1 review to the game');
  await waitFor(() => expect(onRecord()).toEqual({ 'knight-1': { vote: 'avoid', note: 'Too dark' } }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull());
});

/** With a chat, a review waits until it is sent to the agent. */
const ways: [way: string, onAttach: (() => void) | undefined][] = [
  ['straight to the game', undefined],
  ['with the chat', () => {}],
];
const sendIfItWaits = async (onAttach?: () => void) => {
  if (onAttach) await press(/^Send \d+ reviews? to the agent/);
};
const bar = (name: string) => selectionBar().getByRole('button', { name });

it.each(ways)('shows what the game has now, not what an earlier sheet saved, %s', slow, async (_, onAttach) => {
  const sheet = open(onAttach);
  await review('Knight 1', 'up');
  await sendIfItWaits(onAttach);
  await waitFor(() => expect(onRecord()).toEqual({ 'knight-1': { vote: 'want' } }));
  sheet.unmount();
  game.set('knight-1', { vote: 'avoid', note: 'Too dark' });
  open(onAttach);
  expect(await screen.findByRole('button', { name: 'Review Knight 1, thumbs down, has a note' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Edit ratings/ })).toBeNull();
});

it.each(ways)('keeps the note on an asset that gets its thumbs-down again, %s', slow, async (_, onAttach) => {
  game.set('knight-1', { vote: 'avoid', note: 'Too dark' });
  open(onAttach);
  await press('Select Knight 1');
  await press('Select Knight 2');
  fireEvent.click(bar('Thumbs down on the selection'));
  fireEvent.click(bar('Apply to the selection'));
  await sendIfItWaits(onAttach);
  await waitFor(() =>
    expect(onRecord()).toEqual({ 'knight-1': { vote: 'avoid', note: 'Too dark' }, 'knight-2': { vote: 'avoid' } }),
  );
});

it.each(ways)('changes the note on an asset that the game dislikes, %s', slow, async (_, onAttach) => {
  game.set('knight-1', { vote: 'avoid', note: 'Too shiny' });
  open(onAttach);
  await review('Knight 1', undefined, 'Too dark');
  await sendIfItWaits(onAttach);
  await waitFor(() => expect(onRecord()).toEqual({ 'knight-1': { vote: 'avoid', note: 'Too dark' } }));
});

it.each(ways)('takes back a thumb that the game has, %s', slow, async (_, onAttach) => {
  game.set('knight-1', { vote: 'want' });
  open(onAttach);
  // A note that still waits for the chat must not stand in for the thumb.
  if (onAttach) await review('Knight 1', undefined, 'Lead hero');
  await review('Knight 1', 'up');
  await sendIfItWaits(onAttach);
  await waitFor(() => expect(onRecord()).toEqual({}));
  expect(screen.getByRole('button', { name: /^Review Knight 1/ })).not.toHaveAccessibleName(/thumbs/);
});

it('takes back a thumb in a window that was opened while that thumb was being saved', slow, async () => {
  const release = holdSave();
  open();
  await review('Knight 1', 'up');
  await press('Review Knight 1, thumbs up');
  const before = reads;
  release();
  await waitFor(() => expect(reads).toBeGreaterThan(before));
  await act(() => new Promise((resolve) => setTimeout(resolve)));
  const dialog = within(screen.getByRole('dialog', { name: 'Knight 1' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Thumbs up' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(onRecord()).toEqual({}));
});

it('takes back a thumb that was saved, when the game’s ratings could not be loaded again', slow, async () => {
  open();
  await screen.findByRole('button', { name: 'Review Knight 1' });
  readsFail = true;
  await review('Knight 1', 'up');
  expect(await screen.findByText(/^Could not load game assets/)).toBeVisible();
  await review('Knight 1', 'up');
  await waitFor(() => expect(onRecord()).toEqual({}));
});

it('sends a changed thumb with the note that the asset has, and nothing once it is changed back', slow, async () => {
  game.set('knight-1', { vote: 'avoid', note: 'Too big' }).set('knight-2', { vote: 'avoid', note: 'Too dark' });
  const onAttach = vi.fn();
  open(onAttach);
  await review('Knight 1', 'up');
  expect(await screen.findByRole('button', { name: 'Review Knight 1, thumbs up, has a note' })).toBeVisible();
  await review('Knight 2', 'up');
  await review('Knight 2', 'up');
  expect(await screen.findByRole('button', { name: 'Review Knight 2, thumbs down, has a note' })).toBeVisible();
  await press('Send 1 review to the agent');
  await waitFor(() => expect(onAttach).toHaveBeenCalledOnce());
  expect(onAttach.mock.calls[0]![0]).toEqual([
    expect.objectContaining({ id: 'knight-1', review: 'want', note: 'Too big' }),
  ]);
});

it('attaches an asset that was picked, although its thumb was taken back', slow, async () => {
  game.set('knight-1', { vote: 'want' });
  const onAttach = vi.fn();
  open(onAttach);
  await review('Knight 1', 'up');
  await press('Select Knight 1');
  fireEvent.click(bar('Attach to chat'));
  await waitFor(() => expect(onAttach).toHaveBeenCalledOnce());
  expect(onAttach.mock.calls[0]![0]).toEqual([expect.objectContaining({ id: 'knight-1', review: null })]);
  expect(onRecord()).toEqual({});
});

it('attaches more assets only once the reviews on their way have arrived', slow, async () => {
  const release = holdSave();
  const onAttach = vi.fn();
  open(onAttach);
  await review('Knight 1', 'up');
  await sendIfItWaits(onAttach);
  await press('Select Knight 2');
  expect(bar('Attach to chat')).toBeDisabled();
  release();
  await waitFor(() => expect(bar('Attach to chat')).toBeEnabled());
  fireEvent.click(bar('Attach to chat'));
  await waitFor(() => expect(onAttach).toHaveBeenCalledTimes(2));
  expect(onAttach.mock.calls[1]![0]).toEqual([expect.objectContaining({ id: 'knight-2' })]);
});

it('still removes a thumb after an asset without one joined the selection', slow, async () => {
  game.set('knight-1', { vote: 'want' });
  open(() => {});
  await press('Select Knight 1');
  fireEvent.click(bar('Thumbs up on the selection'));
  await press('Select Knight 2');
  fireEvent.click(bar('Apply to the selection'));
  await press('Send 1 review to the agent');
  await waitFor(() => expect(onRecord()).toEqual({}));
});

it('removes a note that waits for the chat without the thumb that the game has', slow, async () => {
  game.set('knight-1', { vote: 'want' });
  open(() => {});
  await review('Knight 1', undefined, 'Lead hero');
  await press('Edit ratings, 0 thumbs up, 0 thumbs down, 1 note');
  await press('Remove Knight 1');
  expect(await screen.findByRole('button', { name: 'Review Knight 1, thumbs up' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
});

const refusal = (code: string) =>
  Response.json({ ok: false, verdict: { allowed: false, reasons: [{ code, detail: '' }] } }, { status: 403 });

it('saves a thumbs-down without a note that the repository refuses, and says so', slow, async () => {
  onSave = async ({ note }) => (note ? refusal('pii') : undefined);
  open();
  await review('Knight 1', 'down', 'Looks like 12 Rainy Lane');
  expect(await screen.findByText('Saved without the note, which looks like personal details')).toBeVisible();
  expect(screen.getByRole('button', { name: /^Review Knight 1/ })).toHaveAccessibleName('Review Knight 1, thumbs down');
  await review('Knight 2', 'up');
  await waitFor(() => expect(onRecord()).toEqual({ 'knight-1': { vote: 'avoid' }, 'knight-2': { vote: 'want' } }));
});

it('keeps a thumbs-down and its note when another save was first', slow, async () => {
  onSave = async () => refusal('denylist');
  open();
  await review('Knight 1', 'down', 'Too dark');
  expect(await screen.findByText('Could not save reviews. Try again.')).toBeVisible();
  onSave = async () => undefined;
  await press('Send 1 review to the game');
  await waitFor(() => expect(onRecord()).toEqual({ 'knight-1': { vote: 'avoid', note: 'Too dark' } }));
});

const liked: Rating = { vote: 'want' };
it.each([
  ['a thumbs-up', {}, { 'knight-2': liked }],
  ['a removal', { 'knight-1': liked, 'knight-2': liked }, { 'knight-1': liked }],
])('saves %s when another asset in the selection has left the catalogue', slow, async (_, before, after) => {
  game = new Map(Object.entries(before));
  onSave = async ({ ids }) =>
    ids.includes('knight-1') ? Response.json({ error: 'unknown_asset' }, { status: 400 }) : undefined;
  open();
  await press('Select Knight 1');
  await press('Select Knight 2');
  fireEvent.click(bar('Thumbs up on the selection'));
  fireEvent.click(bar('Apply to the selection'));
  await waitFor(() => expect(onRecord()).toEqual(after));
});

it('lists a note only for as long as the game has it', slow, async () => {
  open();
  await review('Knight 1', 'down', 'Too dark');
  await press(/^Edit ratings/);
  const list = within(screen.getByRole('dialog', { name: 'Ratings' }));
  const note = list.getByRole('textbox', { name: 'Note on Knight 1' });
  expect(note).toHaveValue('Too dark');
  fireEvent.click(list.getByRole('button', { name: 'Thumbs up on Knight 1' }));
  await waitFor(() => expect(onRecord()).toEqual({ 'knight-1': { vote: 'want' } }));
  fireEvent.click(list.getByRole('button', { name: 'Thumbs down on Knight 1' }));
  await waitFor(() => expect(onRecord()).toEqual({ 'knight-1': { vote: 'avoid' } }));
  expect(note).toHaveValue('');
});

it('takes the thumb of a whole selection back, on the second tap that follows', slow, async () => {
  game.set('knight-1', { vote: 'want' }).set('knight-2', { vote: 'want' });
  open();
  await press('Select Knight 1');
  await press('Select Knight 2');
  const thumb = (way: 'up' | 'down') => selectionBar().getByRole('button', { name: `Thumbs ${way} on the selection` });
  const lit = () => (['up', 'down'] as const).filter((way) => thumb(way).getAttribute('aria-pressed') === 'true');
  const after = (way: 'up' | 'down') => (fireEvent.click(thumb(way)), lit());
  expect(lit()).toEqual(['up']);
  // A chosen thumb goes back to the one that the game has.
  expect([after('down'), after('down')]).toEqual([['down'], ['up']]);
  // That one goes off and on again with every tap.
  expect([after('up'), after('up'), after('up')]).toEqual([[], ['up'], []]);
  fireEvent.click(selectionBar().getByRole('button', { name: 'Apply to the selection' }));
  await waitFor(() => expect(onRecord()).toEqual({}));
});

it('holds no more removals for the chat than one request can take', () => {
  const { result } = renderHook(() =>
    useLocalReviews({ draftKey: 'chat', limit: 2, saved: () => ({ vote: 'want' }), hasGame: true }),
  );
  const takeBack = (...ids: string[]) =>
    act(() =>
      result.current.apply(
        ids.map((id) => ({ id, name: id })),
        null,
      ),
    );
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
  await act(() => result.current.send(async () => []));
  unmount();
  expect(Object.values(openHook().result.current.reviews)).toEqual([
    expect.objectContaining({ item: category, vote: 'avoid', pending: false }),
  ]);
});
