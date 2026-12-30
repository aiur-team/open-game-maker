import { namedSavePath, sceneSavePaths, type SceneSettingsFile } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { isAgent, sceneAt } from '@ogm/design-log';
import { and, eq } from 'drizzle-orm';

import { savedSceneSettings, type SceneSettings } from '../scenes/settings.js';
import { nameless, readScene, type SceneStore } from '../scenes/store.js';
import type { WaitingSave } from './waiting.js';

export type EditorFiles = { files: { path: string; content: string }[]; removed: string[] };

const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const settingsFile = ({ name, fields, inPool }: SceneSettings): SceneSettingsFile => ({ name, fields, inPool });

/** The scene as a creator last saved it: what an agent did since comes with its pull request. */
function creatorsScene(store: SceneStore | undefined): SceneStore | undefined {
  const last = store?.log.filter(({ author }) => !isAgent(author)).at(-1);
  if (!store || !last) return undefined;
  const { rev } = last;
  if (rev === store.head.rev) return store;
  return { head: { rev, doc: sceneAt(store.head, store.log, rev) }, log: store.log.slice(0, rev) };
}

function sceneFiles(db: Db, gameId: string, scene: string): EditorFiles {
  const paths = sceneSavePaths(scene);
  const settings = savedSceneSettings(db, gameId, scene);
  if (settings?.deleted) return { files: [], removed: Object.values(paths) };
  const store = creatorsScene(readScene(db, gameId, scene));
  return {
    files: [
      /* As `gm scene` writes them, so an agent's branch and main hold the same bytes. */
      ...(store
        ? [
            { path: paths.head, content: pretty(store.head) },
            {
              path: paths.log,
              content: nameless(store)
                .log.map((revision) => `${JSON.stringify(revision)}\n`)
                .join(''),
            },
          ]
        : []),
      ...(settings ? [{ path: paths.settings, content: pretty(settingsFile(settings)) }] : []),
    ],
    removed: [],
  };
}

/** The files of the game's repository that hold what was saved, without the names of the people who saved it. */
export function filesOf(db: Db, { gameId, kind, id }: Pick<WaitingSave, 'gameId' | 'kind' | 'id'>): EditorFiles {
  if (kind === 'scene') return sceneFiles(db, gameId, id);
  const path = namedSavePath(kind, id);
  const { editorSaved } = schema;
  const key = and(eq(editorSaved.gameId, gameId), eq(editorSaved.kind, kind), eq(editorSaved.id, id));
  const row = db.select().from(editorSaved).where(key).get();
  if (!row || row.deletedAt !== null) return { files: [], removed: [path] };
  const { list, label, body } = row;
  const content = pretty({ ...(list === null ? {} : { list }), label, body: JSON.parse(body) as unknown });
  return { files: [{ path, content }], removed: [] };
}
