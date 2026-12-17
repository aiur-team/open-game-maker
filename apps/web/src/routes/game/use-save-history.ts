import { useEffect, useState } from 'react';
import type { SaveListQuery, SaveSlot } from '@ogm/contracts/browser';
import { saveSlotLoadable, type SaveSlotId } from '../../features/editor/hud/saves';
import type { PlatformSaveApi } from './usePlatformSaves';

/** The list request facts for the running build; without its schema the API compares each slot with its own head. */
export function listQuery(saveSchema: number | undefined, migratesFrom: number | undefined): SaveListQuery | undefined {
  if (saveSchema === undefined) return undefined;
  return migratesFrom === undefined ? { schema: saveSchema } : { schema: saveSchema, migratesFrom };
}

export function autoHead(slots: readonly SaveSlot[] | undefined): number {
  return slots?.find((slot) => slot.slotId === 'auto')?.headRevision ?? 0;
}

type Options = {
  slots: SaveSlot[] | undefined;
  historySlot: SaveSlotId | undefined;
  expectedUserId: string | undefined;
  gameId: string;
  saveSchema: number | undefined;
  migratesFrom: number | undefined;
  saves: boolean;
  saveApi: PlatformSaveApi;
};

/** Request previews only for the currently selected, still-current slot history. */
export function useSaveHistory({
  slots,
  historySlot,
  expectedUserId,
  gameId,
  saveSchema,
  migratesFrom,
  saves,
  saveApi,
}: Options) {
  const [history, setHistory] = useState<{ scope: string; thumbnails: ReadonlyMap<number, string> }>();
  const detail = slots?.find((slot) => slot.slotId === historySlot);
  const historyHead = detail?.earlierRevisions?.some(saveSlotLoadable) ? detail.headRevision : undefined;
  const historyScope = JSON.stringify([expectedUserId, gameId, historySlot, historyHead, saveSchema, migratesFrom]);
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

  return history?.scope === historyScope ? history.thumbnails : undefined;
}
