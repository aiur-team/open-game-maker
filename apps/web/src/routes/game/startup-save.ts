import type { GameManifest, SaveData } from '@ogm/contracts/browser';
import { readAway, type AwaySnapshot } from './away-pause';
import { comeBackOf, comeBackSave } from './come-back';
import { clearAway, leaveAgain, rememberStored, scopedAway, storageKey, wentOnFrom, writeAway } from './away-storage';

import { UnreadableSave } from '../../features/editor/save-api';
import { askToast, pushToast } from '../../lib/notify/slice';
import { assertImportedSaveCompatible, SAVE_CONFLICT, type PlayerSaves } from './player-saves';
import { snapshotRestoreOptions } from './play-snapshot';
import { SaveNotFetched } from './save-read';
import { fetchStoredSave, listEarly } from './stored-save';
import type { GameFrameController, MountGameFrameOptions } from '../../features/editor/frame';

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

/** Said at once when a save arrives but cannot be opened. Saving waits for the player's choice. */
export const UNREADABLE_SAVE = 'Your save could not be opened';
/** Said when the line did not bring the stored save. Saving waits for the player's choice. */
export const UNFETCHED_SAVE = 'Your save did not load';
const startingOver = new WeakSet<PlayerSaves>();
let closeNotice: (() => void) | undefined;
let remountGame: (() => void) | undefined;
let runningFrame: (() => GameFrameController | undefined) | undefined;

/** The game screen lends how it opens its game again while it shows one. The notice is about that game: it leaves with it. */
export function lendRemount(remount: () => void, frame?: () => GameFrameController | undefined): () => void {
  remountGame = remount;
  runningFrame = frame;
  return () => {
    if (remountGame === remount) remountGame = undefined;
    closeNotice?.();
  };
}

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
  closeNotice?.();
  // Start over applies to the very next start only, whatever that start opens.
  const startOver = scope.saves !== undefined && startingOver.delete(scope.saves);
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
    if (away && away.inPlay !== false) {
      awayHold.current = true;
      openMenu(true);
    }
    /* Drop the away pause: a game that names its run decides from the save it gets whether it was in play. */
    const releaseAway = (keep = false) => {
      const key = storageKey(gameId, playerId);
      // Until the game has stored a save of its own, a second reload needs the run again, as old as it is.
      if (keep && away) writeAway(key, { ...scopedAway(buildId, away.save, playerId, branch), at: away.at });
      else clearAway(key);
      awayHold.current = menu.current = false;
      openMenu(false);
    };
    const options = saveOptions(
      gameId,
      room,
      menu,
      away,
      awayHold,
      reportError,
      saves,
      playerId,
      releaseAway,
      startOver,
    );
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
  releaseAway?: (keep?: boolean) => void,
  startOver = false,
) {
  const early = playerSaves && !startOver && !away?.save ? listEarly(playerSaves) : undefined;
  const key = storageKey(gameId, expectedUserId);
  /** The stored save this start goes on from, known once the game took it. */
  let goesOnFrom: SaveData<unknown> | undefined;
  let follows = false;
  /** A game that names its run pauses by itself; any other needs the note again when its run comes late (#5337). */
  let leftInPlay = false;
  return {
    startupRestore: async (manifest: GameManifest) => {
      leftInPlay = away !== undefined && away.inPlay !== false && !comeBackOf(manifest);
      // OGM's coming-back rule (core 3985): a game that names its run never opens paused from the host's away note;
      // it gets its run only while that is recent, and pauses itself when the run it restores is still going.
      if (away && comeBackOf(manifest) && document.visibilityState !== 'hidden') {
        const solo = manifest.saves && !manifest.importedSave && room.current === undefined && !startOver;
        // Only a run that is still recent: one that is over must not come back with a later reload.
        releaseAway?.(
          solo && !!away.save && away.at !== undefined && comeBackSave(manifest, away.save, away.at) === away.save,
        );
      }
      if (!manifest.saves || room.current !== undefined) return undefined;
      playerSaves?.forManifest(manifest);
      if (startOver) return undefined;
      const local = await playerSaves?.local('auto');
      if (away?.save && !manifest.importedSave) {
        const save = comeBackSave(manifest, away.save, away.at ?? Date.now());
        if (local && JSON.stringify(local.save) === JSON.stringify(away.save)) {
          goesOnFrom = local.save;
          return room.current === undefined ? comeBackSave(manifest, local.save, away.at ?? Date.now()) : undefined;
        }
        // The run that went on from the stored save is newer than it, not another one the player must choose between.
        if (local && local.state !== 'conflict' && wentOnFrom(away, local.save)) {
          goesOnFrom = local.save;
          follows = true;
        } else await playerSaves?.protectUnversioned('auto');
        return room.current === undefined ? save : undefined;
      }
      const useLocal = async () => {
        if (!local) return undefined;
        const schema = local.save.saveSchemaVersion;
        if (manifest.saveSchema !== undefined && schema !== manifest.saveSchema && schema !== manifest.migratesFrom)
          throw new Error('local save incompatible');
        await assertImportedSaveCompatible(local.save, manifest);
        if (local.state === 'conflict') pushToast(SAVE_CONFLICT);
        goesOnFrom = local.save;
        return room.current === undefined ? comeBackSave(manifest, local.save, away?.at) : undefined;
      };
      if (local && local.state !== 'cached') return useLocal();
      let stored;
      try {
        stored = await fetchStoredSave({ gameId, manifest, playerSaves, expectedUserId, early, hasCopy: !!local });
      } catch (error) {
        if (local && error instanceof SaveNotFetched) return useLocal();
        throw error;
      }
      if (!stored) return undefined;
      goesOnFrom = stored.save;
      return room.current === undefined ? comeBackSave(manifest, stored.save, stored.savedAt) : undefined;
    },
    onStartupRestoreError: (error: unknown) => {
      const unreadable = unreadableSave(error);
      // A network fault is not an unreadable save: the save may be fine, so it is another question.
      if (unreadable && playerSaves && remountGame) askAboutUnreadable(playerSaves, remountGame, unreadable.revision);
      else if (error instanceof SaveNotFetched && playerSaves && remountGame)
        askAboutUnfetched(playerSaves, remountGame, room, () => {
          // A match has its own rules, and its game never reads the note.
          if (leftInPlay && room.current === undefined) leaveAgain(key, away!);
        });
      else pushToast('Could not restore save; saving is off');
      // The game's own words may quote the save: report only why.
      onRestoreError?.(unreadable ?? (error instanceof SaveNotFetched ? error.cause : error));
    },
    onStartupRestoreSuccess: async () => {
      if (room.current !== undefined) throw new Error('room changed during save restore');
      try {
        await playerSaves?.confirmRead('auto');
      } catch (error) {
        // Another tab stored a save meanwhile: then the player chooses between the two.
        if (!follows) throw error;
        goesOnFrom = undefined;
        await playerSaves?.protectUnversioned('auto');
      }
      if (room.current !== undefined) throw new Error('room changed during save restore');
      rememberStored(key, goesOnFrom);
    },
    resumeAfterStartup: () => !awayHold?.current && !menu.current && document.visibilityState !== 'hidden',
  };
}

