import type { ActionFrame } from '@ogm/contracts';

import type { ExternalGameAdapter, ExternalGameContext } from '../external/boot.js';
import type { ShimHostV1, ShimRuntimeV1 } from './contract.js';

type ShimRuntime = Pick<ShimRuntimeV1, 'setPaused' | 'dispose'>;

export interface ExternalShimOptions<Save = unknown> {
  actions: readonly string[];
  pauseAction?: string;
  keyboardAlias?: ExternalGameAdapter['input']['keyboardAlias'];
  /** Frame mode sends player-zero snapshots; action mode sends changes and releases for each player. */
  inputMode?: 'frame' | 'action';
  accept?(action: string, playerIndex: number): boolean;
  storage?: ExternalGameAdapter['storage'];
  /** Prevent capture until the engine invokes the supplied checkpoint callback. */
  waitForCheckpoint?: boolean;
  start(
    context: ExternalGameContext,
    host: ShimHostV1<Save>,
    checkpoint: () => void,
  ): { runtime: ShimRuntime; loaded?: Promise<void> };
}

/** Connect a shim's input and lifecycle to the external game's existing SDK session. */
export function createExternalShim<Save = unknown>(options: ExternalShimOptions<Save>): ExternalGameAdapter {
  let runtime: ShimRuntime | undefined;
  let context: ExternalGameContext | undefined;
  let disposed = false;
  let checkpointReached = false;
  let tick = 0;
  const listeners = new Set<(frame: ActionFrame) => void>();
  const players = new Set<number>();
  let active: ActionFrame['actions'] = {};
  const dispatch = (playerIndex: number, actions: ActionFrame['actions'], cancelPending = false) => {
    if (disposed || listeners.size === 0) return;
    const frame: ActionFrame = {
      tick: ++tick,
      source: 'gamepad',
      playerIndex,
      actions,
      ...(cancelPending ? { cancelPending } : {}),
    };
    for (const listener of listeners) listener(frame);
  };
  const checkpoint = () => {
    if (disposed || !context?.storage) return;
    checkpointReached = true;
    if (context.checkpoint) context.checkpoint();
    else context.host.events.emit('checkpoint', {});
  };
  const storage = options.storage;
  return {
    ...(storage
      ? {
          storage: options.waitForCheckpoint
            ? { ...storage, canCapture: () => !disposed && checkpointReached && storage.canCapture?.() !== false }
            : storage,
        }
      : {}),
    input: {
      ...(options.pauseAction ? { pauseAction: options.pauseAction } : {}),
      ...(options.keyboardAlias ? { keyboardAlias: options.keyboardAlias } : {}),
      bindings: Object.fromEntries(
        options.actions.map((action) => [
          action,
          (value, playerIndex) => {
            if (options.inputMode !== 'action' && playerIndex !== 0) return;
            if (options.accept && !options.accept(action, playerIndex)) return;
            if (options.inputMode === 'action') {
              players.add(playerIndex);
              dispatch(playerIndex, { [action]: value });
            } else {
              active[action] = value;
              dispatch(playerIndex, { ...active });
            }
          },
        ]),
      ),
      disableNativeReaders: () => () => undefined,
      release() {
        active = {};
        const releasedPlayers = new Set([0, ...players]);
        players.clear();
        for (const player of releasedPlayers) dispatch(player, {}, true);
      },
    },
    start(next) {
      if (disposed) throw new Error('External shim is disposed');
      context = next;
      const host: ShimHostV1<Save> = {
        capabilities: next.host.capabilities,
        viewport: next.host.viewport,
        settings: next.host.settings,
        loadProgress: next.progress,
        ready: next.firstFrame,
        onInput(callback) {
          listeners.add(callback);
          return () => listeners.delete(callback);
        },
      };
      const started = options.start(next, host, checkpoint);
      runtime = started.runtime;
      return started.loaded;
    },
    pause: () => runtime?.setPaused(true),
    resume: () => runtime?.setPaused(false),
    dispose() {
      if (disposed) return;
      disposed = true;
      checkpointReached = false;
      listeners.clear();
      players.clear();
      runtime?.dispose();
      runtime = undefined;
      context = undefined;
    },
  };
}
