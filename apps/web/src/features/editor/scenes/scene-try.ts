import { useQueryClient } from '@tanstack/react-query';

import { SceneRefusedError } from '@gm/host';
import type { SceneDoc } from '@ogm/contracts/browser';

import type { EditorShell } from '../shell';
import { refusalText, sceneOpening, scenesChip } from './open-in-game';
import { sceneList } from './scene-api';
import { holdReopening, reopenScene, sceneWork, useSceneWork } from './scene-work';

export type SceneTry = {
  /** The scene as it is drawn now, once it is read and while no save of it is out. */
  doc?: SceneDoc;
  /** Starts a run that is sure to hold the scene, with the player at a cell if one is given. Answers why it does not. */
  start(from?: { x: number; y: number }): Promise<string | undefined>;
};

/** For a build that can do it (`tryScene`). */
export function useSceneTry({ gameId, editor }: Pick<EditorShell, 'gameId' | 'editor'>, scene?: string) {
  const { frame, manifest } = editor;
  const client = useQueryClient();
  const { drawing, saving } = useSceneWork(gameId, scene ?? '');
  if (scene === undefined || !frame?.loadScene || !frame.state().sceneTry) return undefined;
  const { loadScene } = frame;
  const sceneTry: SceneTry = {
    doc: saving ? undefined : drawing?.history.present,
    async start(from) {
      holdReopening(gameId, scene);
      const work = sceneWork(gameId, scene);
      const listed = client.getQueryData(sceneList(gameId).queryKey)?.find(({ id }) => id === scene);
      const head = { rev: work.drawing!.rev, doc: work.drawing!.history.present };
      const refused = await loadScene({
        ...sceneOpening(head, scenesChip(manifest.editorCategories), listed, work),
        try: true,
        ...(from ? { from } : {}),
      }).catch((error: unknown) =>
        error instanceof SceneRefusedError ? refusalText(error) : 'the game did not answer',
      );
      if (refused !== undefined) reopenScene(gameId, scene);
      return refused;
    },
  };
  return sceneTry;
}
