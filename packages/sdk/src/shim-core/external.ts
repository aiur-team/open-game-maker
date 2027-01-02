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
  /** Whether a key press is text the game asked for. */
  types?: ExternalGameAdapter['input']['types'];
  /** Each finger on the game, when the host sends touch contacts. */
  receiveTouch?: ExternalGameAdapter['input']['receiveTouch'];
  /** Give each frame the device its action came from. Without it, every frame says `gamepad`. */
  passSource?: boolean;
  /** What tests read as the game's state. Only a test build asks for it. */
  state?: ExternalGameAdapter['state'];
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

type Source = ActionFrame['source'];

/** A release belongs to the device that pressed, whichever device the host names then. */
function createSources() {
  const pressed = new Map<string, Source>();
  const last = new Map<number, Source>();
  return {
    last: (player: number): Source => last.get(player) ?? 'gamepad',
    of(player: number, action: string, value: ActionValue, source: Source | undefined): Source {
      const key = `${player}:${action}`;
      const held = typeof value === 'object' ? value.x !== 0 || value.y !== 0 : Boolean(value);
      const from = (held ? source : (pressed.get(key) ?? source)) ?? 'gamepad';
      if (held) pressed.set(key, from);
      else pressed.delete(key);
      last.set(player, from);
      return from;
    },
    clear() {
      pressed.clear();
      last.clear();
    },
  };
}

/** The parts of the input that reach the SDK as the shim gave them. */
function inputOptions<Save>(
  options: ExternalShimOptions<Save>,
  isDisposed: () => boolean,
): Partial<ExternalGameAdapter['input']> {
  const { receiveTouch } = options;
  return {
    ...(options.pauseAction ? { pauseAction: options.pauseAction } : {}),
    ...(options.keyboardAlias ? { keyboardAlias: options.keyboardAlias } : {}),
    ...(options.retainReleasedUntilNeutral ? { retainReleasedUntilNeutral: true } : {}),
    ...(options.isNeutral ? { isNeutral: options.isNeutral } : {}),
    ...(options.types ? { types: options.types } : {}),
    ...(options.passSource ? { passSource: true } : {}),
    ...(receiveTouch ? { receiveTouch: (contact) => (isDisposed() ? undefined : receiveTouch(contact)) } : {}),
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
  const sources = createSources();
  let active: ActionFrame['actions'] = {};
  const dispatch = (
    playerIndex: number,
    actions: ActionFrame['actions'],
    source = sources.last(playerIndex),
    cancelPending = false,
  ) => {
    if (disposed || listeners.size === 0) return;
    const frame: ActionFrame = {
      tick: ++tick,
      source,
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
    ...(options.state ? { state: options.state } : {}),
    ...(options.save
      ? {
          save: options.save,
          ...(options.waitForCheckpoint ? { canCaptureSave: () => !disposed && checkpointReached } : {}),
        }
      : {}),
    input: {
      ...inputOptions(options, () => disposed),
      bindings: Object.fromEntries(
        options.actions.map((action) => [
          action,
          (value, playerIndex, source) => {
            if (options.inputMode !== 'action' && playerIndex !== 0) return;
            if (options.accept && !options.accept(action, playerIndex)) return;
            const from = sources.of(playerIndex, action, value, source);
            if (options.inputMode === 'action') {
              players.add(playerIndex);
              dispatch(playerIndex, { [action]: value }, from);
            } else {
              active[action] = value;
              dispatch(playerIndex, { ...active }, from);
            }
          },
        ]),
      ),
      disableNativeReaders: () => () => undefined,
      release() {
        if (!options.retainReleasedUntilNeutral) active = {};
        const releasedPlayers = new Set([0, ...players]);
        players.clear();
        for (const player of releasedPlayers) dispatch(player, {}, undefined, true);
        sources.clear();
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
