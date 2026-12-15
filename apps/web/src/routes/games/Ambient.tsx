import { Cover } from './Cover';
import type { GameSummary } from './types';

// Prefer the same art as the cover; a trailer's first frame is useful when no thumbnail exists. The video uses the
// trailer player's CORS mode so both share one cached copy from the games origin.
export function Ambient({ game }: { game: GameSummary }) {
  if (!game.coverUrl && !game.showcase && !game.trailerUrl) return null;
  return (
    <div className="showcase-ambient" aria-hidden="true">
      {!game.coverUrl && game.trailerUrl ? (
        <video src={game.trailerUrl} crossOrigin="anonymous" muted playsInline preload="metadata" tabIndex={-1} />
      ) : (
        <Cover game={game} hero />
      )}
    </div>
  );
}
