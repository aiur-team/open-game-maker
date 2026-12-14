import { gameHeaders, webTierSchema, type Profile, type Tier, type ViewId, type WebTier } from '@ogm/contracts';
import {
  chromium,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Frame,
  type Page,
  type Request,
} from 'playwright';

import { launchScoped } from './browser-scope.js';
import { ConsoleCollector } from './console.js';
import { watchCspViolations } from './csp.js';
import { HookDriver } from './hooks.js';
import { MUTE_AUDIO_ARGS, MUTED_AUDIO_ENV } from './mute.js';
import { SOFTWARE_RENDERER, type ViewportName } from './report.js';

export const GPU_ARGS = ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'];
export const SOFTWARE_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
export const READY_TIMEOUT_MS = 180_000;

export const VIEWPORTS: Record<ViewportName, BrowserContextOptions> = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  'phone-landscape': { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  tablet: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  'tablet-landscape': { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

/** Portable standard §7, with the Mini Flip panel dimensions from HX-03. */
export const PROFILE_VIEWPORTS = {
  mini: [
    { width: 752, height: 560 },
    { width: 640, height: 480 },
  ],
  'handheld-linux': [
    { width: 640, height: 480 },
    { width: 1280, height: 720 },
  ],
  'handheld-android': [
    { width: 640, height: 480 },
    { width: 1920, height: 1080 },
  ],
  deck: [{ width: 1280, height: 800 }],
} as const satisfies Record<Exclude<Profile, 'web'>, readonly { width: number; height: number }[]>;

const PAST_PAUSE = 'Cannot fast-forward to the past';

/**
 * Pauses the page's installed clock a little ahead of its own time. The page clock keeps running while the target is
 * read and sent back, so under host load the target can already be past by the time Playwright applies it (#2366).
 * On that error it reads the page time afresh and tries again, doubling the lead each time.
 */
export async function pauseClockAhead(
  page: Pick<Page, 'evaluate'> & { clock: Pick<Page['clock'], 'pauseAt'> },
  leadMs = 100,
  attempts = 6,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now + leadMs);
      return;
    } catch (error) {
      if (attempt >= attempts || !(error instanceof Error) || !error.message.includes(PAST_PAUSE)) throw error;
      leadMs *= 2;
    }
  }
}

export function isSoftware(renderer: string): boolean {
  return SOFTWARE_RENDERER.test(renderer);
}

export function launch(
  software: boolean,
  disableGpuCompositing = false,
  handleSIGINT = true,
  extraArgs: readonly string[] = [],
): Promise<Browser> {
  const args = software
    ? [...SOFTWARE_ARGS, ...(disableGpuCompositing ? ['--disable-gpu-compositing'] : [])]
    : GPU_ARGS;
  return launchScoped(chromium, { headless: true, args: [...args, ...MUTE_AUDIO_ARGS, ...extraArgs], handleSIGINT });
}

/** Headless WebKit, the engine behind every iPhone browser, with no sound server so it plays nothing aloud. */
export function launchWebkit(): Promise<Browser> {
  // eslint-disable-next-line no-restricted-properties -- the browser inherits the caller's whole environment (DISPLAY, PATH)
  return launchScoped(webkit, { headless: true, env: { ...process.env, ...MUTED_AUDIO_ENV } });
}

