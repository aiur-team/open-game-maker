import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import type { DesignDoc } from '@ogm/contracts/browser';
import { GlassPlayButton } from '../../components/glass';
import { api } from '../../lib/api/client';
import { getBuildDesign, requestDraftGrant } from '../../features/editor/api';
import { mountGameFrame } from '../../features/editor/frame';
import '../../features/commands-inbox/review-deck.css';
import '../slice/slice.css';

/** The checker opens the same build, grant and scenario as the embedded card. */
export function ReviewPlayTestScreen() {
  const { gameId = '' } = useParams();
  const [search] = useSearchParams();
  const buildId = search.get('build') ?? '';
  const preview = search.get('preview');
  const branch = search.get('branch');
  const rev = search.get('rev');
  const container = useRef<HTMLDivElement>(null);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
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
        return { ...snapshot, buildId, accessId: undefined };
      }
      if (!preview) return { ...(await getBuildDesign(gameId, buildId)), accessId: undefined };
      const root = `/games/${encodeURIComponent(gameId)}/previews`;
      const list = await api<{ previews: { ticket: string; buildId: string; accessId: string }[] }>(root);
      const item = list.previews.find((entry) => entry.ticket === preview && entry.buildId === buildId);
      if (!item) throw new Error('preview not found');
      const snapshot = await api<{ rev: number; doc: DesignDoc }>(
        `${root}/${encodeURIComponent(preview)}/design?buildId=${encodeURIComponent(buildId)}`,
      );
      return { ...snapshot, buildId, accessId: item.accessId };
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
      [...input].flatMap(([key, value]) => (key.startsWith('p.') ? [[key.slice(2), value]] : [])),
    );
    const mount = async () => {
      const grant = snapshot.accessId ? undefined : (await requestDraftGrant(gameId, buildId)).grant;
      if (cancelled || !container.current) return;
      frame = mountGameFrame({
        container: container.current,
        gamesOrigin: import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000',
        gameId,
        buildId: snapshot.accessId ?? buildId,
        ...(snapshot.accessId ? { preview: true } : { draftGrant: grant }),
        mode: 'play',
        design: snapshot,
        params,
        onState: (state) => {
          if (state.bridgeState === 'error') setFailed(true);
        },
      });
    };
    void mount().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      frame?.dispose();
    };
  }, [started, snapshot, gameId, buildId, query]);
  return (
    <main className="slice-screen">
      <div className="review-deck-playable-frame" ref={container} />
      {failed || design.isError || !safe ? (
        <p className="review-deck-playable-state slice-screen-state" role="status">
          The game did not load.
        </p>
      ) : !started ? (
        <div className="review-deck-playable-ended">
          <GlassPlayButton size="fab" disabled={!snapshot} onClick={() => setStarted(true)} />
        </div>
      ) : null}
    </main>
  );
}
