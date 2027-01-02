import { expect, it } from 'vitest';

import { importRepositoryName } from '../src/game-import.js';

it.each([
  ['Someone/My.Game', 'someone/my.game'],
  [' someone/game/ ', 'someone/game'],
  ['https://github.com/Someone/Game.git', 'someone/game'],
  ['github.com/someone/game/issues/4?q=x#top', 'someone/game'],
  ['http://www.github.com/someone/game', 'someone/game'],
  ['git@github.com:someone/game.git', 'someone/game'],
])('reads %s as a repository', (typed, name) => {
  expect(importRepositoryName(typed)).toBe(name);
});

it.each(['game', 'someone/', '/game', 'a/b/c', 'my game/two', 'github.com/someone', 'https://example.com/a/b', 'a/..'])(
  'does not read %s as a repository',
  (typed) => {
    expect(importRepositoryName(typed)).toBeUndefined();
  },
);
