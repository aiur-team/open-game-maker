import { SceneDocSchema, sceneHereSchema } from '@ogm/contracts/browser';
import type { HostToGame } from '@ogm/contracts/bridge';
import type { GameManifest } from '@ogm/contracts/game';
import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';
import type { createLiveEditQueue } from './live-edit-queue.js';

type SceneRequest = Extract<HostToGame, { t: 'scene.apply' }>;
type HereRequest = Extract<HostToGame, { t: 'editor.scene.here' }>;
type LiveQueue<D, S> = ReturnType<typeof createLiveEditQueue<D, S>>;

export function createLiveScenes<D, S>(options: {
  manifest: GameManifest;
  held: () => boolean;
  roomAttached: () => boolean;
  arena: { readonly active: boolean; readonly needsRecovery: boolean };
  send: SendEnvelope;
  stillActive: LiveQueue<D, S>['stillActive'];
  waitForHook: LiveQueue<D, S>['waitForHook'];
}) {
  /** The running game stands still for the editor, and what it shows is its own. */
  const openFor = (active: RuntimeImpl<D, S>) =>
    options.manifest.capabilities.includes('live-edit') &&
    options.held() &&
    !options.roomAttached() &&
    !active.net.inRoom &&
    !options.arena.active &&
    !options.arena.needsRecovery;

  function applyScene(active: RuntimeImpl<D, S>, envelope: SceneRequest): void | Promise<void> {
    const { doc, here } = envelope.payload;
    const scene = SceneDocSchema.safeParse(doc);
    const hook = active.instance.liveEdit;
    if (!hook || !scene.success || !openFor(active)) {
      options.send('scene.applied', { ok: false, error: 'scene edit is unavailable or invalid' }, envelope.id);
      return;
    }
    const success = () => {
      if (options.stillActive(active)) options.send('scene.applied', { ok: true }, envelope.id);
    };
    /* The editor shows the creator why, in the game's own words. */
    const failure = (error?: unknown) => {
      const reason = (error instanceof Error && error.message.slice(0, 200)) || 'scene edit failed';
      if (options.stillActive(active)) options.send('scene.applied', { ok: false, error: reason }, envelope.id);
    };
    try {
      const result = here === undefined ? hook.applyScene(scene.data) : hook.applyScene(scene.data, here);
      if (result) return options.waitForHook(active, Promise.resolve(result), success, failure);
      success();
    } catch (error) {
      failure(error);
    }
  }

  function sceneHere(active: RuntimeImpl<D, S>, { id }: HereRequest): void {
    const refuse = (reason: string): void =>
      void options.send('editor.scene.standing', { ok: false, reason: reason.slice(0, 200) }, id);
    const { instance } = active;
    if (!instance.sceneHere || !openFor(active)) return refuse('This place cannot be changed now');
    try {
      const here = instance.sceneHere();
      if (here && 'refused' in here) return refuse(here.refused);
      options.send('editor.scene.standing', { ok: true, here: here && sceneHereSchema.parse(here) }, id);
    } catch (error) {
      refuse(String(error));
    }
  }

  return { applyScene, sceneHere };
}
