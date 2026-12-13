import { gameApiAnswer } from './qa-play-check.js';
import type { BuildJsonResult } from './qa-play-fetch.js';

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

/** Only accept a scoped grant for the exact build under test. */
export function playGrant(build: URL, gameId: string, buildId: string): string | undefined {
  const prefix = `/d/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`;
  return build.pathname.startsWith(prefix)
    ? /^([A-Za-z0-9_-]{43,2048})\/$/u.exec(build.pathname.slice(prefix.length))?.[1]
    : undefined;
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
  input: { gameId: string; buildId: string; title: string; doc: unknown; grant?: string; designRev?: number },
): Promise<void> {
  if (input.grant)
    await page.route(`${app}/api/v1/artifacts/grant`, async (route) => {
      const body = route.request().postDataJSON() as { gameId?: unknown; buildId?: unknown };
      if (body?.gameId !== input.gameId || body.buildId !== input.buildId) return route.fallback();
      return route.fulfill({ status: 200, contentType: 'application/json', json: { grant: input.grant } });
    });
  const prefix = `/api/v1/games/${input.gameId}`;
  await page.route(`${app}${prefix}**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path !== prefix && !path.startsWith(`${prefix}/`)) return route.continue();
    const answer = gameApiAnswer({ ...input, method: request.method(), path: path.slice(prefix.length) });
    return route.fulfill({ status: answer.status, ...(answer.body === undefined ? {} : { json: answer.body }) });
  });
}

/** A candidate verdict needs the deployed shell to load the scoped game's document. */
export async function openScopedPlay(page: PlayPage, opening: string, build: URL, timeout: number): Promise<void> {
  const entry = new URL('index.html', build);
  const received = page
    .waitForResponse(
      (response) => {
        const url = new URL(response.url());
        return (
          response.request().isNavigationRequest() && url.origin === entry.origin && url.pathname === entry.pathname
        );
      },
      { timeout },
    )
    .catch(() => undefined);
  await page.goto(opening, { timeout });
  const response = await received;
  if (!response?.ok()) throw new Error('the shell could not load the requested scoped build');
}

/** Keep network evidence for this build and the shell resources needed to launch it. */
export function watchScopedPlayNetwork(
  page: PlayPage,
  app: string,
  build: URL,
  onProblem: (kind: 'host' | 'artifact', problem: string) => void,
): () => void {
  const appOrigin = new URL(app).origin;
  const candidate = (url: URL) => url.origin === build.origin && url.pathname.startsWith(build.pathname);
  const source = (request: PlayRequest): string | undefined => {
    const url = new URL(request.url());
    if (candidate(url)) return 'the scoped game';
    if (url.origin === build.origin && url.pathname.startsWith('/a/')) {
      // Shared asset paths are global. Count a request only when the candidate's document made it.
      try {
        if (candidate(new URL(request.frame().url()))) return 'a shared game asset';
      } catch {
        return undefined;
      }
    }
    if (
      url.origin === appOrigin &&
      (['document', 'script', 'stylesheet'].includes(request.resourceType()) ||
        ['/auth/get-session', '/api/v1/me', '/api/v1/artifacts/grant'].includes(url.pathname))
    )
      return 'the app shell';
    return undefined;
  };
  const response = (item: PlayResponse) => {
    const status = item.status();
    // A denied scoped grant can also look like a missing file. Its 404 is ambiguous.
    if (![401, 403, 404, 408, 425, 429].includes(status) && status < 500) return;
    const request = item.request();
    const from = source(request);
    if (status === 404 && from === 'the scoped game' && item.headers()['x-ogm-artifact-status'] === 'missing') {
      if (new URL(request.url()).pathname === `${build.pathname}${OPTIONAL_BUILD_CACHE_PLAN}`) return;
      onProblem('artifact', 'an authorized request found a missing file in the scoped build (HTTP 404)');
    } else if (from) onProblem('host', `check/host problem: ${from} returned HTTP ${status} during candidate play`);
  };
  const failed = (request: PlayRequest) => {
    if (/abort|cancel|target closed/iu.test(request.failure()?.errorText ?? '')) return;
    const from = source(request);
    if (from) onProblem('host', `check/host problem: a request to ${from} failed during candidate play`);
  };
  page.on('response', response);
  page.on('requestfailed', failed);
  return () => {
    page.off('response', response);
    page.off('requestfailed', failed);
  };
}
