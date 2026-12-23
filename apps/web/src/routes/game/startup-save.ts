import type { GameManifest } from '@ogm/contracts/browser';
import { readAway, type AwaySnapshot } from './away-pause';

import { getOptionalSaves, getSave } from '../../features/editor/api';
import { saveSlotLoadable } from '../../features/editor/hud/saves';
import { pushToast } from '../../lib/notify/slice';
import { ApiError } from '../../lib/api/client';
import { assertImportedSaveCompatible, SAVE_CONFLICT, type PlayerSaves } from './player-saves';
import { snapshotRestoreOptions } from './play-snapshot';
import type { MountGameFrameOptions } from '../../features/editor/frame';

export type StartupSaveOptions = Pick<
  MountGameFrameOptions,
  | 'startupRestore'
  | 'onStartupRestoreSuccess'
  | 'onStartupRestoreError'
  | 'onStartupRestored'
  | 'resumeAfterStartup'
  | 'failStartupOnRestoreError'
  | 'restart'
>;

type StartupScope = {
  gameId: string;
  buildId: string;
  playerId: string;
  branch: string;
  unavailable: boolean;
  saves?: PlayerSaves;
};

/** Select one source before the new frame can start. */
export function selectStartupSave({
  scope,
  room,
  menu,
  awayHold,
  openMenu,
  reportError,
  recover,
  restorePlayer,
  restart = false,
  snapshotId,
  onSnapshotRestored,
}: {
  scope: StartupScope;
  room: { current: string | undefined };
  menu: { current: boolean };
  awayHold: { current: boolean };
  openMenu(): void;
  reportError(error: unknown): void;
  recover?: StartupSaveOptions;
  restorePlayer: boolean;
  restart?: boolean;
  snapshotId?: string;
  onSnapshotRestored(id: string): void;
}): StartupSaveOptions {
  if (recover) {
    return {
      ...recover,
      resumeAfterStartup: () => !awayHold.current && !menu.current && document.visibilityState !== 'hidden',
    };
  }
  const { gameId, buildId, playerId, branch, unavailable, saves } = scope;
  saves?.resetRecoverySession();
  if (restorePlayer) {
    if (unavailable) return unavailableSaveOptions(reportError);
    const away = readAway(gameId, buildId, playerId, { userId: playerId, branch });
    if (away) {
      awayHold.current = true;
      openMenu();
    }
    const options = saveOptions(gameId, room, menu, away, awayHold, reportError, saves, playerId);
    return restart ? { ...options, restart } : options;
  }
  return snapshotId === undefined
    ? {}
    : snapshotRestoreOptions(gameId, snapshotId, buildId, () => onSnapshotRestored(snapshotId));
}

/** Play can still start without saves if a branch cannot be safely identified. */
export function unavailableSaveOptions(onRestoreError?: (error: unknown) => void) {
  return {
    startupRestore: async (manifest: GameManifest) => {
      if (manifest.saves) throw new Error('save branch unavailable');
      return undefined;
    },
    onStartupRestoreError: (error: unknown) => {
      pushToast('Could not restore save; saving is off');
      onRestoreError?.(error);
    },
  };
}

export function saveOptions(
  gameId: string,
  room: { current: string | undefined },
  menu: { current: boolean },
  away?: AwaySnapshot,
  awayHold?: { current: boolean },
  onRestoreError?: (error: unknown) => void,
  playerSaves?: PlayerSaves,
  expectedUserId?: string,
) {
  return {
    startupRestore: async (manifest: GameManifest) => {
      if (!manifest.saves || room.current !== undefined) return undefined;
      playerSaves?.forManifest(manifest);
      const local = await playerSaves?.local('auto');
      if (away?.save && !manifest.importedSave) {
        if (local && JSON.stringify(local.save) === JSON.stringify(away.save))
          return room.current === undefined ? local.save : undefined;
        await playerSaves?.protectUnversioned('auto');
        return room.current === undefined ? away.save : undefined;
      }
      const useLocal = async () => {
        if (!local) return undefined;
        const schema = local.save.saveSchemaVersion;
        if (manifest.saveSchema !== undefined && schema !== manifest.saveSchema && schema !== manifest.migratesFrom)
          throw new Error('local save incompatible');
        await assertImportedSaveCompatible(local.save, manifest);
        if (local.state === 'conflict') pushToast(SAVE_CONFLICT);
        return room.current === undefined ? local.save : undefined;
      };
      if (local && local.state !== 'cached') return useLocal();
      const query =
        manifest.saveSchema === undefined
          ? undefined
          : {
              schema: manifest.saveSchema,
              ...(manifest.migratesFrom === undefined ? {} : { migratesFrom: manifest.migratesFrom }),
            };
      let result;
      try {
        result = playerSaves
          ? await playerSaves.cloudList(query)
          : await getOptionalSaves(gameId, query, expectedUserId);
      } catch (error) {
        if (!local || (error instanceof ApiError && error.status < 500)) throw error;
        return useLocal();
      }
      if (!result.available) throw new Error('saves unavailable');
      const slot = result.value.slots.find((candidate) => candidate.slotId === 'auto');
      if (!slot) {
        await playerSaves?.adoptEmpty('auto');
        return undefined;
      }
      if (!saveSlotLoadable(slot)) throw new Error('save incompatible');
      const save = playerSaves
        ? await playerSaves.read(gameId, 'auto')
        : await getSave(gameId, 'auto', undefined, expectedUserId);
      if (!playerSaves) await assertImportedSaveCompatible(save, manifest);
      return room.current === undefined ? save : undefined;
    },
    onStartupRestoreError: (error: unknown) => {
      pushToast('Could not restore save; saving is off');
      onRestoreError?.(error);
    },
    onStartupRestoreSuccess: async () => {
      if (room.current !== undefined) throw new Error('room changed during save restore');
      await playerSaves?.confirmRead('auto');
      if (room.current !== undefined) throw new Error('room changed during save restore');
    },
    resumeAfterStartup: () => !awayHold?.current && !menu.current && document.visibilityState !== 'hidden',
  };
}
