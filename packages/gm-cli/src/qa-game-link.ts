import { healthFrameBuildMatches } from './qa-health-check.js';
import { samplePlayFrames } from './qa-play-frame-rate.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Context = Awaited<ReturnType<Browser['newContext']>>;
type Page = Awaited<ReturnType<Context['newPage']>>;

/** The link's game never started. A starved host looks the same, so `sample` reads the frame rate of its frame. */
export class GameLinkStalled extends Error {
  readonly sample: (() => Promise<number>) | undefined;
  constructor(sample: (() => Promise<number>) | undefined) {
    super('the link to the game did not reach a ready first frame');
    this.sample = sample;
  }
}

/** Listeners for one page that another page can be given as well. */
export function pageWatch(first: Page) {
  const listeners: Parameters<Page['on']>[] = [];
  const on = ((...args: Parameters<Page['on']>) => {
    listeners.push(args);
    first.on(...args);
  }) as unknown as Page['on'];
  const follow = (next: Page) => listeners.forEach((args) => next.on(...args));
  return { on, follow };
}

/**
 * A blank page for the game's link. It opens before the running game's page closes, and the game closes before the link
 * is opened, so that the host never runs two games at once.
 */
export async function linkPage(context: Context, running: Page): Promise<Page> {
  const page = await context.newPage();
  await running.close();
  return page;
}

/**
 * Opens a game through its link in `page`, as a player does who was sent one. The app then looks up the released version
 * itself, which can fail while the games list still opens the game (#3731). It throws what the player sees instead of
 * the game. The page stays open, so that the caller can take a picture of it.
 */
export async function openGameLink(
  page: Page,
  { app, games, gameId, buildId }: { app: string; games: string; gameId: string; buildId: string },
  expectBuild: boolean,
  timeout = 150_000,
): Promise<void> {
  const end = Date.now() + timeout;
  await page.goto(`${app}/g/${gameId}`, { timeout });
  const match = (url: string) => healthFrameBuildMatches(url, games, gameId, buildId);
  for (; ; await page.waitForTimeout(500)) {
    if (await page.getByRole('button', { name: 'Try again' }).isVisible())
      throw new Error('the link to the game shows Try again');
    const started = await page.evaluate(() =>
      ((window as unknown as { __playTrace?: { dir: string; t: string }[] }).__playTrace ?? []).some(
        ({ dir, t }) => dir === 'in' && (t === 'load.done' || t === 'load.frame'),
      ),
    );
    const frame = page.frames().find((candidate) => match(candidate.url()) !== undefined);
    if (started && frame) {
      if (expectBuild && !match(frame.url()))
        throw new Error('the link to the game opened a different build than the one published');
      return;
    }
    if (Date.now() >= end) throw new GameLinkStalled(frame && (() => frame.evaluate(samplePlayFrames)));
  }
}
