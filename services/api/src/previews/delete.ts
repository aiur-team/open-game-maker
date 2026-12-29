import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { AppDeps } from '../app/types.js';
import { withArtifactMutation } from '../builds/artifact-lock.js';
import { previewDirectory, readPreview, root, type Preview } from './store.js';

/** Deletes the previews of a game that `drop` names, from the current ones and the history. */
export async function deletePreviews(deps: AppDeps, gameId: string, drop: (preview: Preview) => boolean) {
  await withArtifactMutation(async () => {
    for (const folder of [root(deps, gameId), join(root(deps, gameId), '.history')]) {
      const names = await readdir(folder).catch(() => []);
      for (const name of names.filter((entry) => /^(?:preview-[0-9a-f-]{36}|[1-9]\d{0,15})\.json$/u.test(entry))) {
        const preview = await readPreview(join(folder, name));
        if (!preview || !drop(preview)) continue;
        await rm(previewDirectory(deps, gameId, preview.buildId), { recursive: true, force: true });
        await rm(join(folder, name), { force: true });
      }
    }
  });
}
