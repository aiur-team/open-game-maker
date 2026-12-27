import type { GameLoadSample } from './qa-games-cache.js';
import { listArtReport, type ListArtReport, type ListedArt } from './qa-list-art.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type PageRequest = Awaited<ReturnType<Page['waitForRequest']>>;

/** The listed game named by its id, slug or title (any case): tiles are labelled by title, not slug (#3356). */
export const findGame = (page: Page, game: string) =>
  page
    .evaluate(async (name) => {
      const gamesResponse = await fetch('/api/v1/games');
      if (!gamesResponse.ok) throw new Error(`games list returned HTTP ${gamesResponse.status}`);
      const gamesBody = (await gamesResponse.json()) as { games?: Array<{ id: string; slug: string; title?: string }> };
      const wanted = name.toLowerCase();
      const selected = gamesBody.games?.find(
        (item) => item.id === name || item.slug.toLowerCase() === wanted || item.title?.toLowerCase() === wanted,
      );
      if (!selected) throw new Error(`game "${name}" was not found in the games list`);
      return { id: selected.id, title: selected.title || selected.slug };
    }, game)
    .then(({ id, title }) => ({
      id,
      title,
      // A tile's accessible name starts with its title, then ':' or ',': "Blobs" must not match "Blobs VS Blocks".
      label: `^${title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:[:,]|$)`,
    }));

/** A game file: artifact bytes on the app origin, or a build's file or shared hashed asset on the games origin. */
export const isAssetRequest = (url: string) =>
  /^\/api\/v1\/artifacts\/|^\/g\/[^/]+\/[^/]+\/|^\/a\/[0-9a-f]{64}\./u.test(new URL(url).pathname);

/**
 * Resolves once no game file request has started or ended for `quietMs`; rejects after `timeoutMs`. Not networkidle:
 * games that stream music or keep a request open never reach it.
 */
export function waitForAssetQuiet(page: Page, quietMs = 1_000, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve, reject) => {
    let quiet = setTimeout(() => finish(), quietMs);
    const deadline = setTimeout(() => finish(new Error('game files did not settle')), timeoutMs);
    const touch = (request: PageRequest) => {
      if (!isAssetRequest(request.url())) return;
      clearTimeout(quiet);
      quiet = setTimeout(() => finish(), quietMs);
    };
    const finish = (error?: Error) => {
      clearTimeout(quiet);
      clearTimeout(deadline);
      page.off('request', touch).off('requestfinished', touch).off('requestfailed', touch);
      if (error) reject(error);
      else resolve();
    };
    page.on('request', touch).on('requestfinished', touch).on('requestfailed', touch);
  });
}

/** Open a game (its release, or one build) and wait until its authenticated frame is ready and its files settle. */
export async function openGame(page: Page, origin: string, gameId: string, buildId?: string): Promise<void> {
  const opening = new URL(`/g/${encodeURIComponent(gameId)}`, origin);
  opening.searchParams.set('test', '1');
  if (buildId) opening.searchParams.set('build', buildId);
  await page.goto(opening.href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  try {
    await page.waitForFunction(
      () => {
        const host = window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } };
        return host.__ogmHost?.game?.bridgeState === 'ready' && !!document.querySelector('iframe[title="Game"]');
      },
      null,
      { timeout: 60_000 },
    );
    await waitForAssetQuiet(page);
  } catch {
    throw new Error(`authenticated frame or network measurement unavailable for ${buildId ?? 'the release'}`);
  }
}

/** Every response body and header byte one game open moved, frames included; cache hits move none. */
export async function measureGameLoad(page: Page, origin: string, gameId: string): Promise<GameLoadSample[]> {
  const samples: Promise<GameLoadSample | null>[] = [];
  const record = (request: PageRequest) =>
    samples.push(
      (async () => {
        const response = await request.response();
        if (!response || response.fromServiceWorker()) return null;
        const sizes = await request.sizes();
        const url = new URL(request.url());
        return {
          url: url.origin + url.pathname,
          bytes: Math.max(0, sizes.responseBodySize) + Math.max(0, sizes.responseHeadersSize),
        };
      })().catch(() => null),
    );
  page.on('requestfinished', record);
  try {
    await openGame(page, origin, gameId);
  } finally {
    page.off('requestfinished', record);
  }
  return (await Promise.all(samples)).filter((sample): sample is GameLoadSample => !!sample);
}

/** Checks the art of the live list against what this browser downloaded in all its visits. */
export async function measureListArt(
  page: Page,
  seen: ReadonlyMap<string, readonly { transferSize: number }[]>,
): Promise<ListArtReport> {
  const list = await page.evaluate(async () => (await (await fetch('/api/v1/games')).json()) as { games: unknown });
  return listArtReport(list.games as ListedArt[], seen);
}
