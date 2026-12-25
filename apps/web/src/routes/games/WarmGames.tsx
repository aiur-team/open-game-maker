import { useRef } from 'react';

import { useAdminMe } from '../admin/api';
import { apiResourceUrl } from '../../lib/api/origin';
import { Cover } from './Cover';
import { smallest } from './DisplayImage';
import { sortGames } from './sort-games';
import { TileLogo } from './Tile';
import type { GameSummary } from './types';
import { FRESH_MS, useGames } from './useGames';
import { useWarmTrailers } from './warmTrailers';

const NO_JOBS = new Map();

/**
 * Behind the title: the games list, then its thumbnails and logos, then its trailers. These are the list's own
 * components, so the browser picks the files that the list is going to show.
 */
export function WarmGames({ userId }: { userId: string }) {
  const me = useAdminMe(true);
  const role = me.attested && me.data?.user?.id === userId ? me.data.capability : undefined;
  const { data = [] } = useGames(role, FRESH_MS - 5_000);
  const games = sortGames(data, NO_JOBS);
  const art = useRef<HTMLDivElement>(null);
  useWarmTrailers(art, games);
  // What a cover paints until its picture is there.
  const placeholder = (game: GameSummary) =>
    game.coverUrl && smallest({ image: game.coverImage, variants: game.slotImages?.tile });
  return (
    <div ref={art} hidden>
      {games.map((game) => (
        <div key={game.id}>
          <Cover game={game} eager="low" />
          <TileLogo game={game} eager="low" />
          {placeholder(game) && <img src={apiResourceUrl(placeholder(game))} alt="" fetchPriority="low" />}
        </div>
      ))}
    </div>
  );
}
