import type { HostToGame } from '@ogm/contracts/bridge';
import type { GameManifest } from '@ogm/contracts/game';
import type { SendEnvelope } from './host-api.js';
import type { GameMode, RuntimeImpl } from './runtime.js';
import { createLiveEditQueue } from './live-edit-queue.js';
import { createLiveScenes } from './live-scene.js';
import { neutralActions } from './neutral-actions.js';

type ModeRequest = Extract<HostToGame, { t: 'mode:edit' | 'mode:play' }>;
type SceneMessage = Extract<HostToGame, { t: 'scene.apply' | 'editor.scene.here' }>;

/** Serializes live changes so Play cannot overtake a scene or entity edit. */
export function createLiveEditSession<D, S>(options: {
  manifest: GameManifest;
  current: () => RuntimeImpl<D, S> | undefined;
  roomAttached: () => boolean;
  syncInputHold: (runtime: RuntimeImpl<D, S>) => void;
  setMode: (runtime: RuntimeImpl<D, S>, mode: GameMode) => void;
  arena: { readonly active: boolean; readonly inputHeld: boolean; readonly needsRecovery: boolean };
  send: SendEnvelope;
}) {
  let editHeld = false;
  let entering = false;
  const { stillActive, failClosed, enqueue, waitForHook } = createLiveEditQueue(options.current, options.send);
  const scenes = createLiveScenes({ ...options, held: () => editHeld, stillActive, waitForHook });

  function setHeld(active: RuntimeImpl<D, S>, held: boolean) {
    active.setEditHeld(held);
    options.syncInputHold(active);
  }

  function syncArenaHold(active: RuntimeImpl<D, S>) {
    if (!editHeld) return;
    const playing =
      options.arena.active && !options.arena.inputHeld && !options.arena.needsRecovery && active.mode === 'play';
    setHeld(active, !playing);
  }

  function changeMode(active: RuntimeImpl<D, S>, envelope: ModeRequest): void | Promise<void> {
    const mode = envelope.t === 'mode:edit' ? 'edit' : 'play';
    const hook = active.instance.liveEdit;
    if (
      !options.manifest.capabilities.includes('live-edit') ||
      !hook ||
      (mode === 'edit' && (options.roomAttached() || active.net.inRoom))
    ) {
      options.send('mode.changed', { mode, ok: false, error: 'live edit is unavailable' }, envelope.id);
      return;
    }
    if (mode === 'play' && (options.arena.active || options.arena.needsRecovery)) {
      options.send('mode.changed', { mode, ok: false, error: 'close the arena before leaving edit' }, envelope.id);
      return;
    }
    const success = () => {
      if (!stillActive(active)) return;
      entering = false;
      if (mode === 'play') active.discardPendingInput();
      editHeld = mode === 'edit';
      setHeld(active, editHeld);
      options.setMode(active, mode);
      options.send('mode.changed', { mode, ok: true }, envelope.id);
    };
    const failure = () => {
      if (!stillActive(active)) return;
      entering = false;
      try {
        options.send('mode.changed', { mode, ok: false, error: 'mode change failed' }, envelope.id);
      } finally {
        failClosed('live_edit_failed', 'The game could not complete the mode change');
      }
    };
    try {
      if (mode === 'edit') {
        entering = true;
        active.discardPendingInput();
        setHeld(active, true);
        active.releaseLocalActions(neutralActions(options.manifest));
      }
      const result = hook.setMode(mode);
      if (result) return waitForHook(active, Promise.resolve(result), success, failure);
      success();
    } catch {
      failure();
    }
  }

  function rejectRoomAttach(): boolean {
    if (!editHeld && !entering) return false;
    failClosed('live_edit_room_attached', 'Leave live edit before joining a room');
    return true;
  }

  function handle(active: RuntimeImpl<D, S>, envelope: ModeRequest | SceneMessage): void | Promise<void> {
    if (envelope.t === 'scene.apply') return scenes.applyScene(active, envelope);
    if (envelope.t === 'editor.scene.here') return scenes.sceneHere(active, envelope);
    return changeMode(active, envelope);
  }

  return { enqueue, syncArenaHold, handle, rejectRoomAttach };
}
