import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, BrowserContextOptions } from 'playwright';

import { launchScopedProfile } from './browser-scope.js';
import { acquireSlot } from './semaphore.js';

/** Where one QA account's HTTP cache is kept between runs. */
export type QaCache = { root: string; account: string };

export type QaContext = {
  context: BrowserContext;
  /** `off`: not asked for. `cold` or `warm`: kept on disk, empty or filled. `unavailable`: asked for, ran without. */
  cache: 'off' | 'cold' | 'warm' | 'unavailable';
  /** Fail every request to a matching URL that is not a GET or HEAD, in every frame, with the cache left on. */
  blockWrites(match: (url: URL) => boolean): Promise<void>;
};

const CACHE_BYTES = 512 * 1024 * 1024;
const isRead = (method: string) => method === 'GET' || method === 'HEAD';

/**
 * Empty a Chromium profile except for its HTTP cache. This keeps one known directory instead of deleting known ones, so
 * storage a later Chromium adds is wiped too: cookies, local and session storage, IndexedDB, Cache Storage, service
 * workers, permissions and history all go.
 */
export function keepOnlyHttpCache(profile: string): 'cold' | 'warm' {
  const site = join(profile, 'Default');
  for (const name of readdirSync(profile))
    if (name !== 'Default') rmSync(join(profile, name), { recursive: true, force: true });
  if (!existsSync(site)) return 'cold';
  for (const name of readdirSync(site))
    if (name !== 'Cache') rmSync(join(site, name), { recursive: true, force: true });
  return existsSync(join(site, 'Cache')) ? 'warm' : 'cold';
}

async function openCached(browser: Browser, options: BrowserContextOptions, cache: QaCache): Promise<QaContext> {
  const dir = join(cache.root, `${browser.browserType().name()}-${cache.account.replaceAll(/[^\w-]/gu, '_')}`);
  const profile = join(dir, 'profile');
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  // Two browsers cannot share a profile. The short wait covers the previous context's lock being released.
  const lock = await acquireSlot({ runtimeDir: dir, slots: 1, waitMs: 5_000 });
  let context: BrowserContext | undefined;
  try {
    const state = keepOnlyHttpCache(profile);
    context = await launchScopedProfile(browser, profile, options, [`--disk-cache-size=${CACHE_BYTES}`]);
    const opened = context;
    const blocked: ((url: URL) => boolean)[] = [];
    /*
     * Every read asks the server whether its kept copy is still current (a 304 costs no body). So a new deploy, a changed
     * API answer and a file the deploy lost all show at once, as they do for a new player. Playwright routing would turn
     * the cache off; this browser-wide interception does not, and it covers cross-site frames.
     */
    const session = await opened.browser()!.newBrowserCDPSession();
    session.on('Fetch.requestPaused', ({ requestId, request }) => {
      const names = Object.keys(request.headers).map((name) => name.toLowerCase());
      const answer = !isRead(request.method)
        ? blocked.some((match) => match(new URL(request.url)))
          ? session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
          : session.send('Fetch.continueRequest', { requestId })
        : session.send('Fetch.continueRequest', {
            requestId,
            ...(names.includes('cache-control')
              ? {}
              : {
                  headers: [
                    ...Object.entries(request.headers).map(([name, value]) => ({ name, value })),
                    { name: 'Cache-Control', value: 'max-age=0' },
                  ],
                }),
          });
      void answer.catch(() => undefined); // The page or browser closed while the request waited.
    });
    await session.send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });

    const close = opened.close.bind(opened);
    let closing: Promise<void> | undefined;
    opened.close = (reason) =>
      (closing ??= close(reason).finally(() => {
        // Leave no session cookie on disk between runs.
        try {
          keepOnlyHttpCache(profile);
        } finally {
          lock.release();
        }
      }));
    // A check's deadline closes the browser it launched; the cached one must stop with it.
    browser.once('disconnected', () => void opened.close().catch(() => undefined));
    return {
      context: opened,
      cache: state,
      blockWrites: (match) => {
        blocked.push(match);
        return Promise.resolve();
      },
    };
  } catch (error) {
    await context?.close().catch(() => undefined);
    lock.release();
    throw error;
  }
}

/**
 * A new player's browser context for one check. With `cache`, Chromium keeps its HTTP cache on disk for that QA account
 * and nothing else (#3033). WebKit has no equivalent interception, so it always starts empty. Do not add
 * `context.route()` to a cached context: Playwright turns the HTTP cache off while a route is set.
 */
export async function openQaContext(
  browser: Browser,
  options: BrowserContextOptions,
  cache?: QaCache,
): Promise<QaContext> {
  let state: QaContext['cache'] = 'off';
  if (cache && browser.browserType().name() === 'chromium') {
    try {
      return await openCached(browser, options, cache);
    } catch {
      state = 'unavailable'; // Another run holds the profile, or the disk refused it: check without a cache.
    }
  }
  const context = await browser.newContext(options);
  return {
    context,
    cache: state,
    blockWrites: async (match) => {
      await context.route(match, (route) =>
        isRead(route.request().method()) ? route.fallback() : route.abort('blockedbyclient'),
      );
    },
  };
}
