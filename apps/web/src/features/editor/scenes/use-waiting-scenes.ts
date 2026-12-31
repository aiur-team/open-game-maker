import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { editorSubcategories, type EditorCategory } from '@ogm/contracts/browser';

import { useLookedAt } from '../../../lib/looked-at';
import { useEditorShell } from '../shell/context';
import { sceneList, type ListedScene } from './scene-api';
import { agentsOwn } from './scene-note';

/** Whether a category shows the game's map scenes: on its canvas, or in a Scenes chip beside the running level. */
export const showsScenes = (category?: EditorCategory) =>
  category?.canvas === 'scene' || (!!category && editorSubcategories(category).some(({ kind }) => kind === 'scenes'));
const thing = ({ id }: Pick<ListedScene, 'id'>) => `scene:${id}`;

/** Whether an agent's draft waits in this category that was not opened since the agent last changed it. */
export function useWaitingScenes(): (category: EditorCategory) => boolean {
  const { gameId, categories, category, scene } = useEditorShell();
  /* The address keeps its scene while another category is open. */
  const openId = showsScenes(category) ? scene : undefined;
  const { data = [] } = useQuery({ ...sceneList(gameId), enabled: categories.some(showsScenes) });
  const { isNew, look } = useLookedAt(gameId);
  const waiting = data.filter(
    (scene) => !scene.inPool && agentsOwn(scene) !== undefined && isNew(thing(scene), String(scene.rev)),
  );
  const open = waiting.find(({ id }) => id === openId);
  const rev = open && String(open.rev);
  useEffect(() => {
    if (openId !== undefined && rev !== undefined) look(thing({ id: openId }), rev);
  }, [openId, rev, look]);
  const waits = waiting.some((scene) => scene !== open);
  return (category) => waits && showsScenes(category);
}
