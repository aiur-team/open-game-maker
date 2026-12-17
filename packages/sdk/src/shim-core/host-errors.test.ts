import type { HostApi } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { createShimHostV1 } from './host.js';

it('reports startup and runtime failures with the existing runtime error code', () => {
  const runtime = {
    send: vi.fn(),
    hooks: { ready: true },
    onStep: vi.fn<Parameters<typeof createShimHostV1>[0]['onStep']>(() => () => undefined),
    host: {
      capabilities: new Set<string>(),
      viewport: {
        current: vi.fn<HostApi['viewport']['current']>(),
        onChange: vi.fn<HostApi['viewport']['onChange']>(() => () => undefined),
      },
      settings: { onChange: vi.fn<HostApi['settings']['onChange']>(() => () => undefined) },
    },
  };
  const host = createShimHostV1(runtime, {
    loadReport: () => ({ ms: 0, fetchedBytes: 0, cachedBytes: 0, fetchedFiles: 0, cachedFiles: 0, persisted: null }),
  });
  host.reportError?.('startup');
  host.reportError?.('runtime');
  host.dispose();
  host.reportError?.('runtime');
  expect(runtime.send.mock.calls).toEqual([
    ['error', { code: 'runtime_failed', message: 'The game engine could not start.' }],
    ['error', { code: 'runtime_failed', message: 'The game engine stopped unexpectedly.' }],
  ]);
});
