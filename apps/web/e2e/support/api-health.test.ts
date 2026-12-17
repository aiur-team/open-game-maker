// @vitest-environment node
import { createServer } from 'node:http';

import { expect, it } from 'vitest';

import { requireHealthyApi } from './api-health';

it.each([
  { status: 403, body: { ok: true, service: 'api' } },
  { status: 200, body: { ok: false, service: 'api' } },
  { status: 200, body: { ok: true, service: 'other' } },
])('rejects an unhealthy API response: $status $body', async ({ status, body }) => {
  const server = createServer((_request, response) => {
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Could not bind the health fixture');
    await expect(requireHealthyApi(`http://127.0.0.1:${address.port}`)).rejects.toThrow(/API health check/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
