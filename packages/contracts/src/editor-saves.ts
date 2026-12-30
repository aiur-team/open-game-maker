import { z } from 'zod';

import { SceneFieldsSchema } from './scene.js';

/** What a game's makers save in its editor beside the design, named from the folder that holds `gm.manifest.json`. */
export const EditorSavePath = z
  .string()
  .regex(
    /^(?:scenes\/[a-z0-9][a-z0-9_-]{0,63}\.(?:scene\.json|revs\.jsonl|settings\.json)|editor\/(?:presets|fights)\/[a-z0-9][a-z0-9_-]{0,63}\.json)$/u,
  );

export const EditorSaveFile = z.strictObject({ path: EditorSavePath, content: z.string() });
export type EditorSaveFile = z.infer<typeof EditorSaveFile>;

/** What a creator decided about a scene, as its settings file holds it. */
export const SceneSettingsFile = z.object({
  /** Empty until the creator names a new scene; absent for one that goes by its id. */
  name: z.string().optional(),
  fields: SceneFieldsSchema,
  inPool: z.boolean(),
});
export type SceneSettingsFile = z.infer<typeof SceneSettingsFile>;

export const sceneSavePaths = (scene: string) => ({
  head: `scenes/${scene}.scene.json`,
  log: `scenes/${scene}.revs.jsonl`,
  settings: `scenes/${scene}.settings.json`,
});
export const namedSavePath = (kind: 'preset' | 'fight', id: string): string => `editor/${kind}s/${id}.json`;

/** Whether a file of a game, named from its folder, is one of these. */
export const isEditorSave = (path: string): boolean =>
  EditorSavePath.safeParse(path.startsWith('ogm/') ? path.slice('ogm/'.length) : path).success;
