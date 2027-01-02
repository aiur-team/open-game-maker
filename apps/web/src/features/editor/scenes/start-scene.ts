import { editorItems, sceneItemAsset, type EditorCategory, type EditorStarts } from '@ogm/contracts/browser';

import { pushToast } from '../../../lib/notify/slice';
import { record } from '../map/edit';
import { packFor } from '../map/pack';
import { newEditorScene } from './scene-api';
import { readScene, sceneWork, setSceneDrawing, setSceneSettings } from './scene-work';
import { withShape, type StartTiles } from './start-shape';

/** A new scene with its name, the drawing it starts from, and the values the game gives every new scene. */
export type Start = {
  name: string;
  shape?: { rows: readonly string[]; tiles: StartTiles };
  fields?: EditorStarts['fields'];
};

/** The items a game's starts are made of, by their characters. */
export function startTiles(category: EditorCategory, { tiles }: EditorStarts): StartTiles {
  const items = new Map(editorItems(category).map(({ id, asset }) => [id, asset ?? sceneItemAsset(id)]));
  return Object.fromEntries(
    Object.entries(tiles).flatMap(([mark, item]) => {
      const asset = items.get(item);
      return asset === undefined ? [] : [[mark, { item, asset }]];
    }),
  );
}

/** Makes the scene. The drawing is its first step, which Undo takes back, and its values wait for a save with it. */
export async function startScene(gameId: string, { name, shape, fields }: Start) {
  const made = await newEditorScene(gameId, { name });
  const { scene } = made.doc;
  if (fields) setSceneSettings(gameId, scene, { fields });
  if (!shape) return made;
  try {
    await readScene(gameId, scene);
  } catch {
    pushToast('Could not draw the shape');
    return made;
  }
  const { drawing } = sceneWork(gameId, scene);
  const doc = drawing?.history.present;
  const pack = doc && packFor(doc, drawing.sprites);
  const drawn = pack && withShape(doc, pack, drawing.sprites, shape.rows, shape.tiles);
  if (!drawn || drawn === doc) pushToast('Could not draw the shape');
  else setSceneDrawing(gameId, scene, { ...drawing, history: record(drawing.history, drawn) });
  return made;
}
