/** Opens a local game build inside the real web app with mocked sign-in, the way a player reaches it. */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import type { Browser, BrowserContext, Frame, Page } from 'playwright';
import type { DesignDoc } from '@ogm/contracts/browser';
import { gameHeaders } from '@ogm/contracts';
import { installAuthRoutes } from '../../../apps/web/e2e/fixtures/auth-routes';
import { buildId, installGameApi } from '../../../apps/web/e2e/support/mock-game-api';
import { captureUrlFile } from '../../../apps/web/e2e/support/shell-capture-files';
import { frameBootstrap } from '../../../services/games-host/src/frame-bootstrap';
import { mimeForPath } from '../../../services/games-host/src/mime';
import { AUTHENTICATED_FRAME, LEGACY_FRAME } from '../src/browser.js';
import { watchCspViolations } from '../src/csp';
import { redactCapabilities } from '../src/qa/redact.js';

export { buildId };

export interface ShellOptions {
  /** A local build directory, or a hosted build's URL (ending in `/`) whose files are fetched as the game asks. */
  game:
    { dist: string } | { url: string; credentialFile?: string; gamesOrigin?: string; requireAuthenticated?: boolean };
  /** The static server holding the bundled web app. */
  server: { url: string };
  /** The bundled web app directory the server serves. */
  web: string;
  design: DesignDoc;
  title: string;
  width: number;
  height: number;
  deviceScaleFactor: number;
  desktop?: boolean;
  /** Record the page into this directory. */
  videoDir?: string;
  /** Also collect the game frame's console errors, from its first script on. */
  gameConsole?: boolean;
  /** Install capture instrumentation before any page script runs. */
  initScript?: () => void;
  /** Start the game in this declared scenario (`?scenario=`), the same entry a review slice uses. */
  scenario?: string;
  /** Seed the game runtime for a deterministic QA bot run. */
  seed?: number;
}

export interface OpenShell {
  context: BrowserContext;
  page: Page;
  recordingStartedAt: number;
  /** Page errors, missing game files and (with `gameConsole`) game console errors, in order. */
  errors: string[];
}

const GAMES_ORIGIN = 'http://127.0.0.1:10000';
const SHARED_FILE = /^\/a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u;

/** Map a broker request to a hosted build, including its shared cache-plan assets. */
export function hostedAssetTarget(baseUrl: string, requestUrl: string, id: string): URL {
  const base = new URL(baseUrl);
  const request = new URL(requestUrl);
  const prefix = `/api/v1/artifacts/bytes/game/${id}/`;
  if (!base.pathname.endsWith('/') || !request.pathname.startsWith(prefix)) throw new Error('invalid capture asset');
  const suffix = request.pathname.slice(prefix.length);
  const shared = SHARED_FILE.test(`/${suffix}`);
  const target = new URL(shared ? `/${suffix}` : suffix, base);
  if (target.origin !== base.origin || (!shared && !target.pathname.startsWith(base.pathname)))
    throw new Error('capture asset outside build');
  for (const [name, value] of request.searchParams) {
    if (
      suffix !== 'index.html' ||
      !((name === 'frameObserver' && value === '2') || (name === 'entryAudio' && value === 'hold'))
    )
      throw new Error('invalid capture asset query');
    target.searchParams.append(name, value);
  }
  return target;
}

type ExpectedFrame = { origin: string; gameId: string; build: string; allowLegacy?: boolean };
const selectedFrames = new WeakMap<Page, { frame: Frame; expected: ExpectedFrame }>();

export function isGameEntry(value: string, expected: ExpectedFrame): boolean {
  try {
    const url = new URL(value);
    if (url.origin !== expected.origin) return false;
    const scope =
      AUTHENTICATED_FRAME.exec(url.pathname) ?? (expected.allowLegacy ? LEGACY_FRAME.exec(url.pathname) : null);
    return scope?.[1] === encodeURIComponent(expected.gameId) && scope[2] === encodeURIComponent(expected.build);
  } catch {
    return false;
  }
}

