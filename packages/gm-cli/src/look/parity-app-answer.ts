import { fixtureFrame, fixtureStream, mockJson } from './parity-app-fixtures.js';

type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Route = Parameters<Parameters<Page['route']>[1]>[0];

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
  if (frame && pathname.startsWith('/frame-bootstrap/')) {
    await route.fulfill({ status: 200, contentType: 'text/html', body: frame });
    return true;
  }
  if (!own || (!pathname.startsWith('/auth/') && !pathname.startsWith('/api/'))) return false;
  const stream = fixtureStream(fixture, url);
  if (stream !== undefined) {
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: stream });
  } else if (pathname === '/api/v1/telemetry/client-events' && method === 'POST') {
    await route.fulfill({ status: 204 });
  } else if (pathname === '/api/v1/notifications/stream') {
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
  } else if (Object.hasOwn(mocks, pathname) && method === 'GET') {
    await route.fulfill({ status: 200, json: mocks[pathname] });
  } else if (Object.hasOwn(mocks, `POST ${pathname}`) && method === 'POST') {
    await route.fulfill({ status: 200, json: mockJson(mocks[`POST ${pathname}`], request) });
  } else {
    errors.add(`unmocked app request: ${pathname}`);
    await route.fulfill({ status: 404, json: { error: 'unmocked' } });
  }
  return true;
}
