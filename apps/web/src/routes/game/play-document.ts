import { requestsIsolatedGameShell } from '@ogm/contracts/browser';
import { matchPath } from 'react-router';

import type { AppRouter } from '../../app/router';

const gameRoute = { path: '/g/:gameId', end: false };

/** A new document is required to change cross-origin isolation. */
export function replacePlayDocument(url: URL): void {
  window.location.replace(url.href);
}

export function watchPlayDocument(router: Pick<AppRouter, 'subscribe'>, documentUrl: URL, reload: () => void): void {
  const isolatedGameId = requestsIsolatedGameShell(documentUrl.pathname, documentUrl.searchParams)
    ? matchPath(gameRoute, documentUrl.pathname)?.params.gameId
    : undefined;
  router.subscribe(({ location: { pathname, search } }) => {
    if (isolatedGameId !== undefined) {
      if (matchPath(gameRoute, pathname)?.params.gameId === isolatedGameId) return;
    } else if (!requestsIsolatedGameShell(pathname, new URLSearchParams(search))) {
      return;
    }
    // React Router has already updated the URL and history state. Reload the destination entry in place.
    reload();
  });
}
