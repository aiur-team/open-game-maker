import type { HostToGame } from '@ogm/contracts/bridge';
import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';

export function loadEditorScene<D, S>(
  active: RuntimeImpl<D, S>,
  envelope: Extract<HostToGame, { t: 'editor.scene.load' }>,
  send: SendEnvelope,
): void {
  if (active.mode !== 'edit' || !active.instance.loadScene) {
    send('editor.scene.loaded', { ok: false, reason: 'Scene loading is unavailable' }, envelope.id);
    return;
  }
  try {
    active.instance.loadScene(envelope.payload);
  } catch (error) {
    send('editor.scene.loaded', { ok: false, reason: String(error).slice(0, 200) }, envelope.id);
    return;
  }
  send('editor.scene.loaded', { ok: true }, envelope.id);
}
