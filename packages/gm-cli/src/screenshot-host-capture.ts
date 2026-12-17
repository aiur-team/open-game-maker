import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { UsageError, type GmContext } from './command.js';
import { hostEnv, request } from './commands/publish/index.js';
import { hostedBuild, QaSessionRequiredError } from './qa-hosted.js';
import { withBrowser } from './qa.js';
import { captureScreenshots, withoutUrls, type ScreenshotBuild } from './screenshot-freshness.js';
import { screenshotGame } from './screenshot-live.js';

export { QaSessionRequiredError as ScreenshotSessionError } from './qa-hosted.js';

/** Capture the serving build through the signed-in shell, using its registered game ID in both routes. */
export async function captureHostedScreenshot(
  ctx: GmContext,
  root: string,
  slug: string,
  gameId: string,
  build: ScreenshotBuild,
  listed: boolean,
): Promise<void> {
  const env = hostEnv(ctx, ctx.home ?? '');
  const origin = ctx.env?.OGM_GAMES_ORIGIN ?? env.OGM_GAMES_ORIGIN ?? '';
  const url = `${origin.replace(/\/$/, '')}/g/${encodeURIComponent(gameId)}/${build.id}/`;
  const app = URL.canParse(url) ? hostedBuild(ctx, url, listed ? 'player' : undefined) : undefined;
  if (!app) throw new UsageError('capture needs the games origin', 'set OGM_GAMES_ORIGIN in api.env');
  const play = new URL(app.url);
  const game = new URL(`/api/v1/games/${encodeURIComponent(gameId)}`, play);
  const { status } = await request(game.href, {
    headers: { cookie: `${app.cookie.name}=${app.cookie.value}` },
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    // Request errors can include the Cookie header when validation fails.
    throw new Error('could not reach signed-in game details');
  });
  if (status === 401) throw new QaSessionRequiredError(listed);
  if (status !== 200) throw new Error(`QA ${listed ? 'player' : 'maker'} could not open game details (HTTP ${status})`);

  if (build.releaseId) {
    // The public play route serves the active release. qaOpen still verifies the exact frame.
    play.searchParams.delete('build');
    play.searchParams.set('mode', 'play');
  }
  // Each viewport starts fresh without opening a shared save lease.
  play.searchParams.set('test', '1');
  play.searchParams.set('fresh', '1');

  await captureScreenshots(
    root,
    slug,
    build.id,
    build.gitSha,
    async (dir, views) => {
      const { qaOpen } = await import('@ogm/gm-verify');
      const result = await withBrowser(ctx, (browser) =>
        qaOpen(browser, url, {
          outDir: dir,
          viewports: views,
          timeoutMs: 180_000,
          app: { ...app, url: play.href, waitForLoading: true },
        }),
      )
        .catch((error: unknown) => {
          // Keep granted frame URLs out of the printed error.
          throw new Error(`hosted screenshot capture failed: ${withoutUrls(String(error))}`);
        })
        .finally(() => {
          // The report can name granted frame URLs.
          rmSync(join(dir, 'qa-open.json'), { force: true });
        });
      if (result.viewports.some((view) => view.sessionRequired)) throw new QaSessionRequiredError(listed);
      if (result.verdict !== 'pass') return result;

      const current = await screenshotGame(ctx, slug);
      if (
        current?.gameId !== gameId ||
        current.build?.id !== build.id ||
        current.build.gitSha !== build.gitSha ||
        current.build.releaseId !== build.releaseId
      )
        throw new Error('the serving build changed during screenshot capture');
      return result;
    },
    build.releaseId ?? undefined,
  );
}
