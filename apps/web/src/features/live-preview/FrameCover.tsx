import { onGamesCdn } from '@gm/host';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { apiMediaProps, apiUrl, frameCdn } from '../../lib/api/origin';
import { getGame } from '../editor/api';
import { usePlayShown } from '../worker-builds/play-shown';
import type { GameFrameState } from '../editor/frame';
import { LOCAL_NETWORK_WORDS } from './local-network';
import { reachPreviewServers } from './reach';
import './frame-cover.css';

const UNREACHABLE = 'This only works on the private preview.';
/* Servers that answer do so well within the first, so a healthy card never asks Cloudflare. */
const CDN_ASK_AFTER_MS = 2_000;
/* Together under 10 seconds, so the card's line never waits on a Cloudflare that stays silent. */
const CDN_ANSWER_MS = 6_000;
const after = <T,>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

/**
 * Why this device gets nothing from the servers, in one line. `build`: one that may be published. With a games CDN
 * (#3324) it loads from there whatever the preview's servers do, so its card speaks only when the CDN can't give it.
 */
const useServerWords = (enabled: boolean, gameId: string, build?: string | null): string | undefined => {
  const servers = useQuery({
    queryKey: ['preview-servers'],
    queryFn: ({ client, queryKey }) => reachPreviewServers(() => void client.invalidateQueries({ queryKey })),
    enabled,
    staleTime: 30_000,
    /* After a restart of the servers, or once the phone is back on the private network, the line goes by itself. */
    refetchInterval: ({ state }) => (state.data === false ? 15_000 : false),
  });
  const { gamesCdnOrigin } = frameCdn;
  const published = Boolean(build && gamesCdnOrigin);
  /* Asked beside the servers, not after them: servers that never answer take 9 seconds by themselves. */
  const cdn = useQuery({
    queryKey: ['games-cdn', gameId, build],
    /* null: the servers answered in time, so nobody asked. */
    queryFn: async ({ client }) => {
      await after(CDN_ASK_AFTER_MS, undefined);
      if (client.getQueryData(['preview-servers']) === true) return null;
      const ask = onGamesCdn({ gamesCdnOrigin: gamesCdnOrigin!, gameId, buildId: build!, assetApiUrl: apiUrl });
      return Promise.race([ask.catch(() => false), after(CDN_ANSWER_MS, false)]);
    },
    enabled: enabled && published && servers.data !== true,
    staleTime: ({ state }) => (state.data === null ? 0 : 30_000),
    refetchInterval: ({ state }) => (state.data === false ? 15_000 : false),
  });
  if (!enabled || servers.data === undefined || servers.data === true) return undefined;
  if (published && cdn.data !== false) return undefined;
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
  build,
  shown = false,
}: {
  gameId: string;
  state: GameFrameState['bridgeState'];
  words?: string;
  /** The picture that belongs to this preview. Without one, the game's cover. */
  still?: string;
  /** The game's own build in the frame, unlike a preview's. */
  build?: string;
  /** The game's first picture is there. */
  shown?: boolean;
}) {
  const [broken, setBroken] = useState<readonly string[]>([]);
  const covered = state !== 'ready' || words !== undefined;
  const game = useQuery({
    queryKey: ['game', gameId],
    queryFn: () => getGame(gameId),
    enabled: covered && gameId !== '' && (still === undefined || broken.includes(still)),
    retry: false,
  });
  const serverWords = useServerWords(covered && words === undefined, gameId, build);
  const line = words ?? serverWords ?? (state === 'error' ? 'The game did not load.' : undefined);
  usePlayShown(shown || (covered && line !== undefined));
  if (!covered) return null;
  const cover = game.data?.coverUrl;
  const picture = [still, cover && fromApi(cover), cover].find((url) => url && !broken.includes(url));
  return (
    <div className="frame-cover">
      {picture ? (
        <img {...apiMediaProps(picture)} alt="" onError={() => setBroken((known) => [...known, picture])} />
      ) : null}
      {line ? <p role="status">{line}</p> : null}
    </div>
  );
}

/** The same reason for a card whose game has a page of its own. */
export function UnreachableLine({ gameId, build }: { gameId: string; build?: string | null }) {
  const words = useServerWords(true, gameId, build);
  return words ? <p role="status">{words}</p> : null;
}
