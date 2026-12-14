import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { creditsFromLock, type AssetsLock } from '@ogm/contracts/browser';

import { CreditsList } from './CreditsList';

afterEach(cleanup);

type Entry = AssetsLock['assets'][number];

function entry(id: string, path: string, license: string, credit: NonNullable<Entry['credit']>): Entry {
  return {
    id,
    sha256: 'a'.repeat(64),
    path,
    license,
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    credit,
    added: '2026-12-08',
  };
}

const dungeon = {
  pack: 'dungeon-kit',
  title: 'Dungeon Kit',
  licenseSource: 'License.txt',
  attribution: 'Tile Maker',
  source: { label: 'Tile Maker', url: 'https://example.test/dungeon' },
};
const lock = {
  assets: [
    entry('t1:dungeon-kit/wall@1', 'wall.glb', 'CC0-1.0', dungeon),
    entry('t1:dungeon-kit/floor@1', 'floor.glb', 'CC0-1.0', dungeon),
    entry('t3:cellar/music/theme', 'music/theme.mp3', 'LicenseRef-royalty-free', {
      pack: 'cellar:derived:tune-co-ambient',
      title: 'Derived for this game',
      licenseSource: 'LICENSE',
      attribution: 'none required',
      source: { label: 'derived from tune-co-ambient' },
    }),
  ],
};

// The roll is the game's lock, not a hand-written list: every pack in the lock gets one entry with the lock's link,
// licence and what it gave the game, so the credits cannot drift from what the game ships.
it('rolls one credit per pack in the lock with its contribution, link and licence', () => {
  render(<CreditsList packs={creditsFromLock(lock).packs} />);

  const items = screen.getAllByRole('listitem');
  expect(items).toHaveLength(new Set(lock.assets.map((item) => item.credit!.pack)).size);

  const kit = items.find((item) => within(item).queryByRole('link', { name: 'Dungeon Kit' }))!;
  expect(within(kit).getByRole('link', { name: 'Dungeon Kit' })).toHaveAttribute('href', dungeon.source.url);
  expect(kit).toHaveTextContent('3D models');
  expect(kit).toHaveTextContent('Tile Maker');
  expect(kit).toHaveTextContent('CC0-1.0');

  const music = items.find((item) => item.textContent?.includes('music'))!;
  expect(within(music).getByRole('heading')).toHaveTextContent('Tune Co Ambient');
  expect(music).toHaveTextContent('LicenseRef-royalty-free');
  expect(music).not.toHaveTextContent('none required');
});

// Film credits name a role once over everyone in it, rather than repeating it on every line.
it('names each role once above the packs that share it', () => {
  const tunes = (pack: string) => ({ ...dungeon, pack, title: pack, source: { label: pack } });
  render(
    <CreditsList
      packs={
        creditsFromLock({
          assets: [
            ...lock.assets,
            entry('t1:tunes-a/music/a@1', 'a.ogg', 'CC0-1.0', tunes('tunes-a')),
            entry('t1:tunes-b/music/b@1', 'b.ogg', 'CC0-1.0', tunes('tunes-b')),
          ],
        }).packs
      }
    />,
  );
  expect(screen.getAllByText('music')).toHaveLength(1);
  expect(screen.getAllByText('3D models')).toHaveLength(1);
});
