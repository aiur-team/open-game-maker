import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { SetURLSearchParams } from 'react-router';
import type { ArenaControls } from '../../features/editor/arena';
import type { RoomSession, RoomSessionSnapshot } from '../../features/room/session';
import { pushToast } from '../../lib/notify/slice';

/** Do not switch away from play until its final native checkpoint is durable. */
export function useSaveAwareMode(options: {
  mode: 'play' | 'edit';
  canCreate: boolean;
  canEdit: boolean;
  roomPeer: boolean;
  role: RoomSessionSnapshot['role'];
  phase: RoomSessionSnapshot['phase'] | undefined;
  session: RoomSession | undefined;
  arena: Pick<ArenaControls, 'active' | 'pending' | 'recoveryRequired' | 'close'>;
  checkpoint: () => Promise<boolean>;
  searchParams: URLSearchParams;
  setSearchParams: SetURLSearchParams;
  setMenuOpen: (open: boolean) => void;
  suppressMenuStart: RefObject<boolean>;
  scopePending: boolean;
  onPlay: () => void;
}): { requestMode: (next: 'play' | 'edit') => Promise<boolean>; requestRoomMode: (next: 'play' | 'edit') => void } {
  const {
    mode,
    canCreate,
    canEdit,
    roomPeer,
    role,
    phase,
    session,
    arena,
    checkpoint,
    searchParams,
    setSearchParams,
    setMenuOpen,
    suppressMenuStart,
    scopePending,
    onPlay,
  } = options;
  const { active, pending, recoveryRequired } = arena;
  const arenaRef = useRef(arena);
  arenaRef.current = arena;
  const pendingPlayMode = useRef(false);
  const pendingRoomPlay = useRef(false);

  // Only creators may follow a room into edit mode; otherwise the access redirect can loop (open-games #1528).
  const setMode = useCallback(
    (nextMode: 'play' | 'edit') => {
      if (mode === nextMode || (nextMode === 'edit' && !(canCreate && (canEdit || roomPeer)))) return;
      const next = new URLSearchParams(searchParams);
      next.set('mode', nextMode);
      setSearchParams(next, { replace: true });
    },
    [canCreate, canEdit, mode, roomPeer, searchParams, setSearchParams],
  );
  const requestMode = useCallback(
    async (next: 'play' | 'edit') => {
      if (role === 'peer' || (next === 'edit' && !canEdit)) return false;
      if (next === 'edit' && mode === 'play' && !(await checkpoint())) return false;
      if (next === 'play') {
        const current = arenaRef.current;
        if (current.recoveryRequired || current.pending > 0) return false;
        if (current.active) {
          pendingPlayMode.current = true;
          current.close();
          return false;
        }
        if (scopePending) {
          pushToast('Saves are still loading');
          return false;
        }
      } else pendingPlayMode.current = false;
      if (role === 'host') session?.send({ t: 'phase', to: next === 'play' ? 'playing' : 'editing' });
      if (next === 'play') onPlay();
      if (next === 'edit' && mode === 'play') {
        suppressMenuStart.current = true;
        setMenuOpen(false);
      }
      setMode(next);
      return true;
    },
    [canEdit, mode, checkpoint, session, role, scopePending, setMode, setMenuOpen, suppressMenuStart, onPlay],
  );
  const requestRoomMode = useCallback(
    (next: 'play' | 'edit') => {
      if (next === 'edit') {
        pendingRoomPlay.current = false;
        setMode('edit');
        return;
      }
      const current = arenaRef.current;
      if (current.active || current.pending > 0 || current.recoveryRequired) {
        pendingRoomPlay.current = true;
        if (current.active && !current.pending && !current.recoveryRequired) current.close();
        return;
      }
      setMode('play');
    },
    [setMode],
  );
  useEffect(() => {
    if (recoveryRequired && mode === 'play') setMode('edit');
  }, [recoveryRequired, mode, setMode]);
  useEffect(() => {
    if (!pendingPlayMode.current || active || pending > 0 || recoveryRequired) return;
    pendingPlayMode.current = false;
    void requestMode('play');
  }, [active, pending, recoveryRequired, requestMode]);
  useEffect(() => {
    if (!pendingRoomPlay.current || pending > 0 || recoveryRequired) return;
    if (active) {
      arenaRef.current.close();
      return;
    }
    pendingRoomPlay.current = false;
    if (phase === 'playing') setMode('play');
  }, [active, pending, recoveryRequired, phase, setMode]);
  return { requestMode, requestRoomMode };
}
