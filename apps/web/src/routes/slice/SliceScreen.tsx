import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router';

import { GlassPlayButton } from '../../components/glass';
import { getBuildDesign, getDesignSnapshot, requestArtifactAccess } from '../../features/editor/api';
import { mountGameFrame, type GameFrameState } from '../../features/editor/frame';
import { playLinkDenial } from '../play/api';
import '../../features/commands-inbox/review-deck.css';
import '../games/games.css';
import './slice.css';

// A playable slice: the game waits behind one tap, so a card full of slices loads nothing until one is played and the
// tap that starts it is the one that lets its sound play. The game then boots straight into the scenario.
export function SliceScreen({ onPlay }: { onPlay?: () => void } = {}) {
  const { gameId = '' } = useParams();
  const { search } = useLocation();
  return <SliceGame key={`${gameId}\n${search}`} gameId={gameId} onPlay={onPlay} />;
}

function SliceGame({ gameId, onPlay }: { gameId: string; onPlay?: () => void }) {
  const [search] = useSearchParams();
  const buildId = search.get('build')?.trim() || undefined;
  const scenario = search.get('scenario')?.trim() || undefined;
  const opensPublishedScenario = onPlay !== undefined && !buildId && !!scenario;
  const seed = search.get('seed')?.trim() || undefined;
  const [started, setStarted] = useState(false);
  const [state, setState] = useState<GameFrameState['bridgeState']>('connecting');
  const [accessError, setAccessError] = useState<unknown>();
  const container = useRef<HTMLDivElement>(null);
  const design = useQuery({
    queryKey: buildId ? ['build-design', gameId, buildId] : ['design', gameId, 'main'],
    queryFn: () => (buildId ? getBuildDesign(gameId, buildId) : getDesignSnapshot(gameId, 'main')),
    enabled: gameId !== '' && !opensPublishedScenario,
  });
  const snapshot = design.data;

  useEffect(() => {
    const element = container.current;
    if (!started || element === null || snapshot === undefined) return;
    let cancelled = false;
    let controller: ReturnType<typeof mountGameFrame> | undefined;
    void requestArtifactAccess(gameId, snapshot.buildId)
      .then(() => {
        if (cancelled) return;
        controller = mountGameFrame({
          container: element,
          gamesOrigin: import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000',
          gameId,
          buildId: snapshot.buildId,
          authenticatedAssets: true,
          mode: 'play',
          design: snapshot,
          params: { ...(scenario ? { scenario } : {}), ...(seed ? { seed } : {}) },
          onState: (next) => setState(next.bridgeState),
        });
        element.querySelector('iframe')?.focus({ preventScroll: true });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setAccessError(error);
          setState('error');
        }
      });
    return () => {
      cancelled = true;
      controller?.dispose();
    };
  }, [gameId, scenario, seed, snapshot, started]);

  return (
    <main className="slice-screen review-deck-playable">
      <div className="review-deck-playable-frame" ref={container} />
      {(!opensPublishedScenario && design.isError) || state === 'error' ? (
        <p className="review-deck-playable-state slice-screen-state" role="status">
          {[design.error, accessError].some((error) => playLinkDenial(error) === 'coming_soon') ? (
            <span className="game-new-badge live-coming-soon">Coming soon</span>
          ) : (
            'The game did not load.'
          )}
        </p>
      ) : started ? null : (
        <div className="review-deck-playable-ended">
          <GlassPlayButton
            size="fab"
            disabled={!opensPublishedScenario && snapshot === undefined}
            onClick={() => (onPlay ? onPlay() : setStarted(true))}
          />
        </div>
      )}
    </main>
  );
}
