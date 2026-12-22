import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssetBrowser } from './AssetBrowser';
import { choices, openStep, packAssets, press, selectionBar, stubCatalogue } from './new-game-browser.testing';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const slow = { timeout: 30_000 };
const selectAll = (title: string) => screen.findByRole('button', { name: `Select all of ${title}` }, { timeout: 5000 });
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
  expect(await selectAll('Chip')).toHaveAttribute('aria-pressed', 'true');
  expect(await selectAll('Beats')).toHaveAttribute('aria-pressed', 'false');
  expect(await selectAll('Chiptune')).toHaveAttribute('aria-pressed', 'mixed');

  fireEvent.click(await selectAll('Chiptune'));
  await selected(62);
  for (const title of ['Chiptune', 'Chip', 'Beats'])
    expect(await selectAll(title)).toHaveAttribute('aria-pressed', 'true');

  fireEvent.click(await selectAll('Beats'));
  await selected(60);
  expect(await selectAll('Chiptune')).toHaveAttribute('aria-pressed', 'mixed');
});

it('gives a single open album one control, not two', slow, async () => {
  stubCatalogue(packAssets('Chip', 'music', 3));
  openStep('audio', 'music', 'chiptune', 'chip');
  await selectAll('Chip');
  expect(screen.getAllByRole('button', { name: /^Select all of/ })).toHaveLength(1);
});

it('rates a category too big to select as one thing, and refuses a filtered list that big', slow, async () => {
  const { pages } = stubCatalogue([...packAssets('Knight', 'sprite', 501), ...packAssets('Mage', 'sprite', 1)]);
  openStep('visual', 'pixel', 'people');
  await press('Rate all of People');
  const review = within(screen.getByRole('dialog', { name: 'People' }));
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

it('stops at the 100 assets the server saves at once when a game keeps the ratings', slow, async () => {
  stubCatalogue([...packAssets('Knight', 'sprite', 101), ...packAssets('Mage', 'sprite', 1)]);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AssetBrowser
        surface="allowlist"
        game={{ id: 'game', name: 'Sample' }}
        initialPath={['visual', 'pixel', 'people']}
        initialPacks={['knight']}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(await selectAll('People'));
  expect(await screen.findByText('Select up to 100 assets at a time')).toBeVisible();
});
