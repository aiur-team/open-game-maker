import { queryOptions, useQuery } from '@tanstack/react-query';

import { getEditorScene } from '../api';
import { sceneList, type ListedScene } from './scene-api';
import { isEmptyScene } from './scene-note';
import type { SceneWork } from './scene-work';

/** A listed scene as it was saved, with the pieces it uses. */
export const savedScene = (gameId: string, { id, rev }: Pick<ListedScene, 'id' | 'rev'>) =>
  queryOptions({
    queryKey: [...sceneList(gameId).queryKey, id, 'saved', rev],
    queryFn: ({ signal }) => getEditorScene(gameId, id, signal),
    staleTime: Infinity,
  });

/**
 * Whether nothing is on a scene yet: on its canvas once it was opened here. A refused one that wasn't is read, so that
 * the game's reason for an empty scene doesn't make it look broken.
 */
export function useBlank(gameId: string, scene: ListedScene, { drawing }: SceneWork, openable = true) {
  const saved = useQuery({
    ...savedScene(gameId, scene),
    enabled: openable && !drawing && !scene.inPool && scene.refused !== undefined,
    select: ({ doc }) => isEmptyScene(doc),
  });
  return drawing ? isEmptyScene(drawing.history.present) : saved.data === true;
}
