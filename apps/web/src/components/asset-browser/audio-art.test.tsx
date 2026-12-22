import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { openStep, packAssets, stubCatalogue } from './new-game-browser.testing';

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

it('shows a real cover wherever there is one', { timeout: 30_000 }, async () => {
  const cover = '/api/catalog/assets/chip/media/tile';
  stubCatalogue([...packAssets('Beats', 'music', 2), ...packAssets('Chip', 'music', 2, cover)]);
  openStep('audio', 'music', 'chiptune');
  const album = await screen.findByRole('group', { name: 'Chip' }, { timeout: 5000 });
  expect(art(album)).toEqual([]);
  expect(album.querySelectorAll('img')).toHaveLength(3);
});
