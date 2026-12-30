import { basename } from 'node:path/posix';

import { sceneSavePaths, type EditorSaveFile } from '@ogm/contracts';
import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';
import { KINDS } from '../editor-saved/routes.js';
import type { GameRow } from '../games/games.js';
import { sceneGameSlugs } from '../scenes/identity.js';
import { seedScene } from '../scenes/store.js';
import { parseSceneFiles, type SceneFiles } from '../scenery/source.js';

/** Who made a preset or fight that came with the copy. The repository never names people. */
export const FROM_ORIGINAL = 'original';

type Saved = typeof schema.editorSaved.$inferInsert;
export type InheritedSaves = { scenes: SceneFiles[]; saved: Saved[] };

/** Reads what the original's makers saved. A file that can't be read stays in the copy's repository, and is logged. */
export async function readInheritedSaves(
  deps: AppDeps,
  copy: GameRow,
  files: readonly EditorSaveFile[],
): Promise<InheritedSaves> {
  const contents = new Map(files.map(({ path, content }) => [path, content]));
  const text = async (path: string) => {
    const content = contents.get(path);
    if (content === undefined) throw new Error(`no ${path}`);
    return content;
  };
  const slugs = sceneGameSlugs(deps.db, copy);
  const found: InheritedSaves = { scenes: [], saved: [] };
  for (const { path, content } of files) {
    try {
      if (path.endsWith('.scene.json')) {
        const id = basename(path, '.scene.json');
        const paths = sceneSavePaths(id);
        const scene = await parseSceneFiles(
          id,
          {
            head: () => text(paths.head),
            log: () => text(paths.log),
            settings: async () => contents.get(paths.settings),
          },
          slugs,
        );
        if (scene) found.scenes.push(scene);
      } else if (path.startsWith('editor/')) {
        const kind = path.startsWith('editor/presets/') ? 'preset' : 'fight';
        const { label, body, ...more } = KINDS[kind].added.parse(JSON.parse(content));
        found.saved.push({
          ...{ gameId: copy.id, kind, id: basename(path, '.json'), label, body: JSON.stringify(body) },
          list: 'list' in more ? more.list : null,
          createdBy: FROM_ORIGINAL,
          /* As long as it is as old as the copy, nobody has changed it there. */
          updatedAt: copy.createdAt,
        });
      }
    } catch (error) {
      deps.log({ event: 'copy-save-unreadable', gameId: copy.id, path, message: (error as Error).message });
    }
  }
  return found;
}

/** Starts the copy's editor with them. Its repository has them already, so none waits for a commit. */
export function storeInheritedSaves(deps: AppDeps, copy: GameRow, { scenes, saved }: InheritedSaves): void {
  for (const scene of scenes) seedScene(deps.db, copy.id, scene, new Date(copy.createdAt), { replaceUnsaved: true });
  if (saved.length) deps.db.insert(schema.editorSaved).values(saved).run();
}
