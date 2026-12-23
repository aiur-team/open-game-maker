import type { GameManifest } from '@ogm/contracts/browser';
import { readAway, type AwaySnapshot } from './away-pause';
import { comeBackOf, comeBackSave } from './come-back';
import { clearAway, storageKey } from './away-storage';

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
  openMenu(open?: boolean): void;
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
      openMenu(true);
    }
    /* Drop the away pause: a game that names its run decides from the save it gets whether it was in play. */
    const releaseAway = () => {
      clearAway(storageKey(gameId, playerId));
      awayHold.current = menu.current = false;
      openMenu(false);
    };
    const options = saveOptions(gameId, room, menu, away, awayHold, reportError, saves, playerId, releaseAway);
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
  releaseAway?: () => void,
) {
  return {
    startupRestore: async (manifest: GameManifest) => {
      // OGM's coming-back rule (core 3985): a game that names its run never opens paused from the host's away note;
      // it gets its run only while that is recent, and pauses itself when the run it restores is still going.
      if (away && comeBackOf(manifest) && document.visibilityState !== 'hidden') releaseAway?.();
      if (!manifest.saves || room.current !== undefined) return undefined;
      playerSaves?.forManifest(manifest);
      const local = await playerSaves?.local('auto');
      if (away?.save && !manifest.importedSave) {
        const save = comeBackSave(manifest, away.save, away.at ?? Date.now());
        if (local && JSON.stringify(local.save) === JSON.stringify(away.save))
          return room.current === undefined ? comeBackSave(manifest, local.save, away.at ?? Date.now()) : undefined;
        await playerSaves?.protectUnversioned('auto');
        return room.current === undefined ? save : undefined;
      }
      const useLocal = async () => {
        if (!local) return undefined;
        const schema = local.save.saveSchemaVersion;
        if (manifest.saveSchema !== undefined && schema !== manifest.saveSchema && schema !== manifest.migratesFrom)
          throw new Error('local save incompatible');
        await assertImportedSaveCompatible(local.save, manifest);
        if (local.state === 'conflict') pushToast(SAVE_CONFLICT);
        return room.current === undefined ? comeBackSave(manifest, local.save, away?.at) : undefined;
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
      const savedAt = slot.savedAt === undefined ? undefined : Date.parse(slot.savedAt);
      return room.current === undefined ? comeBackSave(manifest, save, savedAt) : undefined;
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
