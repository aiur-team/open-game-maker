import { useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { isSaveBytes, type SaveData, type SaveSlot } from '@ogm/contracts/browser';
import type { SaveContext } from '../../features/editor/api';
import type { GameFrameController } from '../../features/editor/frame';
import { storeSaveWrite } from '../../features/editor/hud/saves';
import type { PlatformSaveApi, SaveAction } from './usePlatformSaves';
import { autoHead, listQuery } from './use-save-history';
import { frameSaveWrite } from './frame-save-write';
import { askForLostSaves } from './ask-lost-save';

type Options = {
  frame: GameFrameController;
  gameId: string;
  migratesFrom: number | undefined;
  onSavePersisted?: (save: SaveData<unknown>, restored?: boolean) => void;
  saveApi: PlatformSaveApi;
  saveSchema: number | undefined;
  saves: boolean;
  savesAvailable: boolean;
  saveWritesDisabled: boolean;
  /** A match's state must not be asked into the player's own save. */
  inRoom?: boolean;
  toast: (message: string) => void;
  manualRestoreFrame: RefObject<GameFrameController | undefined>;
  saveAction: RefObject<SaveAction | undefined>;
  saveContextRef: RefObject<SaveContext>;
  saveQueueRef: RefObject<Promise<unknown>>;
  slotsRef: RefObject<SaveSlot[] | undefined>;
  listGeneration: RefObject<number>;
  setSlots: Dispatch<SetStateAction<SaveSlot[] | undefined>>;
};

async function acceptsWrite(
  saveApi: PlatformSaveApi,
  payload: SaveData<unknown>,
  frame: GameFrameController,
  generation?: number,
) {
  await saveApi.waitForCheckpoint?.();
  const superseded = saveApi.isSuperseded?.(payload, frame);
  return (
    superseded !== true &&
    (superseded !== undefined || generation === undefined || generation === saveApi.writeGeneration?.())
  );
}

function supersededSave(error: unknown): boolean {
  return error instanceof Error && (error.message === 'save superseded' || error.message === 'save frame retired');
}

/**
 * Two saves wait for the player's choice. `PlayerSaves` says that once; an autosave does not repeat it as a failure.
 * A save the player asked for still says that it failed.
 */
function waitsForChoice(error: unknown): boolean {
  return error instanceof Error && error.message === 'save conflict';
}

type SlotList = Pick<
  Options,
  'gameId' | 'migratesFrom' | 'saveApi' | 'saveSchema' | 'toast' | 'slotsRef' | 'listGeneration' | 'setSlots'
>;

/** Says when a save is stored on this device. One that the cloud refused, too large or not valid, is, and still fails. */
async function sayWhenStored(storing: Promise<unknown>, stored: () => void): Promise<void> {
  try {
    await storing;
  } catch (error) {
    if (error instanceof Error && ['save quota', 'save invalid'].includes(error.message)) stored();
    throw error;
  }
  stored();
}

async function rereadSlots(list: SlotList, active: () => boolean): Promise<void> {
  const request = ++list.listGeneration.current;
  const result = await list.saveApi.list(list.gameId, listQuery(list.saveSchema, list.migratesFrom));
  if (!active() || request !== list.listGeneration.current) return;
  const nextSlots = result.available ? result.value.slots : undefined;
  list.slotsRef.current = nextSlots;
  list.setSlots(nextSlots);
  if (!result.available) list.toast('Saves unavailable');
}

/** Serialize automatic checkpoints against manual save and restore operations. */
export function useAutomaticSaveWrites({
  frame,
  gameId,
  migratesFrom,
  onSavePersisted,
  saveApi,
  saveSchema,
  saves,
  savesAvailable,
  saveWritesDisabled,
  inRoom,
  toast,
  manualRestoreFrame,
  saveAction,
  saveContextRef,
  saveQueueRef,
  slotsRef,
  listGeneration,
  setSlots,
}: Options): void {
  useEffect(() => {
    let active = true;
    saveApi.registerFrame?.(frame);
    const writes = (savesAvailable || (saves && saveApi.localFirst)) && !saveWritesDisabled;
    let lost: ReturnType<typeof askForLostSaves> | undefined;
    const receive = (payload: SaveData<unknown>) => {
      if (!active) return;
      if (
        manualRestoreFrame.current === frame &&
        isSaveBytes(payload.data) &&
        (payload as { reason?: unknown }).reason === 'migration'
      )
        return;
      const action = saveAction.current;
      const load = action?.kind === 'load' ? action : undefined;
      const autoCapture =
        action?.kind === 'write' && action.slotId === 'auto' && action.phase === 'capturing' ? action : undefined;
      // The restore transaction persists the bridge's migration response itself.
      if (load?.phase === 'restoring' && (payload as { reason?: unknown }).reason === 'migration') return;
      const context = saveContextRef.current;
      const generation = saveApi.writeGeneration?.();
      saveQueueRef.current = saveQueueRef.current
        .then(async () => {
          if (!(await acceptsWrite(saveApi, payload, frame, generation))) return;
          // A confirmed restore or a newer manual Auto save supersedes these queued snapshots.
          if (load?.phase === 'restarting' || load?.phase === 'restored' || autoCapture?.phase === 'persisted') return;
          const currentSlots = slotsRef.current ?? [];
          const currentHead = autoHead(currentSlots);
          const expectedHead = autoCapture?.expectedAutoHead;
          // An advanced head can include a manual write whose response was lost.
          if (expectedHead !== undefined && currentHead > expectedHead) return;
          try {
            const write = frameSaveWrite(saveApi, frame, generation);
            const storing = storeSaveWrite(gameId, 'auto', payload, currentSlots, write, context);
            await sayWhenStored(storing, () => onSavePersisted?.(payload));
            if (autoCapture && expectedHead !== undefined) {
              // Our own acknowledged checkpoint advances the head for the next queued checkpoint.
              autoCapture.expectedAutoHead = currentHead + 1;
            }
          } finally {
            // A write whose response was lost may still have landed: reread the heads either way.
            if (active) {
              const list = { gameId, migratesFrom, saveApi, saveSchema, toast, slotsRef, listGeneration, setSlots };
              await rereadSlots(list, () => active);
            }
          }
        })
        .catch((error: unknown) => {
          if (supersededSave(error) || (!autoCapture && waitsForChoice(error))) return;
          if (active)
            toast(error instanceof Error && error.message === 'save quota' ? 'Save storage is full' : 'Save failed');
        });
    };
    /* A save the player asked for is under way: that one brings the newest progress. */
    if (writes && !inRoom) lost = askForLostSaves(frame, (save) => void (saveAction.current || receive(save)));
    const stopSave = writes
      ? frame.onSaveWrite((payload) => {
          lost?.sawSave();
          receive(payload);
        })
      : () => undefined;
    return () => {
      active = false;
      lost?.stop();
      stopSave();
    };
  }, [
    frame,
    gameId,
    inRoom,
    migratesFrom,
    onSavePersisted,
    saveApi,
    saveSchema,
    saves,
    savesAvailable,
    saveWritesDisabled,
    toast,
  ]);
}
