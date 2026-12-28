import { expect, it } from 'vitest';

import { editorCategoriesSchema } from '../src/editor-categories.js';

const categories = (drop: string) => [
  {
    ...{ id: 'arena', label: 'Arena', icon: 'swords-crossed', canvas: 'arena' },
    subcategories: [
      { id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets', items: [{ id: 'a', label: 'A' }], drop },
    ],
  },
];

it('keeps what a game declares a drop to mean, and refuses another word', () => {
  const [arena] = editorCategoriesSchema.parse(categories('room'));
  expect(arena!.subcategories[0]).toMatchObject({ drop: 'room' });
  expect(editorCategoriesSchema.safeParse(categories('forever')).success).toBe(false);
});
