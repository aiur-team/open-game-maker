import { useEffect } from 'react';

/** The games list holds its entry transition until access is decided and the screen has something to show. */
export function useEntryHold({
  holdingList,
  onEntryReady,
  accessFailed,
  accessPending,
  canEdit,
  roomPeer,
  shown,
}: {
  holdingList: boolean;
  onEntryReady?: (result: 'ready' | 'denied') => void;
  accessFailed: boolean;
  accessPending: boolean;
  canEdit: boolean;
  roomPeer: boolean;
  /** The editor shows its game, a settled no-build stage or the coming-soon state, or the game failed to load. */
  shown: boolean;
}) {
  useEffect(() => {
    if (!holdingList) return;
    if (accessFailed) onEntryReady?.('ready');
    else if (!accessPending && !canEdit && !roomPeer) onEntryReady?.('denied');
    else if (shown) onEntryReady?.('ready');
  }, [holdingList, onEntryReady, accessFailed, accessPending, canEdit, roomPeer, shown]);
}
