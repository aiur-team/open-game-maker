type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>['newPage']>>;

const QUIET_MS = 500;

/**
 * Waits until no request has been open for half a second. Playwright's own `networkidle` sometimes never comes for the
 * frame of a game, although all its requests have finished (#5067). Call it before the page opens anything.
 */
export function watchQuiet(page: Page): (timeoutMs: number) => Promise<void> {
  const open = new Map<unknown, unknown>();
  let changed = Date.now();
  const ended = (request: unknown) => {
    open.delete(request);
    changed = Date.now();
  };
  page.on('request', (request) => {
    open.set(request, request.isNavigationRequest() ? undefined : request.frame());
    changed = Date.now();
  });
  page.on('requestfinished', ended);
  page.on('requestfailed', ended);
  /* Nobody hears how the requests of a removed frame end. */
  page.on('framedetached', (frame) => {
    for (const [request, asked] of open) if (asked === frame) ended(request);
  });
  return async (timeoutMs) => {
    const until = Date.now() + timeoutMs;
    while (open.size > 0 || Date.now() - changed < QUIET_MS) {
      if (Date.now() > until) throw new Error(`the app still loads something after ${timeoutMs} ms`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
}
