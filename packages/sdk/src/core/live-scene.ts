import { SceneDocSchema } from '@ogm/contracts/browser';
import type { HostToGame } from '@ogm/contracts/bridge';
import type { GameManifest } from '@ogm/contracts/game';
import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';
import type { createLiveEditQueue } from './live-edit-queue.js';

type SceneRequest = Extract<HostToGame, { t: 'scene.apply' }>;
type LiveQueue<D, S> = ReturnType<typeof createLiveEditQueue<D, S>>;

export function createLiveSceneApplier<D, S>(options: {
  manifest: GameManifest;
  held: () => boolean;
  roomAttached: () => boolean;
  arena: { readonly active: boolean; readonly needsRecovery: boolean };
  send: SendEnvelope;
  stillActive: LiveQueue<D, S>['stillActive'];
  waitForHook: LiveQueue<D, S>['waitForHook'];
}) {
  return (active: RuntimeImpl<D, S>, envelope: SceneRequest): void | Promise<void> => {
    const scene = SceneDocSchema.safeParse(envelope.payload.doc);
    const hook = active.instance.liveEdit;
    if (
      !options.manifest.capabilities.includes('live-edit') ||
      !hook ||
      !options.held() ||
      !scene.success ||
      options.roomAttached() ||
      active.net.inRoom ||
      options.arena.active ||
      options.arena.needsRecovery
    ) {
      options.send('scene.applied', { ok: false, error: 'scene edit is unavailable or invalid' }, envelope.id);
      return;
    }
    const success = () => {
      if (options.stillActive(active)) options.send('scene.applied', { ok: true }, envelope.id);
    };
    const failure = () => {
      if (options.stillActive(active))
        options.send('scene.applied', { ok: false, error: 'scene edit failed' }, envelope.id);
    };
    try {
      const result = hook.applyScene(scene.data);
      if (result) return options.waitForHook(active, Promise.resolve(result), success, failure);
      success();
    } catch {
      failure();
    }
  };
}
