import { gameApiAnswer } from './qa-play-check.js';
import type { BuildJsonResult } from './qa-play-fetch.js';
import { earlierSaveAnswer, type EarlierSave } from './qa-play-return.js';

export type PlayPage = Awaited<
  ReturnType<Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launchWebkit']>>['newPage']>
>;
type PlayResponse = Awaited<ReturnType<PlayPage['waitForResponse']>>;
type PlayRequest = ReturnType<PlayResponse['request']>;

// The SDK accepts a 404 for its cache plan and loads without it.
export const OPTIONAL_BUILD_CACHE_PLAN = 'assets/cache-plan.json';

/** Runs before a document's own scripts, including before the game connects its bridge. */
export function observeGameFrameFaults(): void {
  const host = window as Window & { __ogmQaGameFrameFault?: (message: string) => Promise<void> };
  const report = (event: Event, message: unknown, fallback: string) => {
    if (!event.isTrusted) return;
    const description = typeof message === 'string' && message ? message : fallback;
    void host.__ogmQaGameFrameFault?.(description.slice(0, 500)).catch(() => undefined);
  };
  window.addEventListener('error', (event) => {
    if (event instanceof ErrorEvent && (event.error || event.filename))
      report(event, event.message, 'uncaught JavaScript error');
  });
  window.addEventListener('unhandledrejection', (event) => {
    report(event, event.reason instanceof Error ? event.reason.message : event.reason, 'unhandled promise rejection');
  });
}

export function scopedPlayTarget(app: string, games: string, gameId: string, buildId: string, enforce: boolean) {
  const scope = `${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}`;
  return {
    appOrigin: new URL(app).origin,
    gamesOrigin: new URL(games).origin,
    bootstrapPath: `/frame-bootstrap/${scope}/index.html`,
    assetPrefix: `/api/v1/artifacts/bytes/${scope}/`,
    legacyPrefix: enforce ? undefined : `/d/${scope}/`,
  };
}
type ScopedPlayTarget = ReturnType<typeof scopedPlayTarget>;

export function scopedPlayAssetFile(target: ScopedPlayTarget, url: URL): string | undefined {
  if (url.origin === target.appOrigin && url.pathname.startsWith(target.assetPrefix))
    return url.pathname.slice(target.assetPrefix.length) || undefined;
}

export function scopedPlayAssetRequestFile(
  target: ScopedPlayTarget,
  request: PlayRequest,
  mainFrame: ReturnType<PlayPage['mainFrame']>,
): string | undefined {
  const file = scopedPlayAssetFile(target, new URL(request.url()));
  if (!file || !['GET', 'HEAD'].includes(request.method()) || request.headers()['x-ogm-artifact-request'] !== '1')
    return undefined;
  try {
    if (request.frame() === mainFrame) return file;
  } catch {
    // Browser-owned requests can have no frame.
  }
}

function legacyFile(target: ScopedPlayTarget, url: URL): string | undefined {
  if (url.origin !== target.gamesOrigin || !target.legacyPrefix || !url.pathname.startsWith(target.legacyPrefix))
    return undefined;
  return /^[A-Za-z0-9_-]{43,2048}\/(.+)$/u.exec(url.pathname.slice(target.legacyPrefix.length))?.[1];
}

export function scopedPlayDocument(target: ScopedPlayTarget, url: URL): 'bootstrap' | 'legacy' | undefined {
  if (url.origin === target.gamesOrigin && url.pathname === target.bootstrapPath) return 'bootstrap';
  if (legacyFile(target, url) === 'index.html') return 'legacy';
}

export async function releasePlayDesign(input: {
  port: string | undefined;
  token: string | undefined;
  gameId: string;
  buildId: string;
  designRev: number;
}): Promise<BuildJsonResult> {
  const { port, token, gameId, buildId, designRev } = input;
  const unavailable = (error: string): BuildJsonResult => ({ error, failure: 'host' });
  if (!port || !/^\d+$/u.test(port) || !token) return unavailable('candidate design access is not configured');
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/internal/operator/games/${encodeURIComponent(gameId)}/builds/${encodeURIComponent(buildId)}/release-design?rev=${designRev}`,
      { headers: { 'x-ogm-internal': token }, redirect: 'error', signal: AbortSignal.timeout(20_000) },
    );
    if (!response.ok) return unavailable(`candidate design returned HTTP ${response.status}`);
    const result = (await response.json()) as { doc?: unknown; designRev?: unknown } | null;
    if (result?.designRev !== designRev || !result.doc || typeof result.doc !== 'object' || Array.isArray(result.doc))
      return unavailable('candidate design revision or document did not match');
    return { value: result.doc };
  } catch {
    return unavailable('candidate design could not be read');
  }
}

/** Pin the production game screen to the immutable build in this QA browser only. */
export async function installPlayRoutes(
  page: PlayPage,
  app: string,
  input: { gameId: string; buildId: string; title: string; doc: unknown; designRev?: number; save?: EarlierSave },
): Promise<void> {
  const prefix = `/api/v1/games/${input.gameId}`;
  await page.route(`${app}${prefix}**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path !== prefix && !path.startsWith(`${prefix}/`)) return route.continue();
    const asked = { ...input, method: request.method(), path: path.slice(prefix.length) };
    const answer = (input.save && earlierSaveAnswer(input.save, asked)) ?? gameApiAnswer(asked);
    return route.fulfill({ status: answer.status, ...(answer.body === undefined ? {} : { json: answer.body }) });
  });
}

