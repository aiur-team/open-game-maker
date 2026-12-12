import { useEffect, useMemo, useRef, useState } from 'react';

import type { SaveData, SaveListQuery, SaveSlot } from '@ogm/contracts/browser';

import {
  getOptionalSaves,
  getSave,
  putSave,
  type OptionalCapability,
  type SaveContext,
} from '../../features/editor/api';
import type { GameFrameController } from '../../features/editor/frame';
import { saveSlotLoadable, storeSaveWrite, type SaveSlotId, type SaveWrite } from '../../features/editor/hud/saves';

export type PlatformSaveApi = {
  list(gameId: string, query?: SaveListQuery): Promise<OptionalCapability<{ slots: SaveSlot[] }>>;
  read(gameId: string, slotId: SaveSlotId, revision?: number): Promise<SaveData<unknown>>;
  write: SaveWrite;
};

type PlatformSavesOptions = {
  frame: GameFrameController;
  gameId: string;
  saves: boolean;
  saveWritesDisabled: boolean;
  manualLoadDisabled: boolean;
  setCloseLocked?(locked: boolean): void;
  onSaveSnapshot?(save: SaveData<unknown>): void;
  onSavePersisted?(save: SaveData<unknown>): void;
  saveSchema?: number;
  migratesFrom?: number;
  historySlot?: SaveSlotId;
  saveContext: SaveContext;
  saveApi?: PlatformSaveApi;
  toast(message: string): void;
};

type LoadAction = { kind: 'load'; phase: 'reading' | 'restoring' | 'restored' };
type WriteAction = {
  kind: 'write';
  slotId: SaveSlotId;
  phase: 'capturing' | 'captured' | 'persisted';
  expectedAutoHead?: number;
};
type SaveAction = LoadAction | WriteAction;

/** The list request facts for the running build; without its schema the API compares each slot with its own head. */
function listQuery(saveSchema: number | undefined, migratesFrom: number | undefined): SaveListQuery | undefined {
  if (saveSchema === undefined) return undefined;
  return migratesFrom === undefined ? { schema: saveSchema } : { schema: saveSchema, migratesFrom };
}

function autoHead(slots: readonly SaveSlot[] | undefined): number {
  return slots?.find((slot) => slot.slotId === 'auto')?.headRevision ?? 0;
}

