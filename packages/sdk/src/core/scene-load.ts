import type { GameInstance, SceneFindings } from '@ogm/contracts';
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

const whole = (cells: SceneFindings['at'], most: number) =>
  cells?.filter(({ x, y }) => Number.isInteger(x) && Number.isInteger(y)).slice(0, most);

/** Asks the game about a drawing. Nothing waits for it and nothing changes by it, so a slip in it ends nothing. */
function checkEditorScene<D, S>(
  { instance, mode }: RuntimeImpl<D, S>,
  { id, payload: { doc, fields } }: Extract<HostToGame, { t: 'editor.scene.check' }>,
  send: SendEnvelope,
): void {
  const answer = (payload: object) => void send('editor.scene.checked', payload, id);
  if (mode !== 'edit' || !instance.checkScene) return answer({ ok: false });
  try {
    const { refused, at, openings } = instance.checkScene(doc, fields) ?? {};
    answer({
      ok: true,
      ...(refused ? { refused: refused.slice(0, 200) } : {}),
      ...(at ? { at: whole(at, 64) } : {}),
      ...(openings ? { openings: whole(openings, 16) } : {}),
    });
  } catch (error) {
    console.error('checkScene failed', error);
    answer({ ok: false });
  }
}

/** Has the game draw once from its pool. A slip in it costs the picture and nothing else. */
function rollEditorPool<D, S>(
  { instance, mode }: RuntimeImpl<D, S>,
  { id, payload: { seed } }: Extract<HostToGame, { t: 'editor.pool' }>,
  send: SendEnvelope,
): void {
  try {
    const roll = mode === 'edit' ? instance.rollPool?.(seed) : undefined;
    send('editor.pooled', roll ? { roll } : {}, id);
  } catch (error) {
    console.error('rollPool failed', error);
    send('editor.pooled', {}, id);
  }
}

/** Has the game say where its last try went. In any mode: the question comes while play ends. */
function tellTrail<D, S>({ instance }: RuntimeImpl<D, S>, { id }: { id: string }, send: SendEnvelope): void {
  try {
    const trail = instance.sceneTrail?.();
    send('editor.trailed', trail ? { trail } : {}, id);
  } catch (error) {
    console.error('sceneTrail failed', error);
    send('editor.trailed', {}, id);
  }
}

/** The questions about scenes that change nothing in the game. */
export function answerAboutScenes<D, S>(
  active: RuntimeImpl<D, S>,
  envelope: Extract<HostToGame, { t: 'editor.scene.check' | 'editor.pool' | 'editor.trail' }>,
  send: SendEnvelope,
): void {
  if (envelope.t === 'editor.scene.check') checkEditorScene(active, envelope, send);
  else if (envelope.t === 'editor.pool') rollEditorPool(active, envelope, send);
  else tellTrail(active, envelope, send);
}
