import { useEffect, useState, useSyncExternalStore } from 'react';
import { GlassTrailer } from '../../components/glass';
import { apiResourceUrl } from '../../lib/api/origin';
import { onChange, status } from '../../lib/sound';
import { playTrailer, stopTrailers, syncTrailerSound, trailerVideo } from './trailerVideo';
import type { GameSummary } from './types';

export function GameTrailer({ game, transparentPoster = false }: { game: GameSummary; transparentPoster?: boolean }) {
  const sound = useSyncExternalStore(onChange, status);
  const posters = game.coverImage?.sources.webp;
  const transparent = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
  const poster = transparentPoster
    ? transparent
    : (posters?.find((item) => item.width >= 640)?.path ?? posters?.at(-1)?.path ?? game.coverUrl ?? undefined);
  const { trailerUrl, title } = game;
  const [resolved, setResolved] = useState<{ url: string; video: HTMLVideoElement } | null>(() =>
    trailerUrl ? { url: trailerUrl, video: trailerVideo(trailerUrl) } : null,
  );
  const video = trailerUrl ? (resolved?.url === trailerUrl ? resolved.video : trailerVideo(trailerUrl)) : null;

  useEffect(() => {
    if (!video) return;
    syncTrailerSound(video, sound === 'off');
  }, [video, sound]);

  useEffect(() => {
    if (!video) return;
    video.setAttribute('aria-label', `${title} trailer`);
    if (poster) video.poster = apiResourceUrl(poster);
  }, [video, title, poster]);

  useEffect(() => {
    if (!trailerUrl || !video) return;
    const live = trailerVideo(trailerUrl);
    if (live !== video) {
      setResolved({ url: trailerUrl, video: live });
      return;
    }
    video.removeAttribute('aria-hidden');
    video.style.cssText = '';
    if (video.paused) void playTrailer(video);
    return () => {
      stopTrailers([trailerUrl]);
    };
  }, [trailerUrl, video]);

  if (!trailerUrl || !video) return <span className="game-trailer" />;

  return (
    <GlassTrailer
      video={video}
      label={`${title} trailer`}
      hostClassName="game-trailer"
      onBeforeFullscreen={(element) => {
        syncTrailerSound(element, status() === 'off');
      }}
    />
  );
}
