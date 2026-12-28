import type { GameInstance, GameModule, HostApi, SaveData } from '@ogm/contracts';
import { RuntimeImpl } from '../core/runtime.js';
import type { ExternalGameInstance } from './boot.js';
import type { ExternalSession } from './boot-session.js';

type Editor<D> = ExternalGameInstance<D>;

/** A restore this game cannot take now or at all, not a save it refused (OGM #4302). */
const unsupported = (message: string) => Object.assign(new Error(message), { code: 'save_unsupported' });

function holdUnsafe<D>(session: ExternalSession<D>) {
  session.unsafe = true;
  session.paused = true;
  try {
    session.release();
  } catch {
    // Preserve the original save or rollback failure.
  }
  try {
    if (session.started) session.adapter.pause();
  } catch {
    // Try both input release and native pause even if either one fails.
  }
  try {
    session.runtime?.clock.pause();
  } catch {
    // Preserve the original save or rollback failure.
  }
}

function editorHooks<D>(session: ExternalSession<D>, editor: Editor<D> | undefined) {
  let failedEdit = false;
  const requireIdle = () => {
    if (session.saveWorking || session.nativeWorkPending || session.unsafe || session.save?.isSafe?.() === false)
      throw new Error('The game cannot edit while a save operation is in progress');
  };
  return {
    applyDesign(next: D, patches: Parameters<Editor<D>['applyDesign']>[1]) {
      if (!editor) return 'live';
      const compensating = failedEdit && session.nativeWorkPending && !session.saveWorking;
      if (!compensating) requireIdle();
      try {
        const result = editor.applyDesign(next, patches);
        if (!session.started && editor.serialize) session.lastSave = editor.serialize();
        return result;
      } catch (error) {
        failedEdit = true;
        throw error;
      }
    },
    ...(editor?.editorAction
      ? {
          editorAction: (id: string) => {
            requireIdle();
            editor.editorAction!(id);
            if (!session.started && editor.serialize) session.lastSave = editor.serialize();
          },
        }
      : {}),
    serialize: () =>
      editor?.serialize && !session.saveWorking
        ? editor.serialize()
        : (session.lastSave ?? { saveSchemaVersion: 1, data: session.probeState() }),
    restore(snapshot: SaveData<unknown>) {
      const undoingFailedEdit = failedEdit;
      failedEdit = false;
      if (session.saveWorking || (session.nativeWorkPending && !undoingFailedEdit))
        throw unsupported('The game cannot restore while a save operation is in progress');
      if (!editor?.restore) throw unsupported('External snapshots are not supported by this adapter');
      try {
        if (session.save?.canRollback?.(snapshot) === false) throw new Error('The previous save cannot be restored');
        editor.restore(snapshot);
        session.lastSave = snapshot;
      } catch (error) {
        holdUnsafe(session);
        throw error;
      }
    },
  };
}