/** The save arrived and did not decode, or the game threw restoring it (the host marks the game's refusal). */
function unreadableSave(error: unknown): UnreadableSave | undefined {
  if (error instanceof UnreadableSave) return error;
  const { code } = (error ?? {}) as { code?: unknown };
  return code === 'save_restore_failed' ? new UnreadableSave('restore-threw') : undefined;
}

/** Saving stays off until the player picks: try the same save again, or start over with it kept aside. */
function askAboutUnreadable(saves: PlayerSaves, remount: () => void, revision?: number): void {
  closeNotice?.();
  closeNotice = askToast(UNREADABLE_SAVE, [
    { label: 'Try again', choose: remount },
    {
      label: 'Start over',
      choose: () =>
        void saves.keepUnreadable(revision).then(
          () => {
            startingOver.add(saves);
            remount();
          },
          () => askAboutUnreadable(saves, remount, revision),
        ),
    },
  ]);
}

/** Saving stays off until the player picks: fetch the save again, or play on without it. */
function askAboutUnfetched(
  saves: PlayerSaves,
  remount: () => void,
  room: { current: string | undefined },
  rememberLeft: () => void,
): void {
  closeNotice?.();
  const tryAgain = () => {
    rememberLeft();
    remount();
  };
  closeNotice = askToast(UNFETCHED_SAVE, [
    { label: 'Try again', choose: tryAgain },
    {
      label: 'Play without it',
      choose: () =>
        void saves.protectUnversioned('auto').then(
          () => saveFromHere(saves, room),
          () => askAboutUnfetched(saves, remount, room, rememberLeft),
        ),
    },
  ]);
}

/**
 * Turns saving on in the running game. Its saves name no stored version: where one exists the server refuses them, both
 * stay, and the player chooses under Saves. The game counts what it sent before the answer as saved, so ask for it.
 */
function saveFromHere(saves: PlayerSaves, room: { current: string | undefined }): void {
  const frame = runningFrame?.();
  if (!frame) return;
  frame.confirmSaveRecovery();
  /* As in ask-lost-save: a match is not the player's own progress, and an imported game saves by itself. */
  if (room.current !== undefined || frame.state().manifest?.importedSave) return;
  void frame
    .captureSave?.()
    .then((save) => saves.checkpoint(save, { frame }))
    .catch(() => undefined);
}
