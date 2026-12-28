import { SCENE_LOADING_UNAVAILABLE, gameToHostSchema } from '@ogm/contracts/bridge';
import type { SceneOpening } from '@ogm/contracts/browser';
import { BridgeError } from '@ogm/iframe-bridge';
import type { ReadyPayload, Role } from './bridge.js';
import { canApply } from './bridge-inbound.js';
import { supportsOf } from './editor-tools.js';

/** The game's own check could not show a scene. The message is the game's reason. */
export class SceneRefusedError extends Error {}

/**
 * Opens a scene in the running game, or starts a run that holds it (`try`). Resolves to why the game keeps the scene it
 * now shows out of its pool, if it does.
 */
export async function openScene(
  opening: SceneOpening,
  { ready, role, request }: { ready?: ReadyPayload; role: Role; request(payload: SceneOpening): Promise<unknown> },
): Promise<string | undefined> {
  if (!ready) throw new BridgeError('not_ready');
  if (!canApply(role)) throw new Error('Scene loading is not allowed for the current role');
  if (!ready.sceneLoading || (opening.try && !ready.sceneTry)) throw new Error('This build cannot load saved scenes');
  const { fields, from, ...scene } = opening;
  const taken: SceneOpening = {
    ...scene,
    ...(fields && ready.sceneFields ? { fields } : {}),
    ...(from && opening.try && supportsOf(ready).has('scene.from') ? { from } : {}),
  };
  const reply = gameToHostSchema.safeParse(await request(taken));
  if (!reply.success || reply.data.t !== 'editor.scene.loaded')
    throw new TypeError('invalid editor.scene.loaded reply');
  const { payload } = reply.data;
  if (payload.ok) return payload.refused;
  if (payload.reason === SCENE_LOADING_UNAVAILABLE) throw new Error(payload.reason);
  throw new SceneRefusedError(payload.reason.replace(/^Error: /u, ''));
}
