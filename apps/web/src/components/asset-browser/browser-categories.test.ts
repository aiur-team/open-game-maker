import { expect, it } from 'vitest';

import { artistName, browserCategory, startingAssets } from './browser-categories';
import type { BrowserCategory } from './data';

const category = (id: string, samples: number): BrowserCategory => ({
  id,
  label: id,
  count: samples,
  packs: 1,
  samples: Array.from({ length: samples }, (_, index) => ({
    id: `${id}-${index + 1}`,
    title: id,
    kind: 'sprite',
    pack: { id: 'pack', title: 'Pack' },
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], attribution: null },
    aiGenerated: false,
    previews: {},
    usedIn: [],
  })),
});
const ids = (...categories: BrowserCategory[]) => startingAssets(categories).map(({ id }) => id);

it('gives an audio category its first sound, so the tile can load the wave', () => {
  const jazz = category('jazz', 1);
  jazz.samples = [{ ...jazz.samples[0]!, kind: 'music', waveform: { url: '/api/catalog/assets/jazz-1/waveform' } }];
  const tile = browserCategory(jazz, {
    path: ['audio', 'music'],
    taxonomy: undefined,
    revision: '1',
    browseThumbnails: false,
    thumbnailPending: false,
    scope: 'all',
    open: () => {},
  });
  expect(tile.audio?.waveformUrl).toBe('/api/catalog/assets/jazz-1/waveform');
});

it('counts our own assets beside the packs, as the New Game board does', () => {
  const subtitle = (packs: number, ours?: true) =>
    browserCategory(
      { ...category('ssi', 0), packs, ours },
      {
        path: ['visual', 'pixel'],
        taxonomy: undefined,
        revision: '1',
        browseThumbnails: false,
        thumbnailPending: false,
        scope: 'all',
        open: () => {},
      },
    ).subtitle;
  expect(subtitle(6, true)).toBe('6 packs + ours');
  expect(subtitle(1, true)).toBe('1 pack + ours');
  expect(subtitle(0, true)).toBe('Ours');
  expect(subtitle(6)).toBe('6 packs');
});

it('shows a pack’s vendor as a name', () => {
  expect(artistName('humble-audio')).toBe('Humble Audio');
  expect(artistName(undefined)).toBe('');
});

it('takes one starting pick from each category in turn, so a short row still shows all of them', () => {
  expect(ids(category('heroes', 3), category('trees', 1), category('doors', 2))).toEqual([
    'heroes-1',
    'trees-1',
    'doors-1',
    'heroes-2',
    'doors-2',
    'heroes-3',
  ]);
});

it('offers no more than a wide row can hold, and nothing twice', () => {
  const many = Array.from({ length: 6 }, (_, index) => category(`set-${index}`, 4));
  expect(ids(...many)).toHaveLength(16);
  expect(ids(category('heroes', 2), category('heroes', 2))).toEqual(['heroes-1', 'heroes-2']);
});
