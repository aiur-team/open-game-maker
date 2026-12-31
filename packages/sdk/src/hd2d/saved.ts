import { followSavedLights, savedLight } from '../core/hd2d-looks.js';
import { parseHd2dScene, type Hd2dSceneConfig } from './scene.js';

/**
 * A scene's document as the creator saved it, or the game's `own` without one. A saved document an SDK update no longer
 * reads must not break the game: it warns and the scene has its own light.
 */
export function savedScene(id: string | undefined, own: Hd2dSceneConfig) {
  if (id === undefined) return { scene: own, report: {}, follow: () => () => {} };
  const warn = (error: unknown) => console.warn(`The saved light of "${id}" is not used: ${String(error)}`);
  const read = (): Hd2dSceneConfig => {
    const doc = savedLight(id);
    if (doc === undefined) return own;
    try {
      return parseHd2dScene(doc);
    } catch (error) {
      warn(error);
      return own;
    }
  };
  const text = () => JSON.stringify(savedLight(id));
  let last = text();
  return {
    scene: read(),
    /** What the editor hears beside the document: under which id to save it, and what taking it off gives. */
    report: { id, base: own },
    /** Only a changed document is drawn: another edit must not wipe the one the editor is showing. */
    follow: (draw: (scene: Hd2dSceneConfig) => void) =>
      followSavedLights(() => {
        const next = text();
        if (next === last) return;
        last = next;
        try {
          draw(read());
        } catch (error) {
          warn(error);
        }
      }),
  };
}
