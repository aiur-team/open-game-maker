import { useOpenMap } from '../map/open-map';
import { useSceneWork } from '../scenes/scene-work';
import type { EditorShell } from '../shell';
import { arenaThings } from '../tools/arena-things';
import { levelThings } from '../tools/level-things';

/** Whether the panel lists what is placed (issue 4469): with Edit on, no values or settings open and something there. */
export function useFinds(shell: EditorShell): boolean {
  const { category, editor, gameId, playing, scene = '', settings, thing, tool } = shell;
  const onMap = useOpenMap(({ map }) => map !== undefined);
  const { drawing } = useSceneWork(gameId, scene);
  if (tool !== 'edit' || !category?.canvas || playing || settings || thing) return false;
  if (onMap && drawing) {
    const { layers, objects } = drawing.history.present;
    return [objects, ...Object.values(layers).map(({ tiles = {} }) => tiles)].some(
      (all) => Object.keys(all).length > 0,
    );
  }
  if (editor.arena?.active) return arenaThings(shell).all().length > 0;
  return category.canvas === 'level' && levelThings(shell).all().length > 0;
}
