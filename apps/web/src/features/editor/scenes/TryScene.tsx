import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { SceneRefusedError } from '@gm/host';

import { GlassButton } from '../../../components/glass';
import { pushToast } from '../../../lib/notify/slice';
import { useEditorShell } from '../shell';
import { refusalText, sceneOpening, scenesChip } from './open-in-game';
import { sceneList, sceneName, type ListedScene } from './scene-api';
import { holdReopening, reopenScene, sceneWork, useSceneWork } from './scene-work';

/**
 * Plays a floor that is sure to hold the open scene, as it is drawn and set now (V2SceneTry.dc.html). Edit goes back to
 * the scene. Only a build that says it can do this (`tryScene`) has the button.
 */
export function TryScene({ scene, tone }: { scene: ListedScene; tone: 'info' | 'ghost' }) {
  const { gameId, editor, play } = useEditorShell();
  const { frame, bar, manifest } = editor;
  const client = useQueryClient();
  const { drawing, saving } = useSceneWork(gameId, scene.id);
  const [starting, setStarting] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  if (!frame?.loadScene || !frame.state().sceneTry) return null;
  const { loadScene } = frame;

  async function start(rev: number) {
    setStarting(true);
    holdReopening(gameId, scene.id);
    const work = sceneWork(gameId, scene.id);
    const listed = client.getQueryData(sceneList(gameId).queryKey)?.find(({ id }) => id === scene.id);
    const head = { rev, doc: work.drawing!.history.present };
    const refused = await loadScene({
      ...sceneOpening(head, scenesChip(manifest.editorCategories), listed, work),
      try: true,
    }).catch((error: unknown) => {
      if (error instanceof SceneRefusedError) return refusalText(error);
      return 'the game did not answer';
    });
    if (!mounted.current) return;
    setStarting(false);
    if (refused === undefined) return play();
    pushToast(`${sceneName(scene)}: ${refused}`);
    reopenScene(gameId, scene.id);
  }

  return (
    <GlassButton
      material="canvas"
      tone={tone}
      size="sm"
      disabled={bar.disabled || starting || saving || !drawing}
      onClick={() => void start(drawing!.rev)}
    >
      Try it
    </GlassButton>
  );
}
