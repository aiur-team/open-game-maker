type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
export type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Request = Awaited<ReturnType<Page['waitForRequest']>>;

/** The page's first answer to a GET of this address, whatever else its query holds. */
export function answerTo(page: Page, wanted: URL, timeout: number) {
  return page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      return (
        response.request().method() === 'GET' &&
        url.origin === wanted.origin &&
        url.pathname === wanted.pathname &&
        [...wanted.searchParams].every(([key, value]) => url.searchParams.get(key) === value)
      );
    },
    { timeout },
  );
}

/** One of the app's own reads: not a picture, and not a preview game's file, which the wait for that game covers. */
function isRead(request: Request) {
  const { pathname } = new URL(request.url());
  const data = request.resourceType() === 'fetch' || request.resourceType() === 'xhr';
  return data && pathname.startsWith('/api/') && !pathname.startsWith('/api/v1/artifacts/');
}

/** Follows a page's requests from now on, so that a check can wait for them and name the ones that stay open. */
export function followRequests(page: Page) {
  const open = new Map<Request, number>();
  // An event stream stays open for good.
  page.on('request', (request) => request.resourceType() !== 'eventsource' && open.set(request, Date.now()));
  page.on('requestfinished', (request) => open.delete(request));
  page.on('requestfailed', (request) => open.delete(request));
  return {
    /**
     * Ends once no read has been open for half a second, the time a screen has to show what the last one brought. The
     * browser's own quiet network isn't enough. It comes only once, after the first half second without a request. On a
     * busy machine that is while the app still starts, so a read that hung later went unseen.
     */
    async settle(timeout: number) {
      await page.waitForLoadState('networkidle', { timeout });
      const end = Date.now() + timeout;
      for (let calm = 0; calm < 5; calm = [...open.keys()].some(isRead) ? 0 : calm + 1) {
        if (Date.now() > end) throw new Error('a read is still open');
        await page.waitForTimeout(100);
      }
    },
    /** Names what is open, for a message. Queries and media addresses can hold a token, so only an API path is whole. */
    open() {
      const named = [...open].map(([request, since]) => {
        const { host, pathname } = new URL(request.url());
        const path = pathname.startsWith('/api/') ? pathname : `a file from ${host}`;
        return `${request.method()} ${path} (${Math.round((Date.now() - since) / 1000)} s)`;
      });
      return named.length ? `; still open: ${named.join(', ')}` : '';
    },
  };
}
