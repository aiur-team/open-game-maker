import { expect, it } from 'vitest';

import { controlPanel, editorCategoriesSchema } from '../src/index.js';

// #4461: a button has to open the panel where the setting is, and knows no game.
it('finds the first place of a setting, a chip before the gear', () => {
  const chip = { icon: 'swords-crossed', kind: 'controls' };
  const categories = editorCategoriesSchema.parse([
    {
      ...{
        id: 'board',
        label: 'Board',
        icon: 'swords-crossed',
        settings: { controls: ['board.tiles', 'board.speed', 'board.hints'] },
      },
      subcategories: [
        { ...chip, id: 'rules', label: 'Rules', controls: ['board.moves', 'board.speed'] },
        { ...chip, id: 'pace', label: 'Pace', controls: ['board.speed'] },
      ],
    },
    {
      ...{ id: 'score', label: 'Score', icon: 'swords-crossed' },
      subcategories: [{ ...chip, id: 'tiles', label: 'Tiles', controls: ['board.tiles'] }],
    },
  ]);
  /* The gear of an earlier category is behind a chip of a later one. */
  expect(controlPanel(categories, 'board.tiles')).toBe('score/tiles');
  expect(controlPanel(categories, 'board.speed')).toBe('board/rules');
  expect(controlPanel(categories, 'board.hints')).toBe('board');
  expect(controlPanel(categories, 'nothing')).toBeUndefined();
});