/** The WebGL `UNMASKED_RENDERER_WEBGL` string available to the selected page or frame. */
export async function rendererString(target: Page | Frame): Promise<string> {
  return target.evaluate(() => {
    const gl = (document.createElement('canvas').getContext('webgl2') ??
      document.createElement('canvas').getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return 'no WebGL';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  });
}

/** `?build=test&capture=1&tier=` on top of the caller's query. */
export function gameUrl(url: string, tier: WebTier): string {
  const target = new URL(url);
  target.searchParams.set('build', 'test');
  target.searchParams.set('capture', '1');
  target.searchParams.set('tier', tier);
  return target.href;
}

/**
 * The shell a run captures the game in: a page that mounts the game in an iframe on another origin. Either the host
 * frame (`hostFrameUrl`, the build served as its own games origin), or the signed-in app's `/play/<slug>` page with
 * `storageState`, where every request the app makes for a game build (`/g/<gameId>/<buildId>/<file>` on the games
 * origin) is answered from `localUrl`, the local build. Either way the stills show the menu, Pause and touch overlay
 * around the build under test.
 */
export type AppFrame = {
  /** The shell page: the host frame, or `https://<app origin>/play/<slug>`. */
  url: string;
  /** The real app only: a Playwright storage state of a signed-in account (ops/bin/ogm-qa-signin on the host). */
  storageState?: string;
  /** The real app only: the loopback server of the local build, which stands in for the games origin. */
  localUrl?: string;
};

/** The capture shell forwards query parameters to the frame of a local web or portable build. */
export function hostFrameUrl(shellUrl: string, gamesUrl: string, tier: Tier, title: string): string {
  const url = new URL('host-shell.html', shellUrl);
  url.searchParams.set('games', gamesUrl);
  url.searchParams.set('tier', tier);
  url.searchParams.set('title', title);
  return url.href;
}

/** A game build file on the games origin: `/g/<gameId>/<buildId>/<file>`. The app's own `/g/<gameId>` page has no file. */
export const GAME_FILE = /^\/g\/[^/]+\/[^/]+\/(.*)$/;
export const AUTHENTICATED_FRAME = /^\/frame-bootstrap\/([^/]+)\/([^/]+)\/index\.html$/u;
export const LEGACY_FRAME = /^\/d\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/[A-Za-z0-9_-]{43,2048}\/index\.html$/u;

/**
 * Serves the games origin from the local build: `/g/<gameId>/<buildId>/<file>` is `<file>`, and once that origin is
 * known any other path on it (a test build loads `/assets/...` from the root) is the same path in the local build.
 */
export async function routeGameToLocal(context: BrowserContext, app: AppFrame & { localUrl: string }): Promise<void> {
  const appOrigin = new URL(app.url).origin;
  let gamesOrigin: string | undefined;
  // The app authenticates the frame and then fetches each asset from its own origin.
  // Replace only byte responses, retaining the real app's binding and bootstrap flow.
  await context.route(
    (url) => url.origin === appOrigin && /^\/api\/v1\/artifacts\/bytes\/[^/]+\/[^/]+\/.+/u.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.method() !== 'GET' && request.method() !== 'HEAD') return route.fallback();
      const url = new URL(request.url());
      const match = /^\/api\/v1\/artifacts\/bytes\/[^/]+\/[^/]+\/(.+)$/u.exec(url.pathname);
      if (!match) return route.fallback();
      const local = new URL(match[1]!, app.localUrl);
      if (local.origin !== new URL(app.localUrl).origin || !local.pathname.startsWith(new URL(app.localUrl).pathname))
        return route.fulfill({ status: 403, body: 'invalid local build path' });
      const range = request.headers()['range'];
      const response = await fetch(local, {
        method: request.method(),
        redirect: 'manual',
        ...(range ? { headers: { range } } : {}),
      });
      const headers: Record<string, string> = {
        'content-type': 'application/octet-stream',
        'x-ogm-asset-content-type': response.headers.get('content-type') ?? 'application/octet-stream',
        'x-ogm-transformed-integrity': 'identity',
        'cache-control': 'no-store',
      };
      for (const name of [
        'content-range',
        'accept-ranges',
        ...(response.headers.has('content-encoding') ? [] : ['content-length']),
      ]) {
        const value = response.headers.get(name);
        if (value) headers[name] = value;
      }
      return route.fulfill({
        status: response.status,
        headers,
        body: request.method() === 'HEAD' ? '' : Buffer.from(await response.arrayBuffer()),
      });
    },
  );
  await context.route(
    (url) => url.origin !== appOrigin && (GAME_FILE.test(url.pathname) || url.origin === gamesOrigin),
    async (route) => {
      const url = new URL(route.request().url());
      const file = GAME_FILE.exec(url.pathname)?.[1];
      if (file !== undefined) gamesOrigin = url.origin;
      const path = file ?? url.pathname.slice(1);
      const local = new URL(path === '' ? 'index.html' : path, app.localUrl);
      if (local.origin !== new URL(app.localUrl).origin) {
        await route.fulfill({ status: 403, body: 'invalid local build path' });
        return;
      }
      local.search = url.search;
      const response = await fetch(local);
      await route.fulfill({
        status: response.status,
        headers: {
          ...gameHeaders(appOrigin),
          'content-type': response.headers.get('content-type') ?? 'application/octet-stream',
        },
        body: Buffer.from(await response.arrayBuffer()),
      });
    },
  );
}