async function selectGameFrame(page: Page, expected: ExpectedFrame): Promise<void> {
  const element = await page.locator('.game-frame iframe').elementHandle();
  const frame = await element?.contentFrame();
  if (!frame || !isGameEntry(frame.url(), expected)) throw new Error('game frame has an unexpected address');
  selectedFrames.set(page, { frame, expected });
}

/** The build's own files and the shared files a cache-plan build loads from the games origin. */
export function isGameFile(url: string, expected: ExpectedFrame): boolean {
  // Game scripts execute as Blob URLs in the opaque sandbox. App-owned Blob URLs retain the app origin.
  if (url.startsWith('blob:null/')) return true;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== expected.origin) return false;
    if (isGameEntry(url, expected) || SHARED_FILE.test(parsed.pathname)) return true;
    const buildPath = `/${encodeURIComponent(expected.gameId)}/${encodeURIComponent(expected.build)}/`;
    if (parsed.pathname.startsWith(`/g${buildPath}`) || parsed.pathname.startsWith(`/p${buildPath}`)) return true;
    const legacyPrefix = `/d${buildPath}`;
    return (
      expected.allowLegacy === true &&
      parsed.pathname.startsWith(legacyPrefix) &&
      /^[A-Za-z0-9_-]{43,2048}\/.+$/u.test(parsed.pathname.slice(legacyPrefix.length))
    );
  } catch {
    return false;
  }
}

/** Model games-host single-byte-range behavior for locally captured files. */
export function localAssetResponse(
  bytes: Buffer,
  type: string,
  method: string,
  range?: string,
): {
  status: number;
  headers: Record<string, string>;
  body: Buffer | string;
} {
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'x-ogm-asset-content-type': type,
    'x-ogm-transformed-integrity': 'identity',
    'content-length': String(bytes.length),
  };
  if (type === 'video/mp4') {
    headers['accept-ranges'] = 'bytes';
    const match = method === 'GET' && range ? /^bytes=(\d*)-(\d*)$/u.exec(range) : null;
    if (match && (match[1] || match[2])) {
      const suffix = !match[1];
      const start = suffix ? Math.max(0, bytes.length - Number(match[2])) : Number(match[1]);
      const end = suffix || !match[2] ? bytes.length - 1 : Math.min(Number(match[2]), bytes.length - 1);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= bytes.length) {
        headers['content-range'] = `bytes */${bytes.length}`;
        delete headers['content-length'];
        return { status: 416, headers, body: '' };
      }
      headers['content-range'] = `bytes ${start}-${end}/${bytes.length}`;
      headers['content-length'] = String(end - start + 1);
      return { status: 206, headers, body: bytes.subarray(start, end + 1) };
    }
  }
  return { status: 200, headers, body: method === 'HEAD' ? '' : bytes };
}

