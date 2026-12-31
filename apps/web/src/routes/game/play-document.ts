import { requestsIsolatedGameShell } from '@ogm/contracts/browser';
import { matchRoutes } from 'react-router';

import type { AppRouter } from '../../app/app-router';
import { apiOrigin } from '../../lib/api/origin';

const threadedPath = '/_threaded/';
const handoffKey = 'ogm-threaded-document';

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
  if (apiOrigin && requestsIsolatedGameShell(url.pathname, url.searchParams)) {
    const shell = new URL(threadedPath, window.location.origin);
    const target = url.pathname + url.search + url.hash;
    const fragment = new URLSearchParams({ target });
    if (playId !== undefined) fragment.set('play', playId);
    shell.hash = fragment.toString();
    try {
      sessionStorage.setItem(handoffKey, JSON.stringify({ target, state }));
    } catch {
      // The fragment still carries the destination and repeat-safe play ID.
    }
    location.replace(shell);
  } else {
    window.history.replaceState(state, '', url);
    reload();
  }
}

/** Enter the static isolated document before React Router reads the URL. */
export function preparePlayDocument(
  url = new URL(location.href),
  isolated = globalThis.crossOriginIsolated,
  replace = replacePlayDocument,
): boolean {
  if (!apiOrigin) return false;
  if (/^\/_threaded(?:\/(?:index\.html)?)?$/u.test(url.pathname)) {
    restoreThreadedEntry(url);
    return false;
  }
  if (isolated || !requestsIsolatedGameShell(url.pathname, url.searchParams)) return false;
  replace(url);
  return true;
}

function restoreThreadedEntry(url: URL): void {
  const fragment = new URLSearchParams(url.hash.slice(1));
  const path = fragment.get('target');
  const target = path && URL.canParse(path, url) ? new URL(path, url) : undefined;
  if (target?.origin !== url.origin || !requestsIsolatedGameShell(target.pathname, target.searchParams)) {
    history.replaceState(null, '', '/');
    return;
  }
  let state: object | null = null;
  try {
    const raw = sessionStorage.getItem(handoffKey);
    sessionStorage.removeItem(handoffKey);
    const handoff = raw ? (JSON.parse(raw) as { target?: string; state?: object }) : null;
    if (handoff?.target === path) state = handoff.state ?? null;
  } catch {
    // The game URL remains usable even if history state cannot be recovered.
  }
  const playId = fragment.get('play');
  if (playId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(playId)) {
    state = { ...state, ogmWasmPlayId: playId };
  }
  history.replaceState(state, '', target);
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
    } else if (apiOrigin && requestsIsolatedGameShell(pathname, new URLSearchParams(search))) {
      replacePlayDocument(new URL(pathname + search + hash, documentUrl));
    } else {
      reload();
    }
  });
}
