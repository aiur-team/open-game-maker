import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AssetBrowser } from './AssetBrowser';
import { resetLocalReviewDrafts } from './local-reviews';
import { choices, openStep, packAssets, press, selectionBar, stubCatalogue } from './new-game-browser.testing';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
let catalogue: ReturnType<typeof stubCatalogue>;
beforeEach(() => {
  catalogue = stubCatalogue(packAssets('Knight', 'sprite', 3));
});
afterEach(() => {
  cleanup();
  resetLocalReviewDrafts();
  vi.unstubAllGlobals();
});

const slow = { timeout: 30_000 };
const people = ['visual', 'pixel', 'people'];
const up = () => selectionBar().getByRole('button', { name: 'Thumbs up on the selection' });
const down = () => selectionBar().getByRole('button', { name: 'Thumbs down on the selection' });
const apply = () => selectionBar().getByRole('button', { name: 'Apply to the selection' });

it('colours only the chosen thumb, and rates the selection only when it is checked off', slow, async () => {
  openStep(...people);
  await press('Select Knight 1');
  await press('Select Knight 2');
  expect(up().className).toBe(down().className);
  expect(apply()).toBeDisabled();

  const plain = up().className;
  fireEvent.click(down());
  expect(down()).toHaveAttribute('aria-pressed', 'true');
  expect(down().className).not.toBe(plain);
  expect(up().className).toBe(plain);
  expect(choices()).toEqual({ 'Knight 1': 'want', 'Knight 2': 'want' });

  fireEvent.click(apply());
  expect(choices()).toEqual({ 'Knight 1': 'avoid', 'Knight 2': 'avoid' });
  expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull();
});

it('takes a chosen thumb back on a second tap, or with the whole selection', slow, async () => {
  openStep(...people);
  await press('Select Knight 1');
  fireEvent.click(down());
  fireEvent.click(down());
  expect(down()).toHaveAttribute('aria-pressed', 'false');
  expect(apply()).toBeDisabled();

  fireEvent.click(down());
  await press('Clear the selection');
  await press('Select Knight 1');
  expect(down()).toHaveAttribute('aria-pressed', 'false');
  expect(choices()).toEqual({ 'Knight 1': 'want' });
});

it('shows the rating a selection already has, which a second tap removes', slow, async () => {
  openStep(...people);
  await press('Select Knight 1');
  fireEvent.click(down());
  fireEvent.click(apply());
  await press('Select Knight 1, thumbs down');
  expect(down()).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(down());
  expect(apply()).toBeEnabled();
  fireEvent.click(apply());
  expect(choices()).toEqual({});
});

it('keeps a thumbs-down that was chosen but not checked off when the step closes', slow, async () => {
  openStep(...people);
  await press('Select Knight 1');
  fireEvent.click(down());
  await press('Leave the step');
  expect(choices()).toEqual({ 'Knight 1': 'avoid' });
});

it('keeps assets checked when a note is all they get, because a new game wants what is checked', slow, async () => {
  openStep(...people);
  await press('Select Knight 1');
  await press('Select Knight 2');
  await press('Add a note to the selection');
  const review = within(screen.getByRole('dialog', { name: '2 selected' }));
  fireEvent.change(review.getByRole('textbox', { name: 'Note' }), { target: { value: 'Lead heroes' } });
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(choices()).toEqual({ 'Knight 1': ['want', 'Lead heroes'], 'Knight 2': ['want', 'Lead heroes'] });
  expect(selectionBar().getByText('2')).toBeVisible();
});

const openGame = async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AssetBrowser surface="allowlist" game={{ id: 'game', name: 'Sample' }} initialPath={people} />
    </QueryClientProvider>,
  );
  await press('Select several');
};

it('never allows a reference-only asset through a bulk thumbs-up, and still takes a thumbs-down', slow, async () => {
  const [knight, reference] = packAssets('Knight', 'sprite', 2);
  reference!.rights.uses = ['style-reference'];
  stubCatalogue([knight!, reference!]);
  await openGame();
  await press('Select Knight 1');
  fireEvent.click(up());
  expect(apply()).toBeEnabled();
  await press('Select Knight 2');
  expect(up()).toBeDisabled();
  expect(apply()).toBeDisabled();
  fireEvent.click(down());
  expect(apply()).toBeEnabled();
});

it('saves a game’s bulk rating to the game, once it is checked off', slow, async () => {
  await openGame();
  await press('Select Knight 1');
  await press('Select Knight 3');
  expect(up().className).toBe(down().className);
  fireEvent.click(down());
  expect(catalogue.saved).toEqual([]);
  fireEvent.click(apply());
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Asset selection' })).toBeNull());
  expect(catalogue.saved).toEqual([
    {
      path: expect.stringContaining('/games/game/assets/allowlist/dislikes'),
      body: { ids: ['knight-1', 'knight-3'], source: 'Game assets' },
    },
  ]);
});
