import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssetBrowser } from './AssetBrowser';
import { resetLocalReviewDrafts } from './local-reviews';
import { choices, openStep, packAssets, press, selectionBar, stubCatalogue } from './new-game-browser.testing';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
});

const slow = { timeout: 30_000 };
const selectAll = (title: string) =>
  screen.findByRole('checkbox', { name: `Select all of ${title}` }, { timeout: 5000 });
const selected = (count: number) => waitFor(() => expect(selectionBar().getByText(String(count))).toBeVisible());

it('selects a whole view, past the page on screen, and lets go of it without asking again', slow, async () => {
  const { pages } = stubCatalogue(packAssets('Knight', 'sprite', 60));
  openStep('visual', 'pixel', 'knights');
  fireEvent.click(await selectAll('Knights'));
  await selected(60);
  expect(Object.values(choices())).toEqual(Array(60).fill('want'));

  const whole = pages.filter(({ limit }) => limit === 500);
  expect(whole).toEqual([expect.objectContaining({ path: ['visual', 'pixel', 'knights'], use: 'in-game' })]);

  fireEvent.click(await selectAll('Knights'));
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull());
  expect(pages.filter(({ limit }) => limit === 500)).toHaveLength(1);
  expect(choices()).toEqual({});
});

it('selects one album whole, or every album through the category above them', slow, async () => {
  const { pages } = stubCatalogue([...packAssets('Beats', 'music', 2), ...packAssets('Chip', 'music', 60)]);
  openStep('audio', 'music', 'chiptune');
  fireEvent.click(await selectAll('Chip'));
  await selected(60);
  expect(pages).toContainEqual(expect.objectContaining({ packs: ['chip'], kinds: ['music', 'sfx'], limit: 500 }));
  expect(await selectAll('Chip')).toHaveAttribute('aria-checked', 'true');
  expect(await selectAll('Beats')).toHaveAttribute('aria-checked', 'false');
  expect(await selectAll('Chiptune')).toHaveAttribute('aria-checked', 'mixed');

  fireEvent.click(await selectAll('Chiptune'));
  await selected(62);
  for (const title of ['Chiptune', 'Chip', 'Beats'])
    expect(await selectAll(title)).toHaveAttribute('aria-checked', 'true');

  fireEvent.click(await selectAll('Beats'));
  await selected(60);
  expect(await selectAll('Chiptune')).toHaveAttribute('aria-checked', 'mixed');
});

it('gives a single open album one control, not two', slow, async () => {
  stubCatalogue(packAssets('Chip', 'music', 3));
  openStep('audio', 'music', 'chiptune', 'chip');
  await selectAll('Chip');
  expect(screen.getAllByRole('checkbox', { name: /^Select all of/ })).toHaveLength(1);
});

it('rates a category too big to select as one thing, and refuses a filtered list that big', slow, async () => {
  const { pages } = stubCatalogue([...packAssets('Knight', 'sprite', 501), ...packAssets('Mage', 'sprite', 1)]);
  openStep('visual', 'pixel', 'people');
  await press('Select all of People');
  await selected(502);
  expect(choices()).toEqual({ People: 'want' });
  await press('Add a note to the selection');
  const review = within(screen.getByRole('dialog', { name: '502 selected' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs down' }));
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(choices()).toEqual({ People: 'avoid' }));

  const rail = within(screen.getByRole('complementary', { name: 'Asset filters' }));
  fireEvent.click(rail.getByRole('checkbox', { name: 'Knight' }));
  fireEvent.click(await selectAll('People'));
  expect(await screen.findByText('Select up to 500 assets at a time')).toBeVisible();
  expect(pages.some(({ limit }) => limit === 500)).toBe(false);
  expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull();
});

it('rates an album too big to select as one thing', slow, async () => {
  stubCatalogue([...packAssets('Beats', 'music', 2), ...packAssets('Chip', 'music', 501)]);
  openStep('audio', 'music', 'chiptune');
  await press('Select several');
  await press('Rate all of Chip');
  const review = within(screen.getByRole('dialog', { name: 'Chip' }));
  expect(review.queryByRole('button', { name: 'Select all of Chip' })).toBeNull();
  fireEvent.click(review.getByRole('button', { name: 'Thumbs down' }));
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(choices()).toEqual({ Chip: 'avoid' }));
  expect(screen.getByTestId<HTMLDataElement>('choices').value).toContain('["audio","music","chiptune","chip"]');
  expect(screen.getByRole('button', { name: 'Rate all of Chip, thumbs down' })).toBeVisible();
  await press('Select several');
  fireEvent.click(await selectAll('Chip, thumbs down'));
  await selected(501);
  expect(await selectAll('Beats')).toBeVisible();
});

const openGame = async (path: readonly string[], packs?: readonly string[]) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AssetBrowser surface="allowlist" game={{ id: 'game', name: 'Sample' }} initialPath={path} initialPacks={packs} />
    </QueryClientProvider>,
  );
  await press('Select several');
};

