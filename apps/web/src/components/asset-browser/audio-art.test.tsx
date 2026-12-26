import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { openStep, packAssets, press, stubCatalogue } from './new-game-browser.testing';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const art = (element: Element) =>
  [...element.querySelectorAll<HTMLElement>('.asset-browser-audio-art')].map((picture) =>
    picture.style.getPropertyValue('--asset-browser-art'),
  );

it('gives an album, its tracks and its row in the filter the same picture', { timeout: 30_000 }, async () => {
  stubCatalogue([...packAssets('Beats', 'music', 2), ...packAssets('Chip', 'music', 3)]);
  openStep('audio', 'music', 'chiptune');
  const album = await screen.findByRole('group', { name: 'Chip' }, { timeout: 5000 });
  const rail = within(screen.getByRole('complementary', { name: 'Sound filters' }));
  const row = rail.getByRole('checkbox', { name: 'Chip' }).closest('label')!;
  const pictures = [...art(album), ...art(row)];
  expect(pictures).toHaveLength(5);
  expect(new Set(pictures).size).toBe(1);
  expect(art(screen.getByRole('group', { name: 'Beats' }))[0]).not.toBe(pictures[0]);
});

it('keeps the picture of an album that is rated as one thing', { timeout: 30_000 }, async () => {
  stubCatalogue(packAssets('Beats', 'music', 501));
  openStep('audio', 'music', 'chiptune');
  await press('Select several');
  await press('Rate all of Beats');
  const review = within(screen.getByRole('dialog', { name: 'Beats' }));
  fireEvent.click(review.getByRole('button', { name: 'Thumbs up' }));
  fireEvent.click(review.getByRole('button', { name: 'Done' }));
  await press(/^Edit ratings/);
  const [album] = art(screen.getByRole('group', { name: 'Beats', hidden: true }));
  expect(art(screen.getByRole('dialog', { name: 'Ratings' }))).toEqual([album]);
});

it('shows a real cover wherever there is one', { timeout: 30_000 }, async () => {
  const cover = '/api/catalog/assets/chip/media/tile';
  stubCatalogue([...packAssets('Beats', 'music', 2), ...packAssets('Chip', 'music', 2, { thumb: cover })]);
  openStep('audio', 'music', 'chiptune');
  const album = await screen.findByRole('group', { name: 'Chip' }, { timeout: 5000 });
  expect(art(album)).toEqual([]);
  expect(album.querySelectorAll('img')).toHaveLength(3);
});
