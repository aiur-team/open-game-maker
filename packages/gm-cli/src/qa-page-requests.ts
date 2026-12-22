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

/**
 * Follows a page's requests from now on, to name the ones it still waits for when a check runs out of time. Queries and
 * media addresses can hold a token, so only an API path is named in full.
 */
export function openRequests(page: Page): () => string {
  const open = new Map<Request, number>();
  // Like the wait for a quiet network, this leaves out event streams, which stay open for good.
  page.on('request', (request) => request.resourceType() !== 'eventsource' && open.set(request, Date.now()));
  page.on('requestfinished', (request) => open.delete(request));
  page.on('requestfailed', (request) => open.delete(request));
  return () =>
    [...open]
      .map(([request, since]) => {
        const { host, pathname } = new URL(request.url());
        const path = pathname.startsWith('/api/') ? pathname : `a file from ${host}`;
        return `${request.method()} ${path} (${Math.round((Date.now() - since) / 1000)} s)`;
      })
      .join(', ');
}
