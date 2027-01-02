import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

import { frameBootstrap } from '../../../../services/games-host/dist/frame-bootstrap.js';

import { servePrototype } from './serve-prototypes.ts';

const host = '127.0.0.1';
// eslint-disable-next-line no-restricted-properties
const port = Number.parseInt(process.env.OGM_WEB_BRIDGE_PORT ?? '10001', 10);
const fixture = new URL('../fixtures/bridge-game/', import.meta.url);
/* The review deck's playable cards (#608) play a falling-blocks slice; its game ids start `g_fall`. */
const fallFixture = new URL('../fixtures/fall-game/', import.meta.url);
const runtimeFile = new URL('../../../../packages/host/dist/frame-runtime.bundle.js', import.meta.url);
/* A build dir as the publisher stages it: the page plus its manifest and folded design. */
const files: Record<string, string> = {
  'index.html': 'text/html; charset=utf-8',
  'manifest.json': 'application/json; charset=utf-8',
  'design/design.json': 'application/json; charset=utf-8',
};

/* It never closes a quiet connection: a request that came at that moment would be cut off (ECONNRESET), as in #4353. */
createServer({ keepAliveTimeout: 0 }, async (request, response) => {
  const pathname = new URL(request.url ?? '/', `http://${host}:${port}`).pathname;
  if (pathname === '/health') {
    response.writeHead(204).end();
    return;
  }
  if (pathname === '/studio' || pathname.startsWith('/studio/') || pathname === '/ui' || pathname.startsWith('/ui/')) {
    servePrototype(request, response);
    return;
  }
  const bootstrap = /^\/frame-bootstrap\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/index\.html$/u.exec(pathname);
  if (bootstrap && request.method === 'POST') {
    const body: Buffer[] = [];
    for await (const chunk of request) body.push(Buffer.from(chunk));
    const input = new Request(`http://${host}:${port}${request.url}`, {
      method: 'POST',
      headers: {
        'content-type': request.headers['content-type'] ?? '',
        origin: request.headers.origin ?? '',
      },
      body: Buffer.concat(body),
    });
    // This fixture uses the production bootstrap and runtime; API asset reads
    // are intercepted by the tests' mock app-origin endpoint.
    // eslint-disable-next-line no-restricted-properties -- matches the Playwright fixture server port.
    const origin = `http://127.0.0.1:${process.env.OGM_WEB_E2E_PORT ?? '23170'}`;
    const result = await frameBootstrap(
      input,
      origin,
      bootstrap[1]!,
      bootstrap[2]!,
      await readFile(runtimeFile, 'utf8'),
    );
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
    return;
  }
  const file = Object.keys(files).find((name) => /^\/[gdl]\//.test(pathname) && pathname.endsWith(`/${name}`));
  if (!file) {
    response.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    return;
  }
  response.writeHead(200, {
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
    'content-type': files[file],
  });
  response.end(await readFile(new URL(file, /^\/[gd]\/g_fall/.test(pathname) ? fallFixture : fixture)));
}).listen(port, host, () => {
  process.stdout.write(`bridge fixture listening on http://${host}:${port}\n`);
});
