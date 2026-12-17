import type { GameInstance, GameModule, HostApi, SaveData } from '@ogm/contracts';
import type { EmptyDesign } from './boot.js';
import type { ExternalSession } from './boot-session.js';

function instance(session: ExternalSession): GameInstance<EmptyDesign, unknown> {
  const { adapter, storage } = session;
  return {
    pause() {
      session.paused = true;
      try {
        if (session.initialized) session.release();
      } finally {
        if (session.started) adapter.pause();
      }
    },
    resume() {
      session.paused = false;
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
          adapter.dispose();
        } finally {
          try {
            storage?.dispose();
          } finally {
            session.cleanup();
          }
        }
      }
    },
    applyDesign: () => 'live',
    canSaveNow: () => session.initialized && !!storage?.canCapture() && adapter.storage?.canCapture?.() !== false,
    serialize: () => session.lastSave ?? { saveSchemaVersion: 1, data: session.probeState() },
    ...(storage
      ? {
          async serializeAsync() {
            if (!session.initialized) return session.lastSave!;
            await adapter.storage?.beforeCapture?.();
            const snapshot = await storage.capture();
            session.lastSave = snapshot;
            return snapshot;
          },
          canRestoreNow: () => !session.started,
          async restoreAsync(snapshot: SaveData<unknown>) {
            if (session.started) throw new Error('Restart the imported game to restore this save');
            const next = structuredClone(snapshot);
            session.restoring = true;
            try {
              await storage.restore(next);
              session.lastSave = next;
            } finally {
              session.restoring = false;
              session.resumeEngine();
            }
          },
        }
      : {}),
    restore: () => {
      throw new Error('External snapshots are not supported by this adapter');
    },
    net: {
      spawn() {},
      despawn() {},
      snapshot: () => ({ tick: 0, state: null }),
      applySnapshot() {},
      hud: () => ({}),
    },
  };
}

function mount(session: ExternalSession, host: HostApi): Promise<GameInstance<EmptyDesign, unknown>> {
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
  return Promise.resolve(instance(session));
}

export function externalModule(session: ExternalSession): GameModule<EmptyDesign, unknown> {
  return {
    manifest: session.manifest,
    designSchema: session.designSchema,
    controls: [],
    mount: (host) => mount(session, host),
  };
}
