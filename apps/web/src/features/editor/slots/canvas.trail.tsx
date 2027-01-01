import { useEffect, useRef } from 'react';

import { sceneWork, setSceneTrail } from '../scenes/scene-work';
import { useEditorShell } from '../shell';

/** Asks once for the way of the last try when play ends with a scene open, and keeps it for the map. */
export default function LastTrail() {
  const { gameId, playing, editor, scene } = useEditorShell();
  const { frame } = editor;
  const played = useRef(false);
  useEffect(() => {
    if (playing) {
      played.current = true;
      return;
    }
    if (!played.current) return;
    played.current = false;
    if (scene === undefined || !frame?.supports?.('trail')) return;
    let current = true;
    const before = sceneWork(gameId, scene).drawing?.history.present;
    void frame
      .sceneTrail?.()
      ?.catch(() => undefined)
      .then((trail) => {
        const now = sceneWork(gameId, scene).drawing?.history.present;
        if (current && trail?.scene === scene && (before === undefined || before === now))
          setSceneTrail(gameId, scene, trail.points);
      });
    return () => {
      current = false;
    };
  }, [playing, gameId, scene, frame]);
  /* It is of this try and this scene only. */
  useEffect(() => {
    if (scene === undefined || playing) return;
    return () => setSceneTrail(gameId, scene, undefined);
  }, [gameId, scene, playing]);
  return null;
}
