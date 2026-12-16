import { once } from 'node:events';
import { createServer } from 'node:http';

import { launch } from '@ogm/gm-verify';
import { expect, it } from 'vitest';

import { startMultiplayerProxy } from '../src/qa-multiplayer-proxy.js';

it('blocks a route.fetch redirect before it reaches a configured public alias', async () => {
  let targetHits = 0;
  const server = createServer((request, response) => {
    if (request.url === '/target') {
      targetHits += 1;
      response.writeHead(200).end('unexpected');
    } else
      response
        .writeHead(302, { location: `http://localhost:${(server.address() as { port: number }).port}/target` })
        .end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const blocked = { count: 0 };
  const proxy = await startMultiplayerProxy(blocked, ['http://localhost']);
  const browser = await launch(false, false, true, [
    `--proxy-server=${proxy.url}`,
    '--proxy-bypass-list=<-loopback>',
    '--disable-quic',
    '--disable-http2',
  ]);
  try {
    const context = await browser.newContext({ proxy: { server: proxy.url, bypass: '<-loopback>' } });
    await context.route('**/*', async (route) => {
      try {
        await route.fulfill({ response: await route.fetch() });
      } catch {
        await route.abort();
      }
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`).catch(() => undefined);
    expect(blocked.count).toBeGreaterThan(0);
    expect(targetHits).toBe(0);
    await context.close();
  } finally {
    await browser.close();
    await proxy.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
