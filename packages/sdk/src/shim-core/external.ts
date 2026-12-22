import type { ActionFrame, ActionValue, SaveData } from '@ogm/contracts';

import type { EmptyDesign, ExternalGameAdapter, ExternalGameContext } from '../external/boot.js';
import type { ShimHostV1, ShimRuntimeV1 } from './contract.js';
import { shimErrorMessage } from './error.js';

type ShimRuntime = Pick<ShimRuntimeV1, 'setPaused' | 'dispose'>;

export interface ExternalShimOptions<Save = unknown> {
  actions: readonly string[];
  pauseAction?: string;
  keyboardAlias?: ExternalGameAdapter['input']['keyboardAlias'];
  /** Frame mode sends player-zero snapshots; action mode sends changes and releases for each player. */
  inputMode?: 'frame' | 'action';
  /** Keep action samples until the host sends neutral after pause or blur. */
  retainReleasedUntilNeutral?: boolean;
  isNeutral?(action: string, value: ActionValue): boolean | undefined;
  accept?(action: string, playerIndex: number): boolean;
  storage?: ExternalGameAdapter['storage'];
  save?: ExternalGameAdapter['save'];
  /** Prevent capture until the engine invokes the supplied checkpoint callback. */
  waitForCheckpoint?: boolean;
  start(
    context: ExternalGameContext,
    host: ShimHostV1<Save>,
    checkpoint: () => void,
  ): { runtime: ShimRuntime; loaded?: Promise<void> };
}

function externalHost<Save>(
  next: ExternalGameContext,
  listeners: Set<(frame: ActionFrame) => void>,
  useSave: boolean,
): ShimHostV1<Save> {
  return {
    capabilities: next.host.capabilities,
    viewport: next.host.viewport,
    settings: next.host.settings,
    loadProgress: next.progress,
    ready: next.firstFrame,
    reportError(kind, code) {
      queueMicrotask(() => next.fail?.(new Error(shimErrorMessage(kind, code)), code));
    },
    ...(useSave && next.startupSave
      ? { startupRestore: { kind: 'available' as const, save: next.startupSave as SaveData<Save> } }
      : {}),
    onInput(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
}

/** Connect a shim's input and lifecycle to the external game's existing SDK session. */
export function createExternalShim<Save = unknown, Design = EmptyDesign>(
  options: ExternalShimOptions<Save>,
): ExternalGameAdapter<Design> {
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
    if (disposed || !context || (!options.storage && !options.save)) return;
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
    ...(options.save
      ? {
          save: options.save,
          ...(options.waitForCheckpoint ? { canCaptureSave: () => !disposed && checkpointReached } : {}),
        }
      : {}),
    input: {
      ...(options.pauseAction ? { pauseAction: options.pauseAction } : {}),
      ...(options.keyboardAlias ? { keyboardAlias: options.keyboardAlias } : {}),
      ...(options.retainReleasedUntilNeutral ? { retainReleasedUntilNeutral: true } : {}),
      ...(options.isNeutral ? { isNeutral: options.isNeutral } : {}),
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
        if (!options.retainReleasedUntilNeutral) active = {};
        const releasedPlayers = new Set([0, ...players]);
        players.clear();
        for (const player of releasedPlayers) dispatch(player, {}, true);
      },
    },
    start(next) {
      if (disposed) throw new Error('External shim is disposed');
      context = next;
      const host = externalHost<Save>(next, listeners, !!options.save);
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
