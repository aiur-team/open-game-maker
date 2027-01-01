import type { GameEditorProps } from '../GameEditor';
import { redo, undo, type History } from '../map/edit';
import { useOpenMap } from '../map/open-map';
import { useOpenPlace } from '../scenes/scene-here';
import { sceneWork, setSceneDrawing, useSceneWork } from '../scenes/scene-work';
import { editorSfx } from '../sfx';

/** The editor with Undo and Redo for the steps of the open map scene or of the running game's place, while its tools are for that. */
export function useSceneSteps(editor: GameEditorProps): GameEditorProps {
  const { editorSearch, gameId, session } = editor;
  const place = useOpenPlace(gameId);
  const scene = place ?? new URLSearchParams(editorSearch).get('scene') ?? '';
  const history = useSceneWork(gameId, scene).drawing?.history;
  const undoes = useOpenMap((open) => open.tools?.undoes);
  if (!(undoes || place) || !history) return editor;
  const step = (to: (history: History) => History) => () => {
    const { drawing } = sceneWork(gameId, scene);
    if (!drawing) return;
    editorSfx('undo');
    setSceneDrawing(gameId, scene, { ...drawing, history: to(drawing.history) });
  };
  return {
    ...editor,
    session: { ...session, canUndo: history.past.length > 0, canRedo: history.future.length > 0 },
    onUndo: step(undo),
    onRedo: step(redo),
  };
}
