import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import type { DesignDoc } from '@ogm/contracts/browser';
import { GlassPlayButton } from '../../components/glass';
import { api } from '../../lib/api/client';
import { getBuildDesign } from '../../features/editor/api';
import { mountGameFrame, type GameFrameState } from '../../features/editor/frame';
import { useTellSliceShown } from '../../features/worker-builds/slice-frame';
import { FrameCover } from '../../features/live-preview/FrameCover';
import '../../features/commands-inbox/review-deck.css';
import '../slice/slice.css';

/** The checker opens the same build and scenario as the embedded card, and a card may hold this page itself. */
export function ReviewPlayTestScreen() {
  const { gameId = '' } = useParams();
  const [search] = useSearchParams();
  const buildId = search.get('build') ?? '';
  const preview = search.get('preview');
  const branch = search.get('branch');
  const rev = search.get('rev');
  const container = useRef<HTMLDivElement>(null);
  const embedded = window.parent !== window;
  // `start`: the tap on the review card that holds this page was the play tap.
  const [started, setStarted] = useState(embedded && search.has('start'));
  const [shown, setShown] = useState(false);
  const [state, setState] = useState<GameFrameState['bridgeState']>('connecting');
  const safe =
    [...search].every(
      ([key, value]) =>
        /^[A-Za-z0-9_.-]{1,34}$/u.test(key) &&
        value.length <= 512 &&
        [...value].every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127),
    ) && (preview ? !branch && rev === null : Boolean(branch) === (rev !== null));
  const design = useQuery({
    queryKey: ['review-play-test', gameId, buildId, preview, branch, rev],
    enabled: Boolean(
      gameId &&
      buildId &&
      safe &&
      (!preview || /^[1-9]\d{0,15}$/u.test(preview)) &&
      (!branch || /^[A-Za-z0-9_-]{1,64}$/u.test(branch)) &&
      (!rev || /^\d{1,12}$/u.test(rev)),
    ),
    queryFn: async () => {
      if (!preview && branch && rev !== null) {
        const snapshot = await api<{ rev: number; buildId: string | null; doc: DesignDoc }>(
          `/games/${encodeURIComponent(gameId)}/branches/${encodeURIComponent(branch)}/design?rev=${encodeURIComponent(rev)}`,
        );
        if (snapshot.rev !== Number(rev) || snapshot.buildId !== buildId) throw new Error('review snapshot changed');
        return { ...snapshot, buildId, previewTicket: undefined };
      }
      if (!preview) return { ...(await getBuildDesign(gameId, buildId)), previewTicket: undefined };
      const snapshot = await api<{ rev: number; doc: DesignDoc }>(
        `/games/${encodeURIComponent(gameId)}/previews/${encodeURIComponent(preview)}/design?buildId=${encodeURIComponent(buildId)}`,
      );
      return { ...snapshot, buildId, previewTicket: preview };
    },
    retry: false,
  });
  const snapshot = design.data;
  const query = search.toString();
  useEffect(() => {
    if (!started || !snapshot || !container.current) return;
    let cancelled = false;
    let frame: ReturnType<typeof mountGameFrame> | undefined;
    const input = new URLSearchParams(query);
    const params = Object.fromEntries(
      [...input].flatMap(([key, value]) =>
        key.startsWith('p.') ? [[key.slice(2), value]] : key === 'scenario' ? [[key, value]] : [],
      ),
    );
    const mount = async () => {
      if (cancelled || !container.current) return;
      frame = mountGameFrame({
        container: container.current,
        gamesOrigin: import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000',
        gameId,
        buildId,
        authenticatedAssets: true,
        ...(snapshot.previewTicket ? { preview: true, previewTicket: snapshot.previewTicket } : {}),
        mode: 'play',
        design: snapshot,
        params,
        onState: (next) => {
          setState(next.bridgeState);
          setShown(next.firstFrame === true);
        },
      });
    };
    void mount().catch(() => {
      if (!cancelled) setState('error');
    });
    return () => {
      cancelled = true;
      frame?.dispose();
    };
  }, [started, snapshot, gameId, buildId, query]);
  const failed = state === 'error' || design.isError || !safe;
  useTellSliceShown(embedded, shown || failed);
  return (
    <main className="slice-screen">
      <div className="review-deck-playable-frame" ref={container} />
      {failed || started ? (
        <FrameCover gameId={gameId} state={failed ? 'error' : state} />
      ) : (
        <div className="review-deck-playable-ended">
          <GlassPlayButton size="fab" disabled={!snapshot} onClick={() => setStarted(true)} />
        </div>
      )}
    </main>
  );
}
