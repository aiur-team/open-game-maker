import { expect, it } from 'vitest';

import { startingAssets } from './browser-categories';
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
