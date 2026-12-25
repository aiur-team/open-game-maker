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
import { autoHead, listQuery, useSaveHistory } from './use-save-history';
import { useAutomaticSaveWrites } from './use-automatic-save-writes';
import type { SaveWriteOrdering } from './player-saves';
import { frameSaveWrite } from './frame-save-write';
import type { SaveRecoveryApi, SaveRecoverySource } from './save-recovery';
import { reportSaveActionError, saveSlotRestorer } from './restore-platform-slot';

export type PlatformSaveApi = Partial<SaveWriteOrdering> & {
  localFirst?: boolean;
  recovery?: SaveRecoveryApi;
  confirmRead?(slotId: SaveSlotId): Promise<void>;
  list(gameId: string, query?: SaveListQuery): Promise<OptionalCapability<{ slots: SaveSlot[] }>>;
  read(gameId: string, slotId: SaveSlotId, revision?: number): Promise<SaveData<unknown>>;
  write: SaveWrite;
};
type PlatformSavesOptions = {
  frame: GameFrameController;
  gameId: string;
  saves: boolean;
  saveWritesDisabled: boolean;
  inRoom?: boolean;
  manualLoadDisabled: boolean;
  setCloseLocked?(locked: boolean): void;
  onSaveSnapshot?(save: SaveData<unknown>): void;
  onSavePersisted?(save: SaveData<unknown>, restored?: boolean): void;
  saveSchema?: number;
  migratesFrom?: number;
  historySlot?: SaveSlotId;
  saveContext: SaveContext;
  saveApi?: PlatformSaveApi;
  restartForSave?(save: SaveData<unknown>, confirm: () => Promise<void>): Promise<void>;
  toast(message: string): void;
};

export type LoadAction = { kind: 'load'; phase: 'reading' | 'restoring' | 'restarting' | 'restored' };
export type WriteAction = {
  kind: 'write';
  slotId: SaveSlotId;
  phase: 'capturing' | 'captured' | 'persisted';
  expectedAutoHead?: number;
};
export type SaveAction = LoadAction | WriteAction;

export function usePlatformSaves({
  frame,
  gameId,
  saves,
  saveWritesDisabled,
  inRoom,
  manualLoadDisabled,
  setCloseLocked,
  onSaveSnapshot,
  onSavePersisted,
  saveSchema,
  migratesFrom,
  historySlot,
  saveContext,
  saveApi: providedSaveApi,
  restartForSave,
  toast,
}: PlatformSavesOptions) {
  const { expectedUserId } = saveContext;
  const query = listQuery(saveSchema, migratesFrom);
  const saveApi = useMemo<PlatformSaveApi>(
    () =>
      providedSaveApi ?? {
        list: (id, query) => getOptionalSaves(id, query, expectedUserId),
        read: (id, slot, revision) => getSave(id, slot, revision, expectedUserId),
        write: putSave,
      },
    [expectedUserId, providedSaveApi],
  );
  const writeSave = frameSaveWrite(saveApi, frame);
  const [slots, setSlots] = useState<SaveSlot[]>();
  const historyThumbnails = useSaveHistory({
    slots,
    historySlot,
    expectedUserId,
    gameId,
    saveSchema,
    migratesFrom,
    saves,
    saveApi,
  });
  const savesAvailable = slots !== undefined;
  const [saveBusy, setSaveBusy] = useState(false);
  const saveAction = useRef<SaveAction | undefined>(undefined);
  const slotsRef = useRef(slots);
  const saveContextRef = useRef(saveContext);
  const saveQueueRef = useRef(Promise.resolve());
  const listGeneration = useRef(0);
  const manualRestoreFrame = useRef<GameFrameController | undefined>(undefined);
  slotsRef.current = slots;
  saveContextRef.current = saveContext;
  useEffect(() => {
    if (!saves) {
      setSlots(undefined);
      return;
    }
    let active = true;
    const request = ++listGeneration.current;
    void saveApi
      .list(gameId, listQuery(saveSchema, migratesFrom))
      .then((result) => {
        if (!active || request !== listGeneration.current) return;
        setSlots(result.available ? result.value.slots : undefined);
      })
      .catch(() => {
        if (active && request === listGeneration.current) toast('Saves unavailable');
      });
    return () => {
      active = false;
    };
  }, [gameId, migratesFrom, saveApi, saveSchema, saves, toast]);

  useAutomaticSaveWrites({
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
  });

  const runSaveAction = async (action: SaveAction, perform: () => Promise<void>, refresh = true) => {
    if (saveAction.current) return;
    saveAction.current = action;
    setCloseLocked?.(true);
    setSaveBusy(true);
    const transaction = saveQueueRef.current.then(perform).finally(async () => {
      if (!refresh) return;
      // An uncertain write may have landed. Refresh before the next queued save uses these heads.
      try {
        const result = await saveApi.list(gameId, query);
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
      reportSaveActionError(action, frame, toast);
      return;
    } finally {
      saveAction.current = undefined;
      setCloseLocked?.(false);
      setSaveBusy(false);
    }
    if (action.kind === 'write') toast('Saved');
    return true;
  };

  const restoreCopy = (source: SaveRecoverySource) => {
    const recovery = saves ? saveApi.recovery : undefined;
    if (!recovery || manualLoadDisabled || !restartForSave) return;
    const action: LoadAction = { kind: 'load', phase: 'reading' };
    return runSaveAction(
      action,
      async () => {
        const saved = await recovery.read(source);
        action.phase = 'restarting';
        await restartForSave(saved, async () => {
          if (source.kind === 'cloud') await recovery.confirmCloud(saved, source.revision);
          else await recovery.confirmLocal(saved, source.key);
          action.phase = 'restored';
        });
      },
      false,
    );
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
      manualRestoreFrame.current = frame;
      const restored = await frame.restoreSave(saved);
      action.phase = 'restored';
      const persist = saveSlotRestorer({ frame, gameId, saveApi, writeSave, query, onSaveSnapshot, onSavePersisted });
      await persist(saved, restored, id, revision, slot.headRevision, context);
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
      await storeSaveWrite(gameId, id, snapshot, currentSlots, writeSave, context);
      action.phase = 'persisted';
      if (id === 'auto') onSavePersisted?.(snapshot);
    });
  };

  return { slots, historyThumbnails, busy: saveBusy, load, restoreCopy, save };
}
