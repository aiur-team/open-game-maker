import type { GameInstance } from '@ogm/contracts';
import { SCENE_LOADING_UNAVAILABLE, type HostToGame } from '@ogm/contracts/bridge';
import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';

/** What this build takes in `editor.scene.load`, for its `ready` message. */
export function sceneSupport(instance: Pick<GameInstance<never, never>, 'loadScene' | 'tryScene'>) {
  if (!instance.loadScene) return {};
  return { sceneLoading: true, sceneFields: true, ...(instance.tryScene ? { sceneTry: true } : {}) };
}

export function loadEditorScene<D, S>(
  active: RuntimeImpl<D, S>,
  envelope: Extract<HostToGame, { t: 'editor.scene.load' }>,
  send: SendEnvelope,
): void {
  const { fields = {}, try: trying, from, ...head } = envelope.payload;
  const { instance } = active;
  const hook = trying ? 'tryScene' : 'loadScene';
  if (active.mode !== 'edit' || !instance[hook]) {
    send('editor.scene.loaded', { ok: false, reason: SCENE_LOADING_UNAVAILABLE }, envelope.id);
    return;
  }
  let refused: string | undefined;
  try {
    /* Only a game that starts from places hears of one. */
    const place = trying && from && instance.playFrom ? ([from] as const) : ([] as const);
    refused = instance[hook](head, fields, ...place)?.refused;
  } catch (error) {
    send('editor.scene.loaded', { ok: false, reason: String(error).slice(0, 200) }, envelope.id);
    return;
  }
  send('editor.scene.loaded', { ok: true, ...(refused ? { refused: refused.slice(0, 200) } : {}) }, envelope.id);
}