/** The bootstrap alone has no game bytes. Require the authenticated index response for the same build. */
export async function openScopedPlay(
  page: PlayPage,
  opening: string,
  target: ScopedPlayTarget,
  timeout: number,
): Promise<void> {
  let bootstrapLoaded = false;
  let indexLoaded = false;
  const received = page
    .waitForResponse(
      (response) => {
        const url = new URL(response.url());
        const request = response.request();
        const document = scopedPlayDocument(target, url);
        try {
          if (
            request.method() === 'GET' &&
            scopedPlayAssetRequestFile(target, request, page.mainFrame()) === 'index.html'
          ) {
            if (response.status() !== 200) return true;
            indexLoaded = true;
          } else {
            if (!document || !request.isNavigationRequest() || request.frame().parentFrame() !== page.mainFrame())
              return false;
            if (document === 'legacy') return request.method() === 'GET';
            if (request.method() !== 'POST') return false;
            if (response.status() !== 200) return true;
            bootstrapLoaded = true;
          }
        } catch {
          // A Playwright request can lack a frame until navigation has been attached.
          return false;
        }
        return bootstrapLoaded && indexLoaded;
      },
      { timeout },
    )
    .catch(() => undefined);
  await page.goto(opening, { timeout });
  const response = await received;
  if (response?.status() !== 200) throw new Error('the shell could not load the requested scoped build');
}

/** Keep network evidence for this build and the shell resources needed to launch it. */
export function watchScopedPlayNetwork(
  page: PlayPage,
  target: ScopedPlayTarget,
  onProblem: (kind: 'host' | 'artifact', problem: string) => void,
): () => void {
  const source = (request: PlayRequest): { name: string; file?: string } | undefined => {
    const url = new URL(request.url());
    const file = scopedPlayAssetRequestFile(target, request, page.mainFrame()) ?? legacyFile(target, url);
    if (file) return { name: 'the scoped game', file };
    if (scopedPlayDocument(target, url) === 'bootstrap') return { name: 'the game frame bootstrap' };
    if (target.legacyPrefix && url.origin === target.gamesOrigin && url.pathname.startsWith('/a/')) {
      // Shared asset paths are global. Count a request only when the candidate's document made it.
      try {
        if (scopedPlayDocument(target, new URL(request.frame().url())) === 'legacy')
          return { name: 'a shared game asset' };
      } catch {
        return undefined;
      }
    }
    if (
      url.origin === target.appOrigin &&
      (['document', 'script', 'stylesheet'].includes(request.resourceType()) ||
        [
          '/auth/get-session',
          '/api/v1/me',
          '/api/v1/artifacts/grant',
          '/api/v1/artifacts/frame-bindings',
          '/api/v1/artifacts/frame-bindings/renew',
        ].includes(url.pathname))
    )
      return { name: 'the app shell' };
    return undefined;
  };
  const response = (item: PlayResponse) => {
    const status = item.status();
    // A denied scope can also look like a missing file. Only the host can attest absence.
    if (![401, 403, 404, 408, 425, 429].includes(status) && status < 500) return;
    const request = item.request();
    const from = source(request);
    if (status === 404 && from?.file && item.headers()['x-ogm-artifact-status'] === 'missing') {
      if (from.file === OPTIONAL_BUILD_CACHE_PLAN) return;
      onProblem('artifact', 'an authorized request found a missing file in the scoped build (HTTP 404)');
    } else if (from)
      onProblem('host', `check/host problem: ${from.name} returned HTTP ${status} during candidate play`);
  };
  const failed = (request: PlayRequest) => {
    if (/abort|cancel|target closed/iu.test(request.failure()?.errorText ?? '')) return;
    const from = source(request);
    if (from) onProblem('host', `check/host problem: a request to ${from.name} failed during candidate play`);
  };
  page.on('response', response);
  page.on('requestfailed', failed);
  return () => {
    page.off('response', response);
    page.off('requestfailed', failed);
  };
}
