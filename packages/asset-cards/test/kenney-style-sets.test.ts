import { expect, it } from 'vitest';

import { loadFamilies, packsOfFamily, setFor } from '../src/families.js';

it('keeps measured Kenney lines separate and their representative packs first', () => {
  const flat = loadFamilies().find((entry) => entry.id === 'flat-cartoon')!;
  expect(packsOfFamily(flat)[0]).toBe('kenney-platformer-pack-remastered');
  expect(packsOfFamily(flat)).toContain('kenney-miniguides');
  expect(setFor('kenney-platformer-pack-remastered')).toMatchObject({
    creation_choice: false,
    traits: { tile_grid: '128x128 px' },
  });
  expect(setFor('kenney-platformer-assets-candy')).toMatchObject({
    id: setFor('kenney-platformer-assets-base')?.id,
    traits: { tile_grid: '70x70 px' },
  });
  expect(setFor('kenney-sketch-town-expansion')).toMatchObject({
    id: setFor('kenney-sketch-town')?.id,
    creation_choice: false,
  });
  expect(setFor('kenney-isometric-miniature-dungeon')).toMatchObject({ id: 'kenney-isometric-miniature' });
});
