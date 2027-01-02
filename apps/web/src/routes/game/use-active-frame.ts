import { useCallback, useLayoutEffect, useRef } from 'react';
import type { GameFrameController } from '../../features/editor/frame';

type Running = {
  frame: GameFrameController | undefined;
  key: string;
  buildId: string | undefined;
  scopeUser?: string;
  scopeBranch?: string;
};

/** Whether the game a callback was made for is still the one on screen: a save may arrive after it was replaced. */
export function useActiveFrame({ frame, key, buildId, scopeUser, scopeBranch }: Running): () => boolean {
  const active = useRef<Running | undefined>(undefined);
  useLayoutEffect(() => {
    active.current = { frame, key, buildId, scopeUser, scopeBranch };
    return () => {
      active.current = undefined;
    };
  }, [key, buildId, frame, scopeUser, scopeBranch]);
  return useCallback(() => {
    const current = active.current;
    return (
      current?.key === key &&
      current.buildId === buildId &&
      current.frame === frame &&
      current.scopeUser === scopeUser &&
      current.scopeBranch === scopeBranch
    );
  }, [buildId, frame, key, scopeUser, scopeBranch]);
}