/**
 * Before the game's scripts run, its frame's address gains the capture parameters (`gameUrl`), so the SDK installs the
 * test hooks inside the app shell too. The app frame itself is left alone.
 */
export function captureParams({ appOrigin, tier }: { appOrigin: string; tier: WebTier }): void {
  const here = new URL(location.href);
  if (
    here.origin === appOrigin ||
    (!/^\/g\/[^/]+\/[^/]+\//u.test(here.pathname) &&
      !/^\/frame-bootstrap\/[^/]+\/[^/]+\/index\.html$/u.test(here.pathname))
  )
    return;
  here.searchParams.set('build', 'test');
  here.searchParams.set('capture', '1');
  here.searchParams.set('tier', tier);
  history.replaceState(history.state, '', here.href);
}

export type GameFrameSelection = { allowLegacy?: boolean; expectedBuildUrl?: string };

/** The game's frame inside the app shell, once the app has mounted it. */
export async function gameFrame(
  page: Page,
  appOrigin: string,
  timeoutMs: number,
  options: GameFrameSelection = {},
): Promise<Frame> {
  const expected = options.expectedBuildUrl ? new URL(options.expectedBuildUrl) : undefined;
  const [, , gameId, buildId] = expected?.pathname.split('/') ?? [];
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const frame = page.frames().find((candidate) => {
      try {
        const url = new URL(candidate.url());
        if (url.origin === appOrigin) return false;
        const authenticated = AUTHENTICATED_FRAME.exec(url.pathname);
        const legacy = options.allowLegacy ? LEGACY_FRAME.exec(url.pathname) : null;
        if (!expected) return authenticated !== null || legacy !== null || GAME_FILE.test(url.pathname);
        if (url.origin !== expected.origin) return false;
        const match = authenticated ?? legacy;
        return match
          ? match[1] === gameId && match[2] === buildId
          : options.allowLegacy === true && url.pathname === `/g/${gameId}/${buildId}/index.html`;
      } catch {
        return false;
      }
    });
    if (frame) return frame;
    if (Date.now() >= deadline) {
      const signIn = await page
        .getByText(/sign in/i)
        .first()
        .isVisible()
        .catch(() => false);
      throw new Error(
        signIn
          ? `the app showed Sign in at ${page.url()}: the storage state is signed out; mint a new one with ops/bin/ogm-qa-signin`
          : `the app at ${page.url()} mounted no ${expected ? `frame for game ${gameId}, build ${buildId}` : 'game frame'} within ${timeoutMs} ms`,
      );
    }
    await page.waitForTimeout(200);
  }
}

export type OpenGameOptions = {
  viewport: ViewportName;
  tier: WebTier;
  rig?: ViewId;
  /** Shared across viewports so one report counts each message once per occurrence. */
  console?: ConsoleCollector;
  readyTimeoutMs?: number;
  contextOptions?: BrowserContextOptions;
  /** Record SDK sound requests against the deterministic game clock. */
  trailerAudio?: boolean;
  /** Capture inside the app shell instead of the bare game page. */
  app?: AppFrame;
  /** Observe completed page requests from before navigation. */
  onRequestFinished?: (request: Request) => void;
  onRequest?: (request: Request) => void;
  onRequestFailed?: (request: Request) => void;
};

