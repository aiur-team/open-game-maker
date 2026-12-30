import { mkdir, statfs } from 'node:fs/promises';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';

export const UPLOAD_MIN_FREE_GB = 50;

/** Refuses an upload before its first byte while the disk of the build store has less room than our own work needs. */
export async function requireUploadSpace({ config }: Pick<AppDeps, 'config'>): Promise<void> {
  await mkdir(config.gamesRoot, { recursive: true });
  const { bavail, bsize } = await statfs(config.gamesRoot);
  if (bavail * bsize < (config.uploadMinFreeGb ?? UPLOAD_MIN_FREE_GB) * 1e9)
    throw new HttpError(507, 'no_space_for_uploads', 'the app has too little free disk space; tell whoever runs it');
}