export function usePlatformSaves({
  frame,
  gameId,
  saves,
  saveWritesDisabled,
  manualLoadDisabled,
  setCloseLocked,
  onSaveSnapshot,
  onSavePersisted,
  saveSchema,
  migratesFrom,
  historySlot,
  saveContext,
  saveApi: providedSaveApi,
  toast,
}: PlatformSavesOptions) {
  const { expectedUserId } = saveContext;
  const saveApi = useMemo<PlatformSaveApi>(
    () =>
      providedSaveApi ?? {
        list: (id, query) => getOptionalSaves(id, query, expectedUserId),
        read: (id, slot, revision) => getSave(id, slot, revision, expectedUserId),
        write: putSave,
      },
    [expectedUserId, providedSaveApi],
  );
  const [slots, setSlots] = useState<SaveSlot[]>();
  const [history, setHistory] = useState<{ scope: string; thumbnails: ReadonlyMap<number, string> }>();
  const detail = slots?.find((slot) => slot.slotId === historySlot);
  const historyHead = detail?.earlierRevisions?.some(saveSlotLoadable) ? detail.headRevision : undefined;
  const historyScope = JSON.stringify([expectedUserId, gameId, historySlot, historyHead, saveSchema, migratesFrom]);
  const savesAvailable = slots !== undefined;
  const [saveBusy, setSaveBusy] = useState(false);
  const saveAction = useRef<SaveAction | undefined>(undefined);
  const slotsRef = useRef(slots);
  const saveContextRef = useRef(saveContext);
  const saveQueueRef = useRef(Promise.resolve());
  slotsRef.current = slots;
  saveContextRef.current = saveContext;

  useEffect(() => {
    if (!saves) {
      setSlots(undefined);
      return;
    }
    let active = true;
    void saveApi
      .list(gameId, listQuery(saveSchema, migratesFrom))
      .then((result) => {
        if (!active) return;
        setSlots(result.available ? result.value.slots : undefined);
      })
      .catch(() => {
        if (active) toast('Saves unavailable');
      });
    return () => {
      active = false;
    };
  }, [gameId, migratesFrom, saveApi, saveSchema, saves, toast]);

  useEffect(() => {
    if (!saves || historySlot === undefined || historyHead === undefined) return;
    let active = true;
    void saveApi
      .list(gameId, { ...listQuery(saveSchema, migratesFrom), historyFor: historySlot })
      .then((result) => {
        if (!active || !result.available) return;
        const current = result.value.slots.find(
          (slot) => slot.slotId === historySlot && slot.headRevision === historyHead,
        );
        if (!current) return;
        const thumbnails = new Map<number, string>();
        for (const revision of current.earlierRevisions ?? []) {
          if (revision.thumbnail && saveSlotLoadable(revision)) thumbnails.set(revision.revision, revision.thumbnail);
        }
        setHistory({ scope: historyScope, thumbnails });
      })
      .catch(() => {
        // Preview availability cannot prevent reading or loading the existing saved revision.
      });
    return () => {
      active = false;
    };
  }, [gameId, historyHead, historyScope, historySlot, migratesFrom, saveApi, saveSchema, saves]);

  useEffect(() => {
    let active = true;
    const stopSave =
      savesAvailable && !saveWritesDisabled
        ? frame.onSaveWrite((payload) => {
            const action = saveAction.current;
            const load =
              action?.kind === 'load' && (action.phase === 'reading' || action.phase === 'restoring')
                ? action
                : undefined;
            const autoCapture =
              action?.kind === 'write' && action.slotId === 'auto' && action.phase === 'capturing' ? action : undefined;
            // The restore transaction persists the bridge's migration response itself.
            if (load?.phase === 'restoring' && (payload as { reason?: unknown }).reason === 'migration') return;
            const context = saveContextRef.current;
            saveQueueRef.current = saveQueueRef.current
              .then(async () => {
                // A confirmed restore or a newer manual Auto save supersedes these queued snapshots.
                if (load?.phase === 'restored' || autoCapture?.phase === 'persisted') return;
                const currentSlots = slotsRef.current ?? [];
                const currentHead = autoHead(currentSlots);
                const expectedHead = autoCapture?.expectedAutoHead;
                // An advanced head can include a manual write whose response was lost.
                if (expectedHead !== undefined && currentHead > expectedHead) return;
                try {
                  await storeSaveWrite(gameId, 'auto', payload, currentSlots, saveApi.write, context);
                  if (autoCapture && expectedHead !== undefined) {
                    // Our own acknowledged checkpoint advances the head for the next queued checkpoint.
                    autoCapture.expectedAutoHead = currentHead + 1;
                  }
                  onSavePersisted?.(payload);
                } finally {
                  // A write whose response was lost may still have landed: reread the heads either way.
                  const result = await saveApi.list(gameId, listQuery(saveSchema, migratesFrom));
                  if (active) {
                    const nextSlots = result.available ? result.value.slots : undefined;
                    slotsRef.current = nextSlots;
                    setSlots(nextSlots);
                    if (!result.available) toast('Saves unavailable');
                  }
                }
              })
              .catch(() => toast('Save failed'));
          })
        : () => undefined;
    return () => {
      active = false;
      stopSave();
    };
  }, [frame, gameId, migratesFrom, onSavePersisted, saveApi, saveSchema, savesAvailable, saveWritesDisabled, toast]);

  const runSaveAction = async (action: SaveAction, perform: () => Promise<void>) => {
    if (saveAction.current) return;
    saveAction.current = action;
    setCloseLocked?.(true);
    setSaveBusy(true);
    const transaction = saveQueueRef.current.then(perform).finally(async () => {
      // An uncertain write may have landed. Refresh before the next queued save uses these heads.
      try {
        const result = await saveApi.list(gameId, listQuery(saveSchema, migratesFrom));
        const nextSlots = result.available ? result.value.slots : undefined;
        slotsRef.current = nextSlots;
        setSlots(nextSlots);
        if (!result.available) toast('Saves unavailable');
      } catch {
        toast('Saves unavailable');
      }
    });
    saveQueueRef.current = transaction.catch(() => undefined);
    try {
      await transaction;
    } catch {
      if (action.kind === 'write') toast('Save failed');
      else if (action.phase === 'restored') toast('Game restored, but Auto save could not be confirmed');
      else toast('Load failed');
      return;
    } finally {
      saveAction.current = undefined;
      setCloseLocked?.(false);
      setSaveBusy(false);
    }
    if (action.kind === 'write') toast('Saved');
    return true;
  };

  const load = async (id: SaveSlotId, revision: number) => {
    if (manualLoadDisabled) return;
    const slot = slots?.find((candidate) => candidate.slotId === id);
    if (!slot) return;
    const source =
      revision === slot.headRevision ? slot : slot.earlierRevisions?.find((item) => item.revision === revision);
    if (!saveSlotLoadable(source)) return;
    const context = saveContextRef.current;
    const action: LoadAction = { kind: 'load', phase: 'reading' };
    return runSaveAction(action, async () => {
      const saved = await saveApi.read(gameId, id, revision);
      action.phase = 'restoring';
      const restored = await frame.restoreSave(saved);
      action.phase = 'restored';
      onSaveSnapshot?.(restored);
      const migrated = restored.saveSchemaVersion !== saved.saveSchemaVersion;
      const payload = migrated ? { ...restored, reason: 'migration' } : restored;
      // Revision numbers are local to each slot. Pin the raw source only for a migration within Auto.
      const writeContext = migrated && id === 'auto' ? { ...context, migratedFromRevision: revision } : context;
      const latest = await saveApi.list(gameId, listQuery(saveSchema, migratesFrom));
      if (!latest.available) throw new Error('saves unavailable');
      await storeSaveWrite(gameId, 'auto', payload, latest.value.slots, saveApi.write, writeContext);
      onSavePersisted?.(restored);
      frame.confirmSaveRecovery();
    });
  };

  const save = (id: SaveSlotId) => {
    const capture = frame.captureSave;
    if (saveWritesDisabled || !capture || !slots) return;
    const context = saveContextRef.current;
    const action: WriteAction = { kind: 'write', slotId: id, phase: 'capturing' };
    void runSaveAction(action, async () => {
      const captured = await (id === 'auto' ? capture({ forAutoSave: true }) : capture());
      action.phase = 'captured';
      if (id === 'auto') onSaveSnapshot?.(captured);
      const snapshot = { ...captured, reason: 'manual' };
      // A manual slot must still have the head the player chose. Auto may advance in our own queue.
      const currentSlots = id === 'auto' ? (slotsRef.current ?? []) : slots;
      if (id === 'auto') action.expectedAutoHead = autoHead(currentSlots);
      await storeSaveWrite(gameId, id, snapshot, currentSlots, saveApi.write, context);
      action.phase = 'persisted';
      if (id === 'auto') onSavePersisted?.(snapshot);
    });
  };

  return {
    slots,
    historyThumbnails: history?.scope === historyScope ? history.thumbnails : undefined,
    busy: saveBusy,
    load,
    save,
  };
}
