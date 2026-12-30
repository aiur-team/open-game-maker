import { UPLOAD_TIME_MS } from '@ogm/contracts';
import { Agent } from 'undici';
import { afterEach, expect, it, vi } from 'vitest';

import { appRequest } from '../src/account/client.js';

afterEach(() => vi.unstubAllGlobals());

it("waits past fetch's own 300 seconds only where a request may take longer", async () => {
  const sent: (RequestInit & { dispatcher?: unknown })[] = [];
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    sent.push(init);
    return Promise.resolve(new Response('{}'));
  });
  const file = { bytes: new Uint8Array(1), type: 'application/gzip', name: 'build.tar.gz' };
  await appRequest('https://app.example', '/games/g1/uploads', { file, timeoutMs: UPLOAD_TIME_MS });
  await appRequest('https://app.example', '/games/g1/uploads/b_1');
  expect(sent.map((init) => init.dispatcher instanceof Agent)).toEqual([true, false]);
});