/** Opens the shell at one viewport and waits for the game bridge; the caller closes `context`. */
export async function openShell(browser: Browser, options: ShellOptions): Promise<OpenShell> {
  const { width, height } = options;
  const size = `${width}x${height}`;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: options.deviceScaleFactor,
    isMobile: !options.desktop,
    hasTouch: !options.desktop,
    serviceWorkers: 'block',
    ...(options.videoDir ? { recordVideo: { dir: options.videoDir, size: { width, height } } } : {}),
  });
  try {
    if (options.initScript) await context.addInitScript(options.initScript);
    const errors: string[] = [];
    const hosted = 'url' in options.game && options.game.credentialFile ? options.game : undefined;
    const entryUrl = hosted ? new URL(hosted.url) : new URL('g/game?test=1', options.server.url);
    let expected: ExpectedFrame = { origin: GAMES_ORIGIN, gameId: 'game', build: buildId };
    if (hosted) {
      const match = /^\/g\/([^/]+)$/u.exec(entryUrl.pathname);
      const build = entryUrl.searchParams.get('build');
      if (!match || !build || !hosted.gamesOrigin) throw new Error('hosted build identity is missing');
      expected = {
        origin: hosted.gamesOrigin,
        gameId: decodeURIComponent(match[1]!),
        build,
        allowLegacy: hosted.requireAuthenticated === false,
      };
    }
    const addError = (text: string) => errors.push(redactCapabilities(text));
    await watchCspViolations(context, addError, entryUrl.origin);
    const recordingStartedAt = Date.now();
    const page = await context.newPage();
    page.on('pageerror', (error) => addError(error.message));
    if (options.gameConsole)
      page.on('console', (message) => {
        if (message.type() === 'error' && isGameFile(message.location().url, expected))
          addError(`console: ${message.text().slice(0, 200)}`);
      });
    if (hosted?.credentialFile) {
      const cookie = JSON.parse(readFileSync(hosted.credentialFile, 'utf8')) as {
        name: string;
        value: string;
        url: string;
      };
      if (new URL(cookie.url).origin !== entryUrl.origin) throw new Error('QA session does not match app origin');
      await context.addCookies([cookie]);
      if (options.scenario) entryUrl.searchParams.set('scenario', options.scenario);
      if (options.seed !== undefined) entryUrl.searchParams.set('seed', String(options.seed));
      // The shell only exposes bridge readiness and scenarios in test mode.
      entryUrl.searchParams.set('test', '1');
      await page.goto(entryUrl.href);
      await page.locator('.game-frame iframe').waitFor({ state: 'visible', timeout: 30_000 });
      const state = await page.waitForFunction(
        () => {
          const status = (window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } }).__ogmHost?.game
            ?.bridgeState;
          return status === 'ready' || status === 'error' ? status : false;
        },
        null,
        { timeout: 30_000 },
      );
      if ((await state.jsonValue()) !== 'ready') throw new Error('game bridge did not become ready');
      await selectGameFrame(page, expected);
      if (options.scenario) {
        const declared = await page.evaluate(
          () =>
            (window as unknown as { __ogmHost?: { game?: { scenarios?: string[] } } }).__ogmHost?.game?.scenarios ?? [],
        );
        if (!declared.includes(options.scenario))
          throw new Error(
            `scenario "${options.scenario}" is not declared by this build (declared: ${declared.join(', ') || 'none'})`,
          );
      }
      return { context, page, errors, recordingStartedAt };
    }
    await installAuthRoutes(page, { signedIn: true });
    await installGameApi(page, options.design, options.title);
    await page.route(`**/api/v1/artifacts/bytes/game/${buildId}/**`, async (route) => {
      const request = route.request();
      if (request.method() !== 'GET' && request.method() !== 'HEAD') return route.fallback();
      const suffix = new URL(request.url()).pathname.split(`/bytes/game/${buildId}/`)[1] ?? '';
      const range = request.headers()['range'];
      if ('url' in options.game) {
        let target: URL;
        try {
          target = hostedAssetTarget(options.game.url, request.url(), buildId);
        } catch {
          return route.abort();
        }
        const response = await fetch(target, {
          method: request.method(),
          redirect: 'error',
          ...(range && request.method() === 'GET' ? { headers: { range } } : {}),
        });
        if (![200, 206, 416].includes(response.status)) return route.fulfill({ status: response.status });
        const headers: Record<string, string> = {
          'content-type': 'application/octet-stream',
          'x-ogm-asset-content-type': response.headers.get('content-type') ?? mimeForPath(suffix),
          'x-ogm-transformed-integrity': 'identity',
        };
        for (const name of [
          'accept-ranges',
          'content-range',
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
      }
      const file = captureUrlFile(options.game.dist, suffix);
      if (!file) {
        if (suffix !== 'assets/cache-plan.json') errors.push(`game resource missing: ${suffix}`);
        return route.fulfill({ status: 404 });
      }
      return route.fulfill(localAssetResponse(readFileSync(file), mimeForPath(file), request.method(), range));
    });
    // The real web build expects this games origin; intercept it without opening a listener.
    await page.route(`${GAMES_ORIGIN}/**`, async (route) => {
      const request = new URL(route.request().url());
      const path = request.pathname;
      if (path === `/frame-bootstrap/game/${buildId}/index.html` && route.request().method() === 'POST') {
        const source = readFileSync(fileURLToPath(import.meta.resolve('@gm/host/frame-runtime-bundle')), 'utf8');
        const incoming = route.request();
        const response = await frameBootstrap(
          new Request(request, { method: 'POST', headers: incoming.headers(), body: incoming.postData() ?? '' }),
          new URL(options.server.url).origin,
          'game',
          buildId,
          source,
        );
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      }
      const segments = path.split('/');
      const buildPath =
        ['g', 'd', 'p'].includes(segments[1] ?? '') && segments[2] === 'game' && segments[3] === buildId;
      const suffix = buildPath ? segments.slice(segments[1] === 'd' ? 5 : 4).join('/') : path.slice(1);
      const headers = {
        ...gameHeaders(new URL(options.server.url).origin),
        ...(buildPath && (segments[1] === 'd' || segments[1] === 'p') ? { 'Access-Control-Allow-Origin': '*' } : {}),
      };
      if ('url' in options.game) {
        // A cache-plan build names its files by shared address at the games origin's root, not under the build.
        const shared = SHARED_FILE.test(path);
        const target = new URL(shared ? path : suffix || 'index.html', options.game.url);
        // The host asks for `?frameObserver=2`; without it the games host redirects index.html away from the observer.
        target.search = request.search;
        if (!shared && !target.href.startsWith(options.game.url)) return route.abort();
        const response = await route.fetch({ url: target.href }).catch(() => null);
        if (!response?.ok()) {
          errors.push(`game resource missing: ${path}`);
          return route.abort();
        }
        return route.fulfill({ response, headers: { ...response.headers(), ...headers } });
      }
      const file = captureUrlFile(options.game.dist, suffix || 'index.html');
      if (!file) {
        errors.push(`game resource missing: ${path}`);
        return route.abort();
      }
      await route.fulfill({ path: file, headers });
    });
    await page.route(`${options.server.url}g/game**`, (route) =>
      route.fulfill({ path: resolve(options.web, 'index.html'), contentType: 'text/html' }),
    );
    const entry = page.waitForResponse((response) => isGameEntry(response.url(), expected), {
      timeout: 30_000,
    });
    if (options.scenario) entryUrl.searchParams.set('scenario', options.scenario);
    if (options.seed !== undefined) entryUrl.searchParams.set('seed', String(options.seed));
    await page.goto(entryUrl.href);
    console.error(`shell capture: waiting for game entry at ${size}`);
    const response = await entry;
    if (!response.ok()) throw new Error(`game entry failed: ${response.status()}`);
    await page.locator('.game-frame iframe').waitFor({ state: 'visible', timeout: 30_000 });
    const state = await page.waitForFunction(
      () => {
        const host = (window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } }).__ogmHost;
        const status = host?.game?.bridgeState;
        return status === 'ready' || status === 'error' ? status : false;
      },
      null,
      { timeout: 30_000 },
    );
    if ((await state.jsonValue()) !== 'ready') throw new Error('game bridge did not become ready');
    if (options.scenario) {
      /* An undeclared name boots the game from its title, so a capture of it would pass while showing the wrong moment. */
      const declared = await page.evaluate(
        () =>
          (window as unknown as { __ogmHost?: { game?: { scenarios?: string[] } } }).__ogmHost?.game?.scenarios ?? [],
      );
      if (!declared.includes(options.scenario))
        throw new Error(
          `scenario "${options.scenario}" is not declared by this build (declared: ${declared.join(', ') || 'none'})`,
        );
    }
    await selectGameFrame(page, expected);
    console.error(`shell capture: game ready at ${size}`);
    return { context, page, errors, recordingStartedAt };
  } catch (error) {
    await context.close();
    throw error;
  }
}

/** The game's own frame inside the shell. */
export function gameFrame(page: Page): Frame | undefined {
  const selected = selectedFrames.get(page);
  return selected && !selected.frame.isDetached() && isGameEntry(selected.frame.url(), selected.expected)
    ? selected.frame
    : undefined;
}
