import type { QueryClient } from '@tanstack/react-query';

import { SceneRefusedError } from '@gm/host';
import {
  editorSubcategories,
  type EditorCategory,
  type EditorSubcategory,
  type SceneHead,
  type SceneOpening,
} from '@ogm/contracts/browser';

import { fieldDefaults } from '../fields/EditorFields';
import type { GameFrameController } from '../frame';
import { keepListed, recordSceneCheck, sceneList, type ListedScene } from './scene-api';
import { sceneWork, setSceneRefused, type SceneWork } from './scene-work';

export type ScenesChip = Extract<EditorSubcategory, { kind: 'scenes' }>;

/** The chip that lists a game's scenes: what the game calls their pool, and the settings each one has. */
export function scenesChip(categories: readonly EditorCategory[] = []): ScenesChip | undefined {
  return categories.flatMap((category) => editorSubcategories(category)).find((chip) => chip.kind === 'scenes');
}

/** Every declared setting with the value the editor shows for it, so that the game plays exactly that. */
export function shownFields(
  { fields = [] }: ScenesChip,
  scene?: Pick<ListedScene, 'fields'>,
  { settings }: SceneWork = {},
): ListedScene['fields'] {
  return fieldDefaults(fields, { ...scene?.fields, ...settings?.fields });
}

/** The scene as the game gets it. One that nobody has given values goes without: the game plays its own defaults. */
export function sceneOpening(
  head: SceneHead,
  chip: ScenesChip | undefined,
  listed: Pick<ListedScene, 'fields'> | undefined,
  work: SceneWork,
): SceneOpening {
  const fields = chip && work.settings?.fields ? shownFields(chip, listed, work) : (listed?.fields ?? {});
  return Object.keys(fields).length > 0 ? { ...head, fields } : head;
}

/** The game's own words for the creator. A crash inside its check has none. */
export const refusalText = (error: unknown): string => {
  const message = error instanceof SceneRefusedError ? error.message.trim() : '';
  return !message || /^\w*Error\b/u.test(message) ? "the game can't open it" : message.slice(0, 200);
};

async function findListed(client: QueryClient, gameId: string, scene: string): Promise<ListedScene | undefined> {
  const list = sceneList(gameId);
  const find = (scenes: readonly ListedScene[]) => scenes.find(({ id }) => id === scene);
  return find(await client.ensureQueryData(list)) ?? find(await client.fetchQuery({ ...list, staleTime: 0 }));
}

/**
 * Opens a scene's saved head in the running game with the values its settings show, and keeps what the game's own check
 * said about it: the list, the pool and a published build all go by that answer. Rejects when the game can't show it.
 */
export async function openInGame(
  {
    client,
    frame,
    gameId,
    signal,
  }: {
    client: QueryClient;
    frame: Pick<GameFrameController, 'state' | 'loadScene'>;
    gameId: string;
    signal: AbortSignal;
  },
  head: SceneHead,
): Promise<void> {
  const { scene } = head.doc;
  const chip = scenesChip(frame.state().manifest?.editorCategories);
  const listed = chip && (await findListed(client, gameId, scene).catch(() => undefined));
  /* Another scene, or a newer revision of this one, may have opened while the list was read. */
  signal.throwIfAborted();
  const work = sceneWork(gameId, scene);
  const keep = (refused: string | undefined) => {
    if (!signal.aborted) setSceneRefused(gameId, scene, refused);
    /* An answer about values that aren't saved holds for the open settings alone. */
    if (!listed || work.settings?.fields) return;
    if (listed.rev === head.rev && listed.checked && listed.refused === refused) return;
    void recordSceneCheck(gameId, scene, { rev: head.rev, fields: listed.fields, refused: refused ?? null }).then(
      (next) => keepListed(client, gameId, next),
      /* Something newer was saved meanwhile, here or on another device, and it is checked when it opens. */
      () => client.invalidateQueries({ queryKey: sceneList(gameId).queryKey }),
    );
  };
  try {
    keep(await frame.loadScene!(sceneOpening(head, chip, listed, work), signal));
  } catch (error) {
    if (error instanceof SceneRefusedError) keep(refusalText(error));
    throw error;
  }
}
