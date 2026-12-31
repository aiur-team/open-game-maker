import { once } from 'node:events';
import { connect, type AddressInfo } from 'node:net';

import { expect, it } from 'vitest';

import { closeServer, openServer } from './browser-system-production.js';

it('answers a request that waited on an old connection while the server was busy', async () => {
  const server = openServer(() => new Response('here'));
  await once(server, 'listening');
  const line = connect((server.address() as AddressInfo).port, '127.0.0.1');
  const ask = () => line.write('GET / HTTP/1.1\r\nHost: test\r\n\r\n');
  try {
    ask();
    await once(line, 'data');
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    // After an immediate Node looks at its timers first and at its lines second. Nothing is read during the busy
    // seconds, in which the connection turns too old by Node's own rule.
    await new Promise((resolve) => setImmediate(resolve));
    ask();
    const busyUntil = Date.now() + 4_000;
    while (Date.now() < busyUntil);
    const answer = await Promise.race([once(line, 'data'), once(line, 'close').then(() => ['closed'])]);
    expect(String(answer[0])).toContain('200 OK');
  } finally {
    line.destroy();
    await closeServer(server);
  }
}, 20_000);
