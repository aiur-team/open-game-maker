import { describe, expect, it } from 'vitest';
import type { AssetsLock } from '@ogm/contracts';

import { lockSlotAssets } from '../src/ops/lock-slot-assets.js';
import { entry, HERO, lock, setup } from './lock-slot-fixtures.js';

const album = Array.from({ length: 40 }, (_, index) => `t1:kenney-music-loops/loops/track-${index}@1.1`);

function lockAlbum(allowed: readonly string[]) {
  const game = setup({
    'games/sample/assets.allow.json': { version: 1, assets: allowed.map((id) => ({ id, addedBy: 'creator' })) },
    'games/sample/assets.lock.json': lock,
  });
  const commits = () => game.request.mock.calls.filter(([route]) => route.endsWith('/git/commits'));
  const entries = album.map((id) => entry(id));
  return {
    ...game,
    commits,
    result: lockSlotAssets({ kind: 'lock_slot_assets', gameId: 'game', entries }, game.context),
  };
}

describe('lock_slot_assets with a whole album', () => {
  it('locks every track in one commit that lists them', async () => {
    const { result, tree, commits } = lockAlbum(album);
    expect(await result).toEqual({ ok: true, sha: 'commit' });
    const locked = (JSON.parse(tree()![0]!.content) as AssetsLock).assets.map(({ id }) => id);
    expect(new Set(locked)).toEqual(new Set([HERO, ...album]));
    expect(commits().map(([, args]) => args?.message)).toEqual([
      `assets: lock 40 assets for sample\n\n${album.join('\n')}`,
    ]);
  });

  it('locks none of them when the game does not allow one', async () => {
    const { result, tree, commits } = lockAlbum(album.slice(1));
    expect(await result).toEqual({
      ok: false,
      verdict: {
        allowed: false,
        reasons: [
          {
            code: 'rights',
            path: 'games/sample/assets.allow.json',
            detail: `${album[0]}: not on the game's asset allowlist`,
          },
        ],
      },
    });
    expect(tree()).toBeUndefined();
    expect(commits()).toEqual([]);
  });
});
