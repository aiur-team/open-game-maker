import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DetailTagIcon } from './DetailIcons';
import { detailOf } from './GameDetail';

afterEach(cleanup);

// Kevin 12-17: the opened card's Puzzle / Versus / Online pills must match GamesOpen.dc.html:152 exactly.
it('colours the board tags with their own tokens', () => {
  const game = {
    id: 'g',
    title: 'Blobs',
    ownerId: 'u',
    repo: null,
    createdAt: '',
    tags: ['Puzzle', 'Versus', 'Online'],
  };
  expect(detailOf(game).tags.map(({ color }) => color)).toEqual([
    'var(--option-puzzle)',
    'var(--ogm-game-tag-versus)',
    'var(--ogm-game-tag-online)',
  ]);
});

it("draws the board's line icons for its tags and the shared artwork for the rest", () => {
  const { container } = render(
    <>
      <DetailTagIcon tag="versus" />
      <DetailTagIcon tag="dungeon" />
    </>,
  );
  const [versus, dungeon] = container.querySelectorAll('svg');
  expect(versus).toHaveAttribute('viewBox', '0 0 24 24');
  expect(versus!.querySelector('path')).toHaveAttribute('d', 'M5 19 19 5M5 5l14 14');
  // GamesLandscape.dc.html draws it unshifted on its own grid; the icon set moves it for circle buttons.
  expect(dungeon).toHaveAttribute('viewBox', '0 0 256 256');
});

it('treats a creator tag named like an object property as an ordinary tag', () => {
  const { container } = render(<DetailTagIcon tag="constructor" />);
  expect(container.querySelector('svg')?.getAttribute('viewBox')).not.toBe('0 0 24 24');
});

// GamesLandscape.dc.html draws Goblin Cellar's "Toy 3D" tag with the toy3d cube and colour, not the generic sparkle.
it('reads a published "Toy 3D" tag as the toy3d tag', () => {
  const game = { id: 'g', title: 'Goblin', ownerId: 'u', repo: null, createdAt: '', tags: ['Toy 3D'] };
  expect(detailOf(game).tags[0]).toMatchObject({ key: 'toy3d', color: 'var(--ogm-game-tag-toy3d)' });
});
