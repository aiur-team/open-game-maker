import { healthFrameBuildMatches } from './qa-health-check.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Context = Awaited<ReturnType<Browser['newContext']>>;

/**
 * Opens a game through its link, as a player does who was sent one. The app then looks up the released version itself,
 * which can fail while the games list still opens the game (#3731). It throws what a player sees instead of the game,
 * and adds the game's requests that failed to `httpErrors`.
 */
export async function openGameLink(
  context: Context,
  { app, games, gameId, buildId }: { app: string; games: string; gameId: string; buildId: string },
  expectBuild: boolean,
  httpErrors: { url: string; method: string; status: number }[],
  timeout = 90_000,
): Promise<void> {
  // In a page of its own: leaving the running game would break off its requests, which can look like errors.
  const page = await context.newPage();
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().startsWith(`${app}/api/v1/games/${gameId}/`))
      httpErrors.push({ url: response.url(), method: response.request().method(), status: response.status() });
  });
  try {
    const end = Date.now() + timeout;
    await page.goto(`${app}/g/${gameId}`, { timeout });
    for (; ; await page.waitForTimeout(500)) {
      if (await page.getByRole('button', { name: 'Try again' }).isVisible())
        throw new Error('the link to the game shows Try again');
      const started = await page.evaluate(() =>
        ((window as unknown as { __playTrace?: { dir: string; t: string }[] }).__playTrace ?? []).some(
          ({ dir, t }) => dir === 'in' && (t === 'load.done' || t === 'load.frame'),
        ),
      );
      const matches = page.frames().map((frame) => healthFrameBuildMatches(frame.url(), games, gameId, buildId));
      if (started && (matches.includes(true) || (!expectBuild && matches.includes(false)))) return;
      if (started && matches.includes(false))
        throw new Error('the link to the game opened a different build than the one published');
      if (Date.now() >= end) throw new Error('the link to the game did not reach a ready first frame');
    }
  } finally {
    await page.close();
  }
}
