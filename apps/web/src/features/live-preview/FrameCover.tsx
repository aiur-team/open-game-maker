import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { apiMediaProps, frameCdn } from '../../lib/api/origin';
import { getGame } from '../editor/api';
import type { GameFrameState } from '../editor/frame';
import { LOCAL_NETWORK_WORDS } from './local-network';
import { reachPreviewServers } from './reach';
import './frame-cover.css';

const UNREACHABLE = 'This only works on the private preview.';
/** Why this device gets nothing from the servers, in one line. */
const useServerWords = (enabled: boolean): string | undefined => {
  const servers = useQuery({
    queryKey: ['preview-servers'],
    queryFn: ({ client, queryKey }) => reachPreviewServers(() => void client.invalidateQueries({ queryKey })),
    enabled,
    staleTime: 30_000,
    /* After a restart of the servers, or once the phone is back on the private network, the line goes by itself. */
    refetchInterval: ({ state }) => (state.data === false ? 15_000 : false),
  });
  if (!enabled || servers.data === undefined || servers.data === true) return undefined;
  return servers.data === false ? UNREACHABLE : LOCAL_NETWORK_WORDS[servers.data];
};

/** A game's cover comes from the games' server. The API has the same file, for a device that can't reach that server. */
const fromApi = (url: string) =>
  url.replace(/^https?:\/\/[^/]+\/m\/([^/]+)\/([^/]+)\/[^/]+\//u, '/api/v1/artifacts/media/d/$1/$2/');

/**
 * Covers a preview's frame with a picture until its game answers, so a slow or missing game never shows as an empty
 * box, and says in one line why there is no game (#3724). `words` is a reason the card already knows.
 */
export function FrameCover({
  gameId,
  state,
  words,
  still,
}: {
  gameId: string;
  state: GameFrameState['bridgeState'];
  words?: string;
  /** The picture that belongs to this preview. Without one, the game's cover. */
  still?: string;
}) {
  const [broken, setBroken] = useState<readonly string[]>([]);
  const covered = state !== 'ready' || words !== undefined;
  const game = useQuery({
    queryKey: ['game', gameId],
    queryFn: () => getGame(gameId),
    enabled: covered && gameId !== '' && (still === undefined || broken.includes(still)),
    retry: false,
  });
  const serverWords = useServerWords(covered && words === undefined);
  if (!covered) return null;
  const cover = game.data?.coverUrl;
  const picture = [still, cover && fromApi(cover), cover].find((url) => url && !broken.includes(url));
  const line = words ?? serverWords ?? (state === 'error' ? 'The game did not load.' : undefined);
  return (
    <div className="frame-cover">
      {picture ? (
        <img {...apiMediaProps(picture)} alt="" onError={() => setBroken((known) => [...known, picture])} />
      ) : null}
      {line ? <p role="status">{line}</p> : null}
    </div>
  );
}

/**
 * The same reason for a card whose game has a page of its own. With a games CDN (#3324), that page may load a published
 * build from there. The card can't tell, so it says nothing rather than something wrong.
 */
export function UnreachableLine({ published }: { published: boolean }) {
  const words = useServerWords(!(published && frameCdn.gamesCdnOrigin));
  return words ? <p role="status">{words}</p> : null;
}
