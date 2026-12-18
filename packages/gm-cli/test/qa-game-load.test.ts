import { afterEach, expect, it, vi } from 'vitest';

import { findGame } from '../src/qa-game-load.js';

afterEach(() => vi.unstubAllGlobals());

// #3356: `--game goblin-cellar` timed out because the tile is labelled "Goblin Cellar", not by its slug.
it('finds a game by id, slug or title and returns the title its tile is labelled with', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        games: [
          { id: 'g_1', slug: 'blobs', title: 'Blobs VS Blocks' },
          { id: 'g_2', slug: 'goblin-cellar', title: 'Goblin Cellar' },
        ],
      }),
    ),
  );
  const page = { evaluate: (run: (name: string) => unknown, name: string) => run(name) };
  const find = (name: string) => findGame(page as unknown as Parameters<typeof findGame>[0], name);
  for (const name of ['goblin-cellar', 'Goblin Cellar', 'goblin cellar', 'g_2'])
    expect(await find(name)).toMatchObject({ id: 'g_2', title: 'Goblin Cellar' });
  // The tile label pattern matches this game's tile only, not a longer title that starts the same way.
  const label = new RegExp((await find('blobs')).label, 'iu');
  expect(
    ['Blobs VS Blocks: Pop them all', 'Blobs VS Blocks, Demo', 'Blobs VS Blocks'].every((name) => label.test(name)),
  ).toBe(true);
  expect(label.test('Blobs VS Blocks 2: More')).toBe(false);
  await expect(find('restore')).rejects.toThrow('game "restore" was not found in the games list');
});
