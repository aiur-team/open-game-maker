import { z } from 'zod';

/** What a game's makers save in its editor beside the design, named from the folder that holds `gm.manifest.json`. */
export const EditorSavePath = z
  .string()
  .regex(
    /^(?:scenes\/[a-z0-9][a-z0-9_-]{0,63}\.(?:scene\.json|revs\.jsonl|settings\.json)|editor\/(?:presets|fights)\/[a-z0-9][a-z0-9_-]{0,63}\.json)$/u,
  );

export const sceneSavePaths = (scene: string) => ({
  head: `scenes/${scene}.scene.json`,
  log: `scenes/${scene}.revs.jsonl`,
  settings: `scenes/${scene}.settings.json`,
});
export const namedSavePath = (kind: 'preset' | 'fight', id: string): string => `editor/${kind}s/${id}.json`;

/** Whether a file of a game, named from its folder, is one of these. */
export const isEditorSave = (path: string): boolean =>
  EditorSavePath.safeParse(path.startsWith('ogm/') ? path.slice('ogm/'.length) : path).success;