export type OpenedGame = {
  page: Page;
  /** The page or, inside the app shell, the game's frame: where the hooks and the canvas live. */
  game: Page | Frame;
  hooks: HookDriver;
  renderer: string;
  software: boolean;
  console: ConsoleCollector;
  close(): Promise<void>;
};

/**
 * Opens the game at `url` in a fresh context and waits for `window.__gm.ready` (or the `__ready` alias). A page error
 * before ready rejects at once with its text instead of waiting out the timeout (the capture.mjs rule).
 */
export async function openGame(browser: Browser, url: string, options: OpenGameOptions): Promise<OpenedGame> {
  webTierSchema.parse(options.tier);
  const app = options.app;
  const context = await browser.newContext({
    ...VIEWPORTS[options.viewport],
    ...options.contextOptions,
    ...(app?.storageState ? { storageState: app.storageState } : {}),
    /* A service worker would answer game requests before the local-build route sees them. */
    ...(app?.localUrl ? { serviceWorkers: 'block' as const } : {}),
  });
  const collector = options.console ?? new ConsoleCollector();
  let failEarly: (error: Error) => void = () => {};
  const early = new Promise<never>((_, reject) => {
    failEarly = reject;
  });
  early.catch(() => {});
  let ready = false;
  /* The games host's CSP blocks what a player's browser blocks; a capture that hides it proves nothing. */
  await watchCspViolations(
    context,
    (text) => {
      collector.add('error', text);
      if (!ready) failEarly(new Error(`page failed before ready: ${text}`));
    },
    app ? new URL(app.url).origin : undefined,
  );
  if (options.trailerAudio) {
    await context.addInitScript(() => {
      (window as unknown as { __gmTrailerAudio: unknown }).__gmTrailerAudio = {
        timeMs: 0,
        events: [],
        unsupported: [],
      };
    });
  }
  if (app?.localUrl) {
    await routeGameToLocal(context, { ...app, localUrl: app.localUrl });
    await context.addInitScript(captureParams, { appOrigin: new URL(app.url).origin, tier: options.tier });
  }
  const page = await context.newPage();
  if (options.onRequest) page.on('request', options.onRequest);
  if (options.onRequestFinished) page.on('requestfinished', options.onRequestFinished);
  if (options.onRequestFailed) page.on('requestfailed', options.onRequestFailed);
  if (options.trailerAudio) await page.clock.install();
  page.on('pageerror', (error) => {
    collector.add('error', error.message);
    if (!ready) failEarly(new Error(`page failed before ready: ${error.message}`));
  });
  page.on('console', (message) => {
    const type = message.type();
    /* Our own doing: the app shell's service worker is blocked so the local-build route sees every request. */
    if (app?.localUrl && message.text() === 'Service Worker registration blocked by Playwright') return;
    if (type === 'error') collector.add('error', message.text());
    else if (type === 'warning') collector.add('warning', message.text());
  });
  const timeout = options.readyTimeoutMs ?? READY_TIMEOUT_MS;
  try {
    await Promise.race([
      page.goto(app ? app.url : gameUrl(url, options.tier), { waitUntil: 'commit', timeout }),
      early,
    ]);
    const game = app ? await Promise.race([gameFrame(page, new URL(app.url).origin, timeout), early]) : page;
    await Promise.race([
      game.waitForFunction(
        () => {
          const w = window as unknown as { __gm?: { ready?: boolean }; __ready?: boolean; __gmBootReady?: boolean };
          return w.__gm?.ready === true || w.__ready === true || w.__gmBootReady === true;
        },
        null,
        { timeout, polling: 100 },
      ),
      early,
    ]);
    ready = true;
    const renderer = await rendererString(page);
    const hooks = await HookDriver.attach(page, options.rig, game);
    if (options.trailerAudio) await pauseClockAhead(page);
    return {
      page,
      game,
      hooks,
      renderer,
      software: isSoftware(renderer) || renderer === 'no WebGL',
      console: collector,
      close: () => context.close(),
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}
