import type { HostToGame } from '@ogm/contracts/bridge';
import type { GameInstance, SaveData } from '@ogm/contracts/game';

import type { SaveMachine } from '../saves/machine.js';

export function restoreGameSave<D, S>(options: {
  envelope: Extract<HostToGame, { t: 'save.restore' }>;
  instance: GameInstance<D, S>;
  arenaActive: boolean;
  machine?: SaveMachine<S>;
  nativeWorkPending: boolean;
  serializeNative: <T>(work: () => Promise<T> | T) => Promise<T>;
  send: (type: string, payload: unknown, replyTo: string) => unknown;
  saveForHost: <T extends SaveData<unknown>>(save: T) => T;
  finished: (save: SaveData<S>) => void;
}): void {
  const { envelope, instance, machine, nativeWorkPending, serializeNative, send, saveForHost, finished } = options;
  if (options.arenaActive) {
    send('error', { code: 'save_unsupported', message: 'close the arena before restoring a save' }, envelope.id);
    return;
  }
  if (instance.canRestoreNow?.() === false) {
    send('error', { code: 'save_unsupported', message: 'Restart the game to restore this save' }, envelope.id);
    return;
  }
  const save = envelope.payload as SaveData<unknown>;
  const currentVersion = instance.serialize().saveSchemaVersion;
  const requiresMigration = save.saveSchemaVersion !== currentVersion;
  if (
    requiresMigration &&
    (save.saveSchemaVersion !== currentVersion - 1 || (!instance.migrate && !instance.migrateAsync))
  ) {
    send('error', { code: 'save_unsupported', message: 'save version is not supported' }, envelope.id);
    return;
  }
  const validateMigration = (migrated: SaveData<S>) => {
    if (migrated.saveSchemaVersion !== currentVersion) {
      throw new Error(`Save migration returned schema ${migrated.saveSchemaVersion}, expected ${currentVersion}`);
    }
    return !migrated.thumbnail && save.thumbnail ? { ...migrated, thumbnail: save.thumbnail } : migrated;
  };
  const reply = (restored: SaveData<S>) => {
    finished(restored);
    if (requiresMigration) machine?.migrated(restored);
    send('save.restored', { save: saveForHost(restored) }, envelope.id);
  };
  if (
    nativeWorkPending ||
    instance.serializeAsync ||
    instance.restoreAsync ||
    (requiresMigration && instance.migrateAsync)
  ) {
    machine?.restoring();
    void serializeNative(async () => {
      let restored = save as SaveData<S>;
      try {
        if (requiresMigration) {
          restored = validateMigration(
            instance.migrateAsync ? await instance.migrateAsync(save) : instance.migrate!(save),
          );
        }
        if (instance.restoreAsync) await instance.restoreAsync(restored);
        else instance.restore(restored);
        machine?.restored(restored);
      } catch (error) {
        machine?.restoreFailed();
        throw error;
      }
      reply(restored);
    }).catch((error: unknown) => {
      send('error', { code: 'save_restore_failed', message: String(error) }, envelope.id);
    });
    return;
  }
  const restored = requiresMigration ? validateMigration(instance.migrate!(save)) : (save as SaveData<S>);
  try {
    instance.restore(restored);
  } catch (error) {
    // A restore the game cannot take is answered as unsupported, as before.
    if ((error as { code?: unknown } | null)?.code === 'save_unsupported') throw error;
    // The game refused this save, as an asynchronous restore that throws does (OGM #4302).
    machine?.restoreFailed();
    send('error', { code: 'save_restore_failed', message: String(error) }, envelope.id);
    return;
  }
  machine?.restored(restored);
  reply(restored);
}
