import type { GameLoadSample } from './qa-games-cache.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type PageRequest = Awaited<ReturnType<Page['waitForRequest']>>;

export const findGameId = (page: Page, game: string) =>
  page.evaluate(async (slug) => {
    const gamesResponse = await fetch('/api/v1/games');
    if (!gamesResponse.ok) throw new Error(`games list returned HTTP ${gamesResponse.status}`);
    const gamesBody = (await gamesResponse.json()) as { games?: Array<{ id: string; slug: string }> };
    const selected = gamesBody.games?.find((item) => item.slug === slug);
    if (!selected) throw new Error(`game "${slug}" was not found in the games list`);
    return selected.id;
  }, game);

/** Open a game (its release, or one build) and wait until its authenticated frame is ready and the network is idle. */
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
    await page.waitForLoadState('networkidle', { timeout: 30_000 });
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
