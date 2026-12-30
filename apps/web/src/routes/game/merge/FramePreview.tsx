import { useEffect, useRef, useState } from 'react';

import type { DesignSnapshot } from '../../../features/editor/api';
import { mountGameFrame, type GameFrameController, type GameFrameState } from '../../../features/editor/frame';

/** One side of a merge as the game shows it: a running game that only shows, and takes no press or key. */
export function FramePreview({
  gameId,
  entityId,
  snapshot,
}: {
  gameId: string;
  entityId?: string;
  snapshot: DesignSnapshot;
}) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<GameFrameState>({ bridgeState: 'connecting', dropped: 0 });

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    const live: { controller?: GameFrameController } = {};
    try {
      const controller = mountGameFrame({
        container,
        gamesOrigin: import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000',
        gameId,
        buildId: snapshot.buildId,
        authenticatedAssets: true,
        mode: 'play',
        build: 'test',
        design: snapshot,
        onState: (next) => {
          setState(next);
          if (next.bridgeState === 'ready' && entityId !== undefined) live.controller?.select([entityId]);
        },
      });
      live.controller = controller;
    } catch {
      setState({ bridgeState: 'error', dropped: 0 });
    }
    return () => {
      live.controller?.dispose();
    };
  }, [entityId, gameId, snapshot]);

  return (
    <span className="merge-frame" inert>
      <span className="merge-frame-game" ref={containerRef} hidden={state.bridgeState === 'error'} />
      {state.bridgeState === 'error' ? <span className="merge-frame-failed">Preview unavailable</span> : null}
    </span>
  );
}
