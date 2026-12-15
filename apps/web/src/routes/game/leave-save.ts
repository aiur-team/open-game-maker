import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { NavigateFunction, SetURLSearchParams } from 'react-router';
import type { GameFrameController, GameFrameState } from '../../features/editor/frame';
import type { RoomSession } from '../../features/room/session';
import { pushToast } from '../../lib/notify/slice';
import { clearRoomGrant } from '../join/grant-store';
import type { PlayerSaves } from './player-saves';

/** Hold explicit navigation until a native snapshot has reached the local outbox. */
export async function persistBeforeLeave(frame: GameFrameController, saves: PlayerSaves): Promise<void> {
  if (!frame.captureSave) throw new Error('save capture unavailable');
  frame.pause();
  await saves.checkpoint(await frame.captureSave());
}

/** Keep the current session available when capture or durable storage fails. */
export async function tryPersistBeforeLeave(
  frame: GameFrameController,
  saves: PlayerSaves,
  onFailure: () => void,
): Promise<boolean> {
  try {
    await persistBeforeLeave(frame, saves);
    return true;
  } catch {
    onFailure();
    return false;
  }
}

export function useFinalNativeCheckpoint(options: {
  routeKey: string;
  frame: RefObject<GameFrameController | undefined>;
  frameState: GameFrameState;
  saves: PlayerSaves | undefined;
  mode: 'play' | 'edit';
  roomId?: string;
  isSlice: boolean;
  snapshotId?: string;
  scenario: string | null;
  freshStart: boolean;
  openMenu: (open: boolean) => void;
  lockMenu: (locked: boolean) => void;
}): { checkpoint: () => Promise<boolean>; checkpointing: boolean; inProgress: RefObject<boolean> } {
  const {
    routeKey,
    frame,
    frameState,
    saves,
    mode,
    roomId,
    isSlice,
    snapshotId,
    scenario,
    freshStart,
    openMenu,
    lockMenu,
  } = options;
  const currentRoute = useRef<{ key: string } | undefined>(undefined);
  useLayoutEffect(() => {
    currentRoute.current = { key: routeKey };
    return () => {
      currentRoute.current = undefined;
    };
  }, [routeKey]);
  const inProgress = useRef(false);
  const [checkpointing, setCheckpointing] = useState(false);
  const checkpoint = useCallback(async () => {
    const route = currentRoute.current;
    if (inProgress.current || route?.key !== routeKey) return false;
    const activeFrame = frame.current;
    if (
      roomId !== undefined ||
      mode !== 'play' ||
      isSlice ||
      snapshotId ||
      scenario ||
      freshStart ||
      frameState.bridgeState !== 'ready' ||
      frameState.startupSaveError ||
      !frameState.manifest?.saves ||
      !frameState.manifest.asyncSaves ||
      (frameState.manifest.importedSave &&
        frameState.manifest.capabilities.includes('external-game') &&
        !frameState.firstFrame) ||
      !activeFrame ||
      !saves
    )
      return true;
    inProgress.current = true;
    openMenu(true);
    lockMenu(true);
    setCheckpointing(true);
    try {
      const saved = await tryPersistBeforeLeave(activeFrame, saves, () => pushToast('Could not save before leaving'));
      return saved && currentRoute.current === route && frame.current === activeFrame;
    } finally {
      inProgress.current = false;
      lockMenu(false);
      setCheckpointing(false);
    }
  }, [routeKey, roomId, mode, isSlice, snapshotId, scenario, freshStart, frameState, frame, saves, openMenu, lockMenu]);
  return { checkpoint, checkpointing, inProgress };
}

export function useReloadWhenSolo(roomId: string | undefined, setFrameAttempt: Dispatch<SetStateAction<number>>) {
  const reloadWhenSolo = useRef(false);
  useEffect(() => {
    if (!reloadWhenSolo.current || roomId !== undefined) return;
    reloadWhenSolo.current = false;
    setFrameAttempt((attempt) => attempt + 1);
  }, [roomId, setFrameAttempt]);
  return reloadWhenSolo;
}

export function useLeaveRoom(
  checkpoint: () => Promise<boolean>,
  session: RoomSession | undefined,
  frame: RefObject<GameFrameController | undefined>,
  navigate: NavigateFunction,
) {
  return useCallback(async () => {
    if (!(await checkpoint())) return;
    try {
      await session?.leave();
    } catch {
      pushToast('Could not close room cleanly');
    } finally {
      clearRoomGrant();
      frame.current?.dispose();
      void navigate('/all');
    }
  }, [checkpoint, session, frame, navigate]);
}

/** Back returns a solo game to its title, or leaves the room before reloading it. */
export function useReturnToRoot(options: {
  checkpoint: () => Promise<boolean>;
  suppressMenuStart: RefObject<boolean>;
  setMenuOpen: (open: boolean) => void;
  resetSaveScope: () => void;
  roomId: RefObject<string | undefined>;
  roomSession: RefObject<RoomSession | undefined>;
  reloadWhenSolo: RefObject<boolean>;
  setSearchParams: SetURLSearchParams;
  setFrameAttempt: Dispatch<SetStateAction<number>>;
  exitScenePlaytest?: () => void;
}): () => Promise<void> {
  const {
    checkpoint,
    suppressMenuStart,
    setMenuOpen,
    resetSaveScope,
    roomId,
    roomSession,
    reloadWhenSolo,
    setSearchParams,
    setFrameAttempt,
    exitScenePlaytest,
  } = options;
  return useCallback(async () => {
    if (!(await checkpoint())) return;
    suppressMenuStart.current = true;
    setMenuOpen(false);
    resetSaveScope();
    if (roomId.current !== undefined) {
      try {
        await roomSession.current?.leave();
      } catch {
        pushToast('Could not close room cleanly');
      }
      clearRoomGrant();
      reloadWhenSolo.current = true;
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete('room');
          return next;
        },
        { replace: true },
      );
      return;
    }
    if (exitScenePlaytest) {
      exitScenePlaytest();
      return;
    }
    setFrameAttempt((attempt) => attempt + 1);
  }, [
    checkpoint,
    suppressMenuStart,
    setMenuOpen,
    resetSaveScope,
    roomId,
    roomSession,
    reloadWhenSolo,
    setSearchParams,
    setFrameAttempt,
    exitScenePlaytest,
  ]);
}
