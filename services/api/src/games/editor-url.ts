import type { AppDeps } from '../app/types.js';
import { buildOfCode } from '../short-codes/builds.js';
import { findGameBySlugOrId } from './slug.js';

/*
 * The in-app link to one build: the game's editor page on the app's own origin, so a tap on a phone's home-screen app
 * stays in the app. Never the games origin, which opens the browser. A scenario starts the build at that moment.
 */
export function editorBuildUrl(appOrigin: string, gameId: string, buildId: string, scenario?: string): string {
  const url = new URL(`/g/${encodeURIComponent(gameId)}`, appOrigin);
  url.searchParams.set('mode', 'edit');
  url.searchParams.set('build', buildId);
  if (scenario) url.searchParams.set('scenario', scenario);
  return url.toString();
}

/* One playable slice: only that build, started in that scenario, which a review card embeds (#1281). */
export function sliceUrl(appOrigin: string, gameId: string, buildId: string, scenario: string): string {
  const url = new URL(`/g/${encodeURIComponent(gameId)}/play`, appOrigin);
  url.searchParams.set('build', buildId);
  url.searchParams.set('scenario', scenario);
  return url.toString();
}

/* The preview build of one commit, started in the reviewed scenario: a live round's card plays it in place (#5213). */
export function previewPlayUrl(
  appOrigin: string,
  gameId: string,
  ticket: string,
  buildId: string,
  scenario?: string,
): string {
  const url = new URL(`/g/${encodeURIComponent(gameId)}/review-play-test`, appOrigin);
  url.searchParams.set('build', buildId);
  url.searchParams.set('preview', ticket);
  if (scenario) url.searchParams.set('scenario', scenario);
  return url.toString();
}

/* The app's address of this path: for `/<game>/build/<code>` the long link of that build, else the path as it is. */
export function longBuildLink(deps: AppDeps, game: { id: string }, path: string): URL {
  /* Joined, not resolved: a path that starts with two slashes must not name another host. */
  const link = new URL(`${new URL(deps.config.appOrigin).origin}${path}`);
  const [, slug, code] = /^\/([^/]+)\/build\/([^/]+)\/?$/u.exec(link.pathname) ?? [];
  const build =
    slug && findGameBySlugOrId(deps.db, slug)?.id === game.id ? buildOfCode(deps, game.id, code!) : undefined;
  if (!build) return link;
  const rest = new URLSearchParams(link.search);
  rest.delete('build');
  const long = new URL(`/g/${encodeURIComponent(game.id)}`, link);
  long.search = new URLSearchParams([['build', build], ...rest]).toString();
  return long;
}
