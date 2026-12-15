import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { ArenaControls } from '../../features/editor/arena';
import type { RoomSession, RoomSessionSnapshot } from '../../features/room/session';
import { pushToast } from '../../lib/notify/slice';

type SaveAwareModeOptions = {
  mode: 'play' | 'edit';
  canEdit: boolean;
  openingScene: boolean;
  role: RoomSessionSnapshot['role'];
  phase: RoomSessionSnapshot['phase'] | undefined;
  session: RoomSession | undefined;
  arena: Pick<ArenaControls, 'active' | 'pending' | 'recoveryRequired' | 'close'>;
  checkpoint: () => Promise<boolean>;
  setMode: (next: 'play' | 'edit') => void;
  setMenuOpen: (open: boolean) => void;
  suppressMenuStart: RefObject<boolean>;
  scopePending: boolean;
  freezeScope?: () => void;
};

/** Do not switch away from play until its final native checkpoint is durable. */
export function useSaveAwareMode(options: SaveAwareModeOptions) {
  const {
    mode,
    canEdit,
    role,
    phase,
    session,
    arena,
    checkpoint,
    setMenuOpen,
    suppressMenuStart,
    scopePending,
    setMode,
    openingScene,
    freezeScope,
  } = options;
  const { active, pending, recoveryRequired } = arena;
  const arenaRef = useRef(arena);
  arenaRef.current = arena;
  const pendingPlayMode = useRef(false);
  const pendingRoomPlay = useRef(false);

  const requestMode = useCallback(
    async (next: 'play' | 'edit') => {
      if (role === 'peer' || (next === 'edit' && !canEdit) || (next === 'play' && openingScene)) return false;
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
        freezeScope?.();
      } else pendingPlayMode.current = false;
      if (role === 'host') session?.send({ t: 'phase', to: next === 'play' ? 'playing' : 'editing' });
      if (next === 'edit' && mode === 'play') {
        suppressMenuStart.current = true;
        setMenuOpen(false);
      }
      setMode(next);
      return true;
    },
    [
      canEdit,
      mode,
      checkpoint,
      session,
      role,
      scopePending,
      setMode,
      setMenuOpen,
      suppressMenuStart,
      openingScene,
      freezeScope,
    ],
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
