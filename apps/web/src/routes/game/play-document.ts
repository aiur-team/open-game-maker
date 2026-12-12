import { requestsIsolatedGameShell } from '@ogm/contracts/browser';
import { matchRoutes } from 'react-router';

import type { AppRouter } from '../../app/router';

const gameRoutes = [{ path: '/g/:gameId/*' }];
const gameIdAt = (pathname: string) => matchRoutes(gameRoutes, pathname)?.[0]?.params.gameId;
let activePlay: { gameId: string; id: string } | undefined;

export function trackPlayDocument(gameId: string, id: string): () => void {
  const play = { gameId, id };
  activePlay = play;
  return () => {
    if (activePlay === play) activePlay = undefined;
  };
}

/** A new document is required to change cross-origin isolation. */
export function replacePlayDocument(url: URL, playId?: string, reload = () => window.location.reload()): void {
  // Keep the play ID with this history entry so an in-flight write remains idempotent across the reload.
  const state = playId === undefined ? window.history.state : { ...window.history.state, ogmWasmPlayId: playId };
  window.history.replaceState(state, '', url);
  reload();
}

export function takeReloadedPlayId(): string | undefined {
  const { ogmWasmPlayId, ...state } = (window.history.state ?? {}) as { ogmWasmPlayId?: string };
  if (ogmWasmPlayId !== undefined) window.history.replaceState(state, '');
  return ogmWasmPlayId;
}

export function watchPlayDocument(router: Pick<AppRouter, 'subscribe'>, documentUrl: URL, reload: () => void): void {
  const isolatedGameId = requestsIsolatedGameShell(documentUrl.pathname, documentUrl.searchParams)
    ? gameIdAt(documentUrl.pathname)
    : undefined;
  router.subscribe(({ location: { pathname, search, hash } }) => {
    const gameId = gameIdAt(pathname);
    if (isolatedGameId !== undefined) {
      if (gameId === isolatedGameId) return;
    } else if (!requestsIsolatedGameShell(pathname, new URLSearchParams(search))) {
      return;
    }
    // React Router has already updated the URL and history state. Reload the destination entry in place.
    if (activePlay && activePlay.gameId === gameId) {
      replacePlayDocument(new URL(pathname + search + hash, documentUrl), activePlay.id, reload);
    } else {
      reload();
    }
  });
}
