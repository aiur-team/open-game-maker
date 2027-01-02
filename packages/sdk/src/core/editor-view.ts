import type { HostToGame } from '@ogm/contracts/bridge';
import type { EditorView } from '@ogm/contracts/game';

import { HOME_VIEW, isHome } from '../camera/view.js';
import { clearRings } from './editor-pointing.js';
import type { SendEnvelope } from './host-api.js';
import type { RuntimeImpl } from './runtime.js';

type CameraEnvelope = Extract<HostToGame, { t: 'editor.camera' }>;

/** Answers `editor.camera`: the camera mode of a room's watcher, and the view of the editor's Hand tool. */
export function createEditorView<D, S>(options: {
  inRoom: () => boolean;
  /** A fight in the arena is going on. */
  arenaPlays: () => boolean;
  send: SendEnvelope;
}) {
  let away = false;

  function show({ instance }: RuntimeImpl<D, S>, view: EditorView): void {
    /* Before the hook: one that fails halfway has to be brought home too. */
    away = true;
    try {
      instance.setView?.(view);
      away = !isHome(view);
    } catch (error) {
      console.error(error);
    }
  }

  /** The game gets its own view back, without waiting for the host to ask. */
  function goHome(active: RuntimeImpl<D, S>): void {
    if (away) show(active, HOME_VIEW);
  }

  return {
    goHome,
    /** A run has no rings under the things, and the game's own view. */
    beginPlay(active: RuntimeImpl<D, S>): void {
      clearRings(active);
      goHome(active);
    },
    handle(active: RuntimeImpl<D, S>, { id, payload }: CameraEnvelope): void {
      const { mode, target, pan, zoom } = payload;
      const unsupported = (message: string) => void options.send('error', { code: 'unsupported', message }, id);
      if (mode) {
        if (active.instance.setCamera) active.instance.setCamera(mode, target);
        else unsupported('camera modes are not supported');
      }
      if (!pan || zoom === undefined) return;
      if (!active.instance.setView) return unsupported('moving the view is not supported');
      /* While a player plays, here or in a room, the view is not the editor's to move. */
      if (active.mode === 'edit' && !options.inRoom() && !options.arenaPlays()) show(active, { pan, zoom });
    },
  };
}
