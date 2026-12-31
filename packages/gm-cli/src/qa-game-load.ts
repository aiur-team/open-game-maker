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
 * Resolves once the game is ready, no game file is downloading, and none has started or ended for `quietMs`; rejects
 * when `ready` does or `timeoutMs` after it. Not networkidle: games that stream music (ranged reads, left out here) or
 * keep a request open never reach it. Files are tracked from the call, so a download begun before ready still counts.
 */
export function waitForAssetQuiet(
  page: Page,
  ready: Promise<unknown>,
  quietMs = 1_000,
  timeoutMs = 30_000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = new Set<PageRequest>();
    let armed = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const rearm = () => {
      clearTimeout(quiet);
      if (armed && !open.size) quiet = setTimeout(() => finish(), quietMs);
    };
    const gameFile = (request: PageRequest) => isAssetRequest(request.url()) && !request.headers().range;
    const started = (request: PageRequest) => {
      if (!gameFile(request)) return;
      open.add(request);
      rearm();
    };
    const ended = (request: PageRequest) => {
      if (!gameFile(request)) return;
      open.delete(request);
      rearm();
    };
    const finish = (error?: unknown) => {
      clearTimeout(quiet);
      clearTimeout(deadline);
      page.off('request', started).off('requestfinished', ended).off('requestfailed', ended);
      if (error) reject(error);
      else resolve();
    };
    page.on('request', started).on('requestfinished', ended).on('requestfailed', ended);
    ready.then(() => {
      armed = true;
      deadline = setTimeout(() => finish(new Error('game files did not settle')), timeoutMs);
      rearm();
    }, finish);
  });
}

/** Open a game (its release, or one build) and wait until its authenticated frame is ready and its files settle. */
export async function openGame(page: Page, origin: string, gameId: string, buildId?: string): Promise<void> {
  const opening = new URL(`/g/${encodeURIComponent(gameId)}`, origin);
  opening.searchParams.set('test', '1');
  if (buildId) opening.searchParams.set('build', buildId);
  const navigated = page.goto(opening.href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const settled = waitForAssetQuiet(
    page,
    navigated.then(() =>
      page.waitForFunction(
        () => {
          const host = window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } };
          return host.__ogmHost?.game?.bridgeState === 'ready' && !!document.querySelector('iframe[title="Game"]');
        },
        null,
        { timeout: 60_000 },
      ),
    ),
  );
  settled.catch(() => undefined); // a failed goto is reported below as itself
  await navigated;
  try {
    await settled;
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
        /* A page makes a blob: address itself; reading it downloads nothing. */
        if (!response || response.fromServiceWorker() || request.url().startsWith('blob:')) return null;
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