function saveHooks<D>(session: ExternalSession<D>, editor: Editor<D> | undefined) {
  const { adapter, save } = session;
  if (!save) return {};
  return {
    async serializeAsync() {
      if (session.disposed || session.unsafe || save.isSafe?.() === false)
        throw new Error('The game cannot capture an unsafe save');
      if (!session.initialized) return session.lastSave!;
      session.saveWorking = true;
      try {
        await adapter.storage?.beforeCapture?.();
        const snapshot = await save.capture();
        session.lastSave = snapshot;
        return snapshot;
      } finally {
        session.saveWorking = false;
      }
    },
    ...(save.onSaveWritten || editor?.onSaveWritten
      ? {
          onSaveWritten(snapshot: SaveData<unknown>) {
            save.onSaveWritten?.(snapshot);
            editor?.onSaveWritten?.(snapshot);
          },
        }
      : {}),
    canRestoreNow: () => !session.started || save.allowRunningRestore === true,
    async restoreAsync(snapshot: SaveData<unknown>) {
      if (session.started && !save.allowRunningRestore)
        throw new Error('Restart the imported game to restore this save');
      const next = structuredClone(snapshot);
      const previous = editor?.serialize?.();
      let restored = false;
      const clockWasRunning = !!session.runtime && !session.runtime.clock.paused;
      session.saveWorking = true;
      session.restoring = true;
      try {
        session.runtime?.clock.pause();
        if (session.runtime instanceof RuntimeImpl) session.runtime.discardPendingInput();
        if (session.started && !session.paused) {
          session.release();
          adapter.pause();
        }
        await save.restore(next);
        if (session.disposed) throw new DOMException('External game disposed during save restore', 'AbortError');
        restored = true;
        editor?.restore?.(next);
        session.lastSave = next;
      } catch (error) {
        if (!session.disposed && restored && previous) {
          try {
            if (save.canRollback?.(previous) === false)
              throw new Error('The previous save cannot be restored', { cause: error });
            await save.restore(previous);
            if (session.disposed) throw new DOMException('External game disposed during save rollback', 'AbortError');
            editor?.restore?.(previous);
          } catch {
            session.unsafe = true;
          }
        }
        if (!session.disposed && (session.unsafe || save.isSafe?.() === false)) {
          holdUnsafe(session);
        }
        throw error;
      } finally {
        session.saveWorking = false;
        session.restoring = false;
        session.resumeEngine();
        if (
          (clockWasRunning || session.resumeAfterRestore) &&
          !session.paused &&
          !session.unsafe &&
          !session.disposed &&
          save.isSafe?.() !== false
        )
          session.runtime?.clock.resume();
        session.resumeAfterRestore = false;
      }
    },
  };
}

function instance<D>(session: ExternalSession<D>, editor: Editor<D> | undefined): GameInstance<D, unknown> {
  const { adapter, save } = session;
  return {
    pause() {
      session.paused = true;
      try {
        if (session.initialized) session.release();
      } finally {
        try {
          if (session.started) adapter.pause();
        } finally {
          editor?.pause();
        }
      }
    },
    resume() {
      if (session.unsafe || save?.isSafe?.() === false) return;
      session.paused = false;
      if (session.restoring) session.resumeAfterRestore = true;
      editor?.resume();
      session.resumeEngine();
    },
    dispose() {
      if (session.disposed) return;
      session.disposed = true;
      session.abort.abort();
      try {
        if (session.initialized) session.release();
      } finally {
        try {
          editor?.dispose();
        } finally {
          try {
            adapter.dispose();
          } finally {
            try {
              save?.dispose();
            } finally {
              session.cleanup();
            }
          }
        }
      }
    },
    ...editorHooks(session, editor),
    canSaveNow: () =>
      session.initialized &&
      !session.unsafe &&
      !!save?.canCapture() &&
      adapter.storage?.canCapture?.() !== false &&
      adapter.canCaptureSave?.() !== false,
    ...saveHooks(session, editor),
    net: {
      spawn() {},
      despawn() {},
      snapshot: () => ({ tick: 0, state: null }),
      applySnapshot() {},
      hud: () => ({}),
    },
  };
}

async function mount<D>(session: ExternalSession<D>, host: HostApi, design: D): Promise<GameInstance<D, unknown>> {
  const { adapter } = session;
  const restoreReaders = adapter.input.disableNativeReaders();
  const stopSettings = host.settings.onChange((settings) => {
    session.lastSettings = settings;
    if (session.initialized) adapter.settings?.(settings);
  });
  const stopViewport = host.viewport.onChange((viewport) => {
    session.lastViewport = viewport;
    if (session.initialized) adapter.viewport?.(viewport);
  });
  let cleaned = false;
  session.cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      stopSettings();
    } finally {
      try {
        stopViewport();
      } finally {
        restoreReaders();
      }
    }
  };
  try {
    const editor = await adapter.editor?.mount(host, design);
    return instance(session, editor);
  } catch (error) {
    session.cleanup();
    throw error;
  }
}

export function externalModule<D>(session: ExternalSession<D>): GameModule<D, unknown> {
  return {
    manifest: session.manifest,
    designSchema: session.designSchema,
    controls: session.adapter.editor?.controls ?? [],
    mount: (host, design) => mount(session, host, design),
  };
}
