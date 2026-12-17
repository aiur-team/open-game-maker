import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { GmContext } from './command.js';
import { niceCapture } from './commands/run/index.js';
import { findGame, measureGameLoad } from './qa-game-load.js';
import { buildGameLoadReport, buildGamesCacheReport, type ResourceSample } from './qa-games-cache.js';

type Session = { origin: string; cookieName: string; cookie: string; game: string };

/**
 * `gm qa games-cache --browser webkit`: the same second-load gate in WebKit, the iPhone engine, with an on-disk profile
 * (#3356). WebKit has no CDP, so bytes come from Playwright's per-request sizes; a cache hit moves no body bytes.
 */
export async function measureGamesCacheInWebkit(ctx: GmContext, session: Session) {
  const verify = await import('@ogm/gm-verify');
  niceCapture();
  const slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir });
  const profile = await mkdtemp(join(tmpdir(), 'gm-games-cache-webkit-'));
  try {
    const context = await verify.launchWebkitProfile(profile, {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
    });
    try {
      await context.addCookies([{ name: session.cookieName, value: session.cookie, url: session.origin }]);
      const page = context.pages()[0] ?? (await context.newPage());
      const samples: Array<Promise<ResourceSample | null>> = [];
      page.on('requestfinished', (request) =>
        samples.push(
          (async () => {
            const response = await request.response();
            if (!response) return null;
            const sizes = await request.sizes();
            const body = Math.max(0, sizes.responseBodySize);
            return {
              url: request.url(),
              status: response.status(),
              transferSize: body,
              duration: Math.max(0, request.timing().responseEnd),
              cacheControl: (await response.headerValue('cache-control')) ?? null,
              cache: body === 0 ? 'cache (memory/disk unknown)' : 'network',
            } satisfies ResourceSample;
          })().catch(() => null),
        ),
      );
      const listImages = async (title: string) => {
        const tile = page.getByRole('button', {
          name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu'),
        });
        await tile.first().waitFor({ state: 'visible', timeout: 30_000 });
        await page.waitForLoadState('networkidle', { timeout: 30_000 });
        return page.evaluate((name) => {
          const target = [...document.querySelectorAll<HTMLElement>('.game-tile')].find((el) =>
            `${el.getAttribute('aria-label') ?? ''} ${el.innerText}`.toLowerCase().includes(name.toLowerCase()),
          );
          const image = (className: string) => {
            const found = [...(target?.querySelectorAll<HTMLImageElement>('img') ?? [])].find((candidate) =>
              candidate.classList.contains(className),
            );
            return found?.currentSrc || found?.src || undefined;
          };
          return { logo: image('game-logo'), thumbnail: image('game-cover-image') };
        }, title);
      };
      const settled = async () => (await Promise.all(samples.splice(0))).filter((sample) => !!sample);

      await page.goto(`${session.origin}/games`, { waitUntil: 'networkidle', timeout: 60_000 });
      const target = await findGame(page, session.game);
      await listImages(target.title);
      const firstList = await settled();
      await page.reload({ waitUntil: 'networkidle', timeout: 60_000 });
      const images = await listImages(target.title);
      const secondList = await settled();
      const firstLoad = await measureGameLoad(page, session.origin, target.id);
      await page.goto(`${session.origin}/games`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      const secondLoad = await measureGameLoad(page, session.origin, target.id);
      const pick = (list: ResourceSample[], url: string | undefined) => (url ? list.filter((s) => s.url === url) : []);
      return buildGamesCacheReport({
        game: session.game,
        ...(images.logo ? { logoUrl: images.logo } : {}),
        ...(images.thumbnail ? { thumbnailUrl: images.thumbnail } : {}),
        resources: [...pick(secondList, images.logo), ...pick(secondList, images.thumbnail)],
        firstResources: [...pick(firstList, images.logo), ...pick(firstList, images.thumbnail)],
        api: null,
        gameLoad: buildGameLoadReport(firstLoad, secondLoad),
      });
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
    slot.release();
  }
}
