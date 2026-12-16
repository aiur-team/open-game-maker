import { apiMediaProps } from '../../lib/api/origin';
import { Cover } from './Cover';
import type { GameSummary } from './types';

// Keep passive ambient video from loading until playback. Match the trailer player's CORS mode for cache reuse.
export function Ambient({ game }: { game: GameSummary }) {
  if (!game.coverUrl && !game.showcase && !game.trailerUrl) return null;
  const { src, crossOrigin } = apiMediaProps(game.trailerUrl);
  return (
    <div className="showcase-ambient" aria-hidden="true">
      {!game.coverUrl && game.trailerUrl ? (
        <video src={src} crossOrigin={crossOrigin ?? 'anonymous'} muted playsInline preload="none" tabIndex={-1} />
      ) : (
        <Cover game={game} hero />
      )}
    </div>
  );
}
