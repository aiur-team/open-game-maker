import { Hono } from 'hono';
import { crossOriginIsolationHeaders, isReservedGameSlug, requestsIsolatedGameShell } from '@ogm/contracts';

import type { ApiBindings, AppDeps } from '../app/types.js';
import { findVisibleGame } from '../games/games.js';
import { actorFromPrincipal } from '../accounts/actor.js';
import { findGameBySlugOrId } from '../games/slug.js';

const authorizationMediaType = 'application/vnd.ogm.web-shell-authorization';
const shellHeaders = { 'Cache-Control': 'no-store', Vary: 'Cookie, Accept' };

// These paths are also guarded by the client router; the server must reject a direct Player navigation first.
function creatorPage(path: string, query: URLSearchParams): boolean {
  return (
    /^\/new\/?$/iu.test(path) ||
    /^\/admin(?:\/.*)?$/iu.test(path) ||
    /^\/live\/[^/]+\/[^/]+\/?$/iu.test(path) ||
    (/^\/g\/[^/]+\/?$/iu.test(path) && query.get('mode') === 'edit') ||
    /^\/game\/[^/]+\/review\/[^/]+\/?$/iu.test(path) ||
    /^\/[^/]+\/(?:edit|review)(?:\/.*)?$/iu.test(path) ||
    /^\/g\/[^/]+\/(?:versions|releases|merge|resources)(?:\/.*)?$/iu.test(path)
  );
}

const shells = new WeakMap<AppDeps, { html: string; sequence: number }>();
let nextSequence = 0;
async function refreshShell(deps: AppDeps): Promise<string | undefined> {
  const start = Date.now();
  const sequence = ++nextSequence;
  try {
    const response = await fetch(new URL('/', deps.config.appOrigin), {
      signal: AbortSignal.timeout(1500),
      redirect: 'error',
    });
    if (!response.ok) return undefined;
    const html = await response.text();
    if ((shells.get(deps)?.sequence ?? 0) < sequence) shells.set(deps, { html, sequence });
    return html;
  } catch {
    return undefined;
  } finally {
    deps.log({ event: 'web-shell-fetch', durationMs: Date.now() - start });
  }
}

const routes = new Hono<ApiBindings>().get('/*', async (c) => {
  const url = new URL(c.req.url);
  let path: string;
  try {
    path = decodeURI(url.pathname.replace(/^\/api\/v1\/web-shell/u, ''));
  } catch {
    return c.text('Bad Request', 400, { 'Cache-Control': 'no-store' });
  }
  const showcaseId = /^\/g\/showcase\/([^/]+)\/*$/iu.exec(path)?.[1]?.toLowerCase();
  // Let the client redirect retired showcase links. Real game subroutes keep their access checks.
  const retiredShowcase =
    showcaseId !== undefined &&
    !['assets', 'merge', 'play', 'releases', 'resources', 'review-play-test', 'versions'].includes(showcaseId);
  const principal = c.get('principal');
  if (principal.kind === 'user' && principal.capability === 'player' && !retiredShowcase) {
    const gamePath = /^\/g\/([^/]+)(?:\/|$)/iu.exec(path);
    const directGame = gamePath ? findGameBySlugOrId(c.get('deps').db, gamePath[1]!) : null;
    const alias = /^\/(?:play\/([^/]+)|([^/]+)(?:\/play)?)\/?$/iu.exec(path);
    const ref = alias?.[1] ?? alias?.[2];
    const game =
      ref && (alias?.[1] || !isReservedGameSlug(ref.toLowerCase())) ? findGameBySlugOrId(c.get('deps').db, ref) : null;
    const visible = (id: string) => {
      try {
        findVisibleGame(c.get('deps').db, id, actorFromPrincipal(principal));
        return true;
      } catch {
        return false;
      }
    };
    if (
      creatorPage(path, url.searchParams) ||
      (gamePath && !(directGame && visible(directGame.id))) ||
      (game && !visible(game.id))
    ) {
      return c.text('Forbidden', 403, shellHeaders);
    }
  }
  const headers = {
    ...shellHeaders,
    ...(requestsIsolatedGameShell(path, url.searchParams) ? crossOriginIsolationHeaders : {}),
  };
  // The preview serves its own HTML with the same isolation policy after this authorization check.
  if (c.req.header('Accept') === authorizationMediaType) return c.body(null, 204, headers);

  const deps = c.get('deps');
  const html = (await refreshShell(deps)) ?? shells.get(deps)?.html;
  if (html === undefined) return c.text('Application unavailable', 503, { 'Cache-Control': 'no-store' });
  return new Response(html, {
    status: 200,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  });
});

export default routes;
