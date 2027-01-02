import { Answer, BoardPicture } from './parity-app-logo.js';
import { fixtureFrame, fixtureStream, mockJson } from './parity-app-fixtures.js';

type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Route = Parameters<Parameters<Page['route']>[1]>[0];

const NOTHING_TO_ASK = { carried: [], renamed: [], needsChoice: [], conflicts: [], dropped: [] };

/** Answers the app's own API requests, and the game frame's on any origin; false for everything else. */
export async function answerFixture(
  route: Route,
  url: URL,
  own: boolean,
  fixture: string,
  mocks: Record<string, unknown>,
  errors: Set<string>,
): Promise<boolean> {
  const { pathname } = url;
  const request = route.request();
  const method = request.method();
  const frame = fixtureFrame(fixture);
  if (frame && /^\/frame-bootstrap\/(?:apps\/web\/design-parity|docs|prototypes|_blob)\//u.test(pathname)) {
    const app = new URL(request.frame().page().url()).origin;
    await route.fulfill({ response: await route.fetch({ url: app + pathname.slice('/frame-bootstrap'.length) }) });
    return true;
  }
  if (frame && (pathname.startsWith('/frame-bootstrap/') || pathname === '/town/index.html')) {
    /* A sample game picks and places its pictures by the screen's size. Its frame is a process of its own, which can start before
       the browser has given it the emulated screen, and then finds no picture (#5358). */
    const { width, height } = request.frame().page().viewportSize()!;
    const size = `{ width: { value: ${width} }, height: { value: ${height} } }`;
    const body = frame.replace(
      /^<!doctype html>/iu,
      (doctype) => `${doctype}<script>Object.defineProperties(screen, ${size})</script>`,
    );
    await route.fulfill({ status: 200, contentType: 'text/html', body });
    return true;
  }
  /* A fixture names a board's picture by its own 32 characters twice, as the app takes no shorter name. */
  const picture = /^\/(?:blobs\/sha256|api\/catalog\/blobs)\/([0-9a-f]{32})\1$/u.exec(pathname);
  if (own && picture) {
    await route.fulfill({ response: await route.fetch({ url: `${url.origin}/_blob/${picture[1]}` }) });
    return true;
  }
  if (!own || (!pathname.startsWith('/auth/') && !pathname.startsWith('/api/'))) return false;
  /* Some screens take an answer only for the account they asked as. */
  const user = request.headers()['x-ogm-expected-user-id'];
  const headers = user ? { 'x-ogm-user-id': user } : undefined;
  const stream = fixtureStream(fixture, url);
  if (stream !== undefined) {
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: stream });
  } else if (pathname === '/api/v1/telemetry/client-events' && method === 'POST') {
    await route.fulfill({ status: 204 });
  } else if (pathname === '/api/v1/notifications/stream') {
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
  } else if (Object.hasOwn(mocks, pathname) && method === 'GET') {
    const json = mocks[`${pathname}${url.search}`] ?? mocks[pathname];
    if (json instanceof BoardPicture)
      await route.fulfill({ response: await route.fetch({ url: url.origin + json.path }) });
    else if (json instanceof Uint8Array) await route.fulfill({ status: 200, body: Buffer.from(json) });
    else if (json instanceof Answer) await route.fulfill({ status: 200, json: json.json, headers: json.headers });
    else await route.fulfill({ status: 200, json, headers });
  } else if (/^\/api\/v1\/games\/[^/]+\/change-release$/u.test(pathname)) {
    /* Every editor asks whether a change is on its way to players (#4981); only its own fixtures have one. */
    await route.fulfill({ status: 200, json: { change: null }, headers });
  } else if ((method === 'POST' || method === 'PUT') && Object.hasOwn(mocks, `POST ${pathname}`)) {
    await route.fulfill({ status: 200, json: mockJson(mocks[`POST ${pathname}`], request), headers });
  } else if (method === 'GET' && /\/branches\/[^/]+\/reapply\/[^/]+$/u.test(pathname)) {
    /* The editor asks this of every build it opens. A fixture's build leaves nothing to ask its maker. */
    await route.fulfill({ status: 200, json: NOTHING_TO_ASK, headers });
  } else {
    errors.add(`unmocked app request: ${pathname}`);
    await route.fulfill({ status: 404, json: { error: 'unmocked' } });
  }
  return true;
}
