import { isSaveBytes, type SaveData, type SaveListQuery } from '@ogm/contracts/browser';

import type { SaveContext } from '../../features/editor/api';
import { storeSaveWrite, type SaveSlotId, type SaveWrite } from '../../features/editor/hud/saves';
import type { GameFrameController } from '../../features/editor/frame';
import type { PlatformSaveApi, SaveAction } from './usePlatformSaves';

export function reportSaveActionError(
  action: SaveAction,
  frame: GameFrameController,
  toast: (message: string) => void,
) {
  if (action.kind === 'write') toast('Save failed');
  else if (action.phase === 'restored') {
    frame.disableSaving?.();
    toast('Game restored, but Auto save could not be confirmed');
  } else {
    if (action.phase === 'restoring') frame.disableSaving?.();
    toast(action.phase === 'restoring' ? 'Load failed; saving is off' : 'Load failed');
  }
}

export function saveSlotRestorer({
  frame,
  gameId,
  saveApi,
  writeSave,
  query,
  onSaveSnapshot,
  onSavePersisted,
}: {
  frame: GameFrameController;
  gameId: string;
  saveApi: PlatformSaveApi;
  writeSave: SaveWrite;
  query?: SaveListQuery;
  onSaveSnapshot?(save: SaveData<unknown>): void;
  onSavePersisted?(save: SaveData<unknown>, restored?: boolean): void;
}) {
  return async (
    saved: SaveData<unknown>,
    restored: SaveData<unknown>,
    id: SaveSlotId,
    revision: number,
    headRevision: number,
    context: SaveContext,
  ) => {
    await saveApi.confirmRead?.(id);
    onSaveSnapshot?.(restored);
    const migrated = restored.saveSchemaVersion !== saved.saveSchemaVersion;
    const payload = migrated ? { ...restored, reason: 'migration' } : restored;
    // Revision numbers are local to each slot. Pin the raw source only for a migration within Auto.
    const writeContext = migrated && id === 'auto' ? { ...context, migratedFromRevision: revision } : context;
    const latest = await saveApi.list(gameId, query);
    if (!latest.available) throw new Error('saves unavailable');
    const autoPayload =
      migrated && id !== 'auto' && isSaveBytes(restored.data) ? { ...restored, reason: 'checkpoint' } : payload;
    await storeSaveWrite(gameId, 'auto', autoPayload, latest.value.slots, writeSave, writeContext);
    if (migrated && id !== 'auto' && revision === headRevision)
      await storeSaveWrite(gameId, id, payload, latest.value.slots, writeSave, {
        ...context,
        migratedFromRevision: revision,
      });
    onSavePersisted?.(restored, true);
    frame.confirmSaveRecovery();
  };
}
