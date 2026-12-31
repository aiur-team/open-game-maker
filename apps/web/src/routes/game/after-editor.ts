import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { StoreApi } from 'zustand/vanilla';

import type { GameFrameController } from '../../features/editor/frame';
import type { EditorSessionState } from '../../features/editor/session';
import { lendRemount } from './startup-save';

/**
 * What happened in the editor is not the player's progress. When it closes, a fresh play frame opens their own save
 * before the HUD attaches, so nothing from the editor's frame is ever offered to their saves.
 */
export function useFreshStartAfterEditor({
  mode,
  frame,
  keepsSaves,
  setFrameAttempt,
}: {
  mode: 'play' | 'edit';
  frame: GameFrameController | undefined;
  /** The player's saves belong to this game: not in a room, a scene test or a slice. */
  keepsSaves: boolean;
  setFrameAttempt: Dispatch<SetStateAction<number>>;
}) {
  const frameUsedInEditor = useRef<GameFrameController | undefined>(undefined);
  const needsSaveRestore = mode === 'play' && keepsSaves && frame !== undefined && frameUsedInEditor.current === frame;
  useLayoutEffect(() => {
    if (mode === 'edit') frameUsedInEditor.current = frame;
    if (needsSaveRestore) setFrameAttempt((attempt) => attempt + 1);
  }, [frame, mode, needsSaveRestore, setFrameAttempt]);
  // A fresh frame is also how the player's answer about a save that did not open takes effect.
  const running = useRef(frame);
  running.current = frame;
  useEffect(
    () =>
      lendRemount(
        () => setFrameAttempt((attempt) => attempt + 1),
        () => running.current,
      ),
    [setFrameAttempt],
  );
  return { frameUsedInEditor, needsSaveRestore };
}

/** The latest editor session, also after the editor closed: a game started again opens with the creator's design. */
export function useLastEdit(session: StoreApi<EditorSessionState> | undefined, gameId: string, branch: string) {
  const last = useRef<StoreApi<EditorSessionState>>(undefined);
  useEffect(() => () => void (last.current = undefined), [gameId, branch]);
  useEffect(() => {
    if (session) last.current = session;
  }, [session]);
  return useCallback(() => last.current?.getState(), []);
}
