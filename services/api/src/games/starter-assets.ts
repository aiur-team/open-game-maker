import { readFile } from 'node:fs/promises';

import { AssetsLockSchema } from '@ogm/contracts/assets';

export async function assertStarterAssetsAreEmpty(paths: string[]): Promise<void> {
  for (const path of paths) {
    const lock = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (lock !== null && AssetsLockSchema.parse(JSON.parse(lock)).assets.length > 0)
      throw new Error('starter_assets_require_build');
  }
}
