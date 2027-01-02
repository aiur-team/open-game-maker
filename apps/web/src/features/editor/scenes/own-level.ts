import type { EditorCategory } from '@ogm/contracts/browser';

import { isSide } from '../map/use-pack';
import { useGoTo } from './go-to';
import { showsScenes } from './use-waiting-scenes';

/**
 * By game, the drawn level that was left for the game's own one, and the category that shows that. Without a scene the
 * game starts over, and the editor with it, so this outlives the editor.
 */
const left = new Map<string, { scene: string; category: string }>();

/** The category to begin with, when the game started over to show its own level and no scene is open. */
export const ownLevelCategory = (gameId: string, scene?: string): string | undefined =>
  scene === undefined ? left.get(gameId)?.category : undefined;

/**
 * For a game whose scenes are levels seen from the side. Each is a level of its own, so the category of the game's own
 * level closes the open one, and a category of the scenes opens it again. In other games a scene lies over the level.
 */
export function useOwnLevel(gameId: string, categories: readonly EditorCategory[], scene: string | undefined) {
  const go = useGoTo();
  return (id: string) => {
    const category = categories.find((one) => one.id === id);
    if (showsScenes(category)) {
      const back = left.get(gameId);
      left.delete(gameId);
      if (back && scene === undefined) go({ scene: back.scene });
    } else if (scene !== undefined && category?.canvas === 'level' && isSide(categories)) {
      left.set(gameId, { scene, category: id });
      go({});
    }
  };
}
