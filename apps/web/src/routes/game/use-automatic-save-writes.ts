import { useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { isSaveBytes, type SaveData, type SaveSlot } from '@ogm/contracts/browser';
import type { SaveContext } from '../../features/editor/api';
import type { GameFrameController } from '../../features/editor/frame';
import { storeSaveWrite } from '../../features/editor/hud/saves';
import type { PlatformSaveApi, SaveAction } from './usePlatformSaves';
import { autoHead, listQuery } from './use-save-history';
import { frameSaveWrite } from './frame-save-write';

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

/** Two saves wait for the player's choice. `PlayerSaves` says that once; an autosave does not repeat it as a failure. */
function waitsForChoice(error: unknown): boolean {
  return error instanceof Error && error.message === 'save conflict';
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
    const stopSave =
      (savesAvailable || (saves && saveApi.localFirst)) && !saveWritesDisabled
        ? frame.onSaveWrite((payload) => {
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
                if (load?.phase === 'restarting' || load?.phase === 'restored' || autoCapture?.phase === 'persisted')
                  return;
                const currentSlots = slotsRef.current ?? [];
                const currentHead = autoHead(currentSlots);
                const expectedHead = autoCapture?.expectedAutoHead;
                // An advanced head can include a manual write whose response was lost.
                if (expectedHead !== undefined && currentHead > expectedHead) return;
                try {
                  const write = frameSaveWrite(saveApi, frame, generation);
                  await storeSaveWrite(gameId, 'auto', payload, currentSlots, write, context);
                  if (autoCapture && expectedHead !== undefined) {
                    // Our own acknowledged checkpoint advances the head for the next queued checkpoint.
                    autoCapture.expectedAutoHead = currentHead + 1;
                  }
                  onSavePersisted?.(payload);
                } finally {
                  // A write whose response was lost may still have landed: reread the heads either way.
                  if (active) {
                    const request = ++listGeneration.current;
                    const result = await saveApi.list(gameId, listQuery(saveSchema, migratesFrom));
                    if (active && request === listGeneration.current) {
                      const nextSlots = result.available ? result.value.slots : undefined;
                      slotsRef.current = nextSlots;
                      setSlots(nextSlots);
                      if (!result.available) toast('Saves unavailable');
                    }
                  }
                }
              })
              .catch((error: unknown) => {
                /* A save the player asked for still says that it failed. */
                if (supersededSave(error) || (!autoCapture && waitsForChoice(error))) return;
                if (active)
                  toast(
                    error instanceof Error && error.message === 'save quota' ? 'Save storage is full' : 'Save failed',
                  );
              });
          })
        : () => undefined;
    return () => {
      active = false;
      stopSave();
    };
  }, [
    frame,
    gameId,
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
