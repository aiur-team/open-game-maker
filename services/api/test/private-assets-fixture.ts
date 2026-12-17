import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { asUser, type makeApp } from './helpers.js';
import { ids, type setup } from './release-fixtures.js';

export const SNIVEL = 't1:pixel-frog-enemy-pack/snivel@1.0';

export function writeLock(
  dir: string,
  {
    redistribution = 'none',
    lock = 'public',
    entry = 'private',
  }: Partial<{
    redistribution: 'free' | 'none';
    lock: 'public' | 'private';
    entry: 'public' | 'private';
  }> = {},
): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'side',
      audience: lock,
      assets: [{ id: SNIVEL, rights: { uses: ['in-game'], audience: entry, redistribution, attribution: null } }],
    }),
  );
}

export const artifact = (deps: ReturnType<typeof setup>['deps']) => join(deps.config.gamesRoot, ids.game, ids.build);
export async function list(app: Awaited<ReturnType<typeof makeApp>>['app']) {
  return app.request(`/api/v1/games/${ids.game}`, {
    method: 'PATCH',
    headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    body: JSON.stringify({ visibility: 'listed' }),
  });
}