it('stops at 500 assets when a game keeps the ratings, which has none for a whole category', slow, async () => {
  stubCatalogue([...packAssets('Knight', 'sprite', 501), ...packAssets('Mage', 'sprite', 1)]);
  await openGame(['visual', 'pixel', 'people'], ['knight']);
  fireEvent.click(await selectAll('People'));
  expect(await screen.findByText('Select up to 500 assets at a time')).toBeVisible();
});

/** Two albums that both start on the first page and both go on past it. */
const twoAlbums = (size = 60) => {
  const beats = packAssets('Beats', 'music', size);
  const chip = packAssets('Chip', 'music', size);
  return beats.flatMap((track, index) => [track, chip[index]!]);
};

it('adds a second album only when it still fits', slow, async () => {
  stubCatalogue(twoAlbums(260));
  await openGame(['audio', 'music', 'chiptune']);
  fireEvent.click(await selectAll('Beats'));
  await selected(260);
  fireEvent.click(await selectAll('Chip'));
  expect(await screen.findByText('Select up to 500 assets at a time')).toBeVisible();
  await selected(260);
  expect(await selectAll('Chip')).toHaveAttribute('aria-checked', 'false');
});

it('loads two albums side by side, whatever else is tapped meanwhile', slow, async () => {
  stubCatalogue(twoAlbums());
  openStep('audio', 'music', 'chiptune');
  const [beats, chip] = [await selectAll('Beats'), await selectAll('Chip')];
  fireEvent.click(beats);
  fireEvent.click(chip);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Chip 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Review Beats 2' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Beats 2' })).getByRole('button', { name: 'Done' }));
  await selected(120);
});

it('leaves out an asset that was unticked while its list was loading', slow, async () => {
  stubCatalogue(packAssets('Knight', 'sprite', 60));
  openStep('visual', 'pixel', 'knights');
  await press('Select Knight 1');
  fireEvent.click(await selectAll('Knights'));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Knight 1' }));
  await selected(59);
  expect(choices()['Knight 1']).toBeUndefined();
  expect(await selectAll('Knights')).toHaveAttribute('aria-checked', 'mixed');
});

it('leaves out an unticked asset from every list that was still loading', slow, async () => {
  stubCatalogue(twoAlbums());
  openStep('audio', 'music', 'chiptune');
  await press('Select Chip 1');
  const [album, everything] = [await selectAll('Chip'), await selectAll('Chiptune')];
  fireEvent.click(album);
  fireEvent.click(everything);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Chip 1' }));
  await selected(119);
  expect(choices()['Chip 1']).toBeUndefined();
});

it('leaves out an asset that was rated while its list was loading', slow, async () => {
  stubCatalogue(packAssets('Knight', 'sprite', 60));
  openStep('visual', 'pixel', 'knights');
  await press('Select Knight 1');
  fireEvent.click(await selectAll('Knights'));
  fireEvent.click(screen.getByRole('button', { name: 'Add a note to the selection' }));
  const review = within(screen.getByRole('dialog', { name: '1 selected' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs down' }));
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  // Still checked, the next thumb for the selection would replace this one.
  await selected(59);
  expect(choices()['Knight 1']).toBe('avoid');
});

it('takes only what a filter leaves in the list', slow, async () => {
  stubCatalogue([...packAssets('Knight', 'sprite', 60), ...packAssets('Mage', 'sprite', 5)]);
  openStep('visual', 'pixel', 'people');
  await selectAll('People');
  const rail = within(screen.getByRole('complementary', { name: 'Asset filters' }));
  fireEvent.click(rail.getByRole('checkbox', { name: 'Knight' }));
  await waitFor(() => expect(screen.getByText('60 assets')).toBeVisible());
  fireEvent.click(await selectAll('People'));
  await selected(60);
  expect(Object.keys(choices()).filter((name) => name.startsWith('Mage'))).toEqual([]);
});

it('lets go of an album from the same window that selected it', slow, async () => {
  stubCatalogue(twoAlbums());
  openStep('audio', 'music', 'chiptune');
  await press('Select several');
  await press('Rate all of Chip');
  const circle = () =>
    within(screen.getByRole('dialog', { name: 'Chip' })).getByRole('button', { name: 'Select all of Chip' });
  fireEvent.click(circle());
  await waitFor(() => expect(Object.keys(choices())).toHaveLength(60));
  await waitFor(() => expect(circle()).toBeEnabled());
  fireEvent.click(circle());
  await waitFor(() => expect(choices()).toEqual({}));
});

it.each([
  ['the catalogue changed since the list was opened', { generation: 'two' }, 'The catalogue changed. Try again.'],
  ['there is more than one selection can hold', { nextCursor: '500' }, 'Select up to 500 assets at a time'],
  ['the request fails', { status: 500 }, 'Could not select these assets. Try again.'],
])('selects nothing and says why when %s', slow, async (_, whole, notice) => {
  stubCatalogue(packAssets('Knight', 'sprite', 60), whole);
  openStep('visual', 'pixel', 'knights');
  fireEvent.click(await selectAll('Knights'));
  expect(await screen.findByText(notice)).toBeVisible();
  expect(choices()).toEqual({});
});
