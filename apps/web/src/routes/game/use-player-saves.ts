import { useEffect, useMemo, useRef } from 'react';

import { NO_BUILD_ID } from '../../features/editor/api';
import { pushToast } from '../../lib/notify/slice';
import { PlayerSaves } from './player-saves';

export function usePlayerSaves(options: {
  userId: string | undefined;
  gameId: string;
  branch: string | undefined;
  buildId: string | undefined;
  mode: 'play' | 'edit';
  wantsEdit: boolean;
  roomId?: string;
  isSlice: boolean;
  snapshotId: string | undefined;
  scenario: string | null;
}): PlayerSaves | undefined {
  const { userId, gameId, branch, buildId, mode, wantsEdit, roomId, isSlice, snapshotId, scenario } = options;
  const solo = roomId === undefined;
  const saves = useMemo(
    () =>
      userId && branch && buildId && buildId !== NO_BUILD_ID
        ? new PlayerSaves({ userId, gameId, branch, buildId })
        : undefined,
    [userId, gameId, branch, buildId],
  );
  const current = useRef(saves);
  const generation = useRef(0);
  current.current = saves;
  useEffect(() => {
    const token = ++generation.current;
    return () =>
      queueMicrotask(() => {
        if (generation.current === token || current.current !== saves) saves?.dispose();
      });
  }, [saves]);
  useEffect(() => {
    if (!saves || mode !== 'play' || wantsEdit || !solo || isSlice || snapshotId || scenario) return;
    void saves.start().catch(() => pushToast('Saves unavailable'));
    return () => saves.suspend();
  }, [saves, mode, wantsEdit, solo, isSlice, snapshotId, scenario]);
  return saves;
}
