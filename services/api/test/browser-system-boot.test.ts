import { createServer } from 'node:net';

import { expect, it, vi } from 'vitest';

import type { LogLine } from '../src/app/types.js';
import * as health from '../src/job-commands/health.js';
import { startBrowserSystem } from './browser-system-harness.js';

it('reports API boot events even when the server cannot bind', async () => {
  const occupied = createServer();
  await new Promise<void>((resolve, reject) => occupied.once('error', reject).listen(0, '127.0.0.1', resolve));
  let api: Awaited<ReturnType<typeof startBrowserSystem>> | undefined;
  try {
    const address = occupied.address();
    if (!address || typeof address === 'string') throw new Error('Could not reserve an API port');
    const events: LogLine[] = [];
    await expect(
      startBrowserSystem('http://127.0.0.1:23170', undefined, undefined, undefined, {
        port: address.port,
        onBootLog: (line) => events.push(line),
      }).then((started) => {
        api = started;
        return started;
      }),
    ).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'auth-ready' })]));
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'chat-relay-disabled' })]));
  } finally {
    await api?.close();
    await new Promise<void>((resolve, reject) => occupied.close((error) => (error ? reject(error) : resolve())));
  }
});

it('reports the API error when its health check fails after binding', async () => {
  const failure = vi.spyOn(health, 'commandHealthDetails').mockImplementation(() => {
    throw new Error('health fixture failed');
  });
  let api: Awaited<ReturnType<typeof startBrowserSystem>> | undefined;
  try {
    const events: LogLine[] = [];
    await expect(
      startBrowserSystem('http://127.0.0.1:23170', undefined, undefined, undefined, {
        onBootLog: (line) => events.push(line),
        checkReady: async (origin) => {
          const response = await fetch(`${origin}/healthz`);
          if (!response.ok) throw new Error('API health check failed');
        },
      }).then((started) => {
        api = started;
        return started;
      }),
    ).rejects.toThrow('API health check failed');
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: 'error', stack: expect.stringContaining('health fixture failed') }),
      ]),
    );
  } finally {
    await api?.close();
    failure.mockRestore();
  }
});
