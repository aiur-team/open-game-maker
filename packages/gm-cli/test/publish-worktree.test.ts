import { expect, it } from 'vitest';

import { publishSparsePaths } from '../src/publish-worktree.js';

it('uses the instance game scope while retaining other games for the used-in scan', () => {
  expect(publishSparsePaths('games/blobs', 'blobs', '{"gameMaker":{"instance":true}}', ['blobs', 'other'])).toEqual([
    'games/blobs',
    'packages',
    'vendor',
    'scripts',
    'docs/blobs',
    'games/blobs/src',
    'games/blobs/.gm',
    'games/other/src',
    'games/other/.gm',
  ]);
  expect(publishSparsePaths('games/blobs', 'blobs', '{}', ['blobs'])).toBeNull();
  expect(
    publishSparsePaths('games/blobs', 'blobs', '{"gameMaker":{"instance":true}}', ['blobs', '../other']),
  ).toBeNull();
  expect(publishSparsePaths('games/blobs', 'blobs', '{', ['blobs'])).toBeNull();
});
