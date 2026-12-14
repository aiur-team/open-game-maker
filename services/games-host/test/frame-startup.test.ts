import { EventEmitter } from 'node:events';
import { serve } from '@hono/node-server';
import { expect, it, vi } from 'vitest';
import { main } from '../src/index.js';

vi.mock('@hono/node-server', () => ({ serve: vi.fn(() => new EventEmitter()) }));

const environment = {
  OGM_GAMES_PORT: '3400',
  OGM_GAMES_ROOT: '/unused',
  OGM_APP_ORIGIN: 'https://app.example.test',
  OGM_API_INTERNAL_URL: 'http://127.0.0.1:4300',
};
const proofSecret = 'test-artifact-proof-secret';

it('refuses a non-loopback bind address', () => {
  expect(() =>
    main({
      ...environment,
      OGM_GAMES_BIND: '0.0.0.0',
    }),
  ).toThrow('OGM_GAMES_BIND must be 127.0.0.1');
});

it.each([undefined, proofSecret])('starts a staged host with a missing frame bundle', async (secret) => {
  main(
    { ...environment, OGM_ARTIFACT_PROOF_SECRET: secret },
    {
      readRuntime() {
        throw new Error('unavailable frame bundle');
      },
    },
  );
  const fetch = vi.mocked(serve).mock.lastCall?.[0].fetch;
  expect(fetch).toBeTypeOf('function');
  expect((await fetch!(new Request('http://127.0.0.1:3400/healthz'))).status).toBe(200);
  const bootstrap = await fetch!(
    new Request('http://127.0.0.1:3400/frame-bootstrap/demo/b1/index.html', {
      method: 'POST',
      body: new URLSearchParams({ proof: 'a'.repeat(32) }),
      headers: { origin: environment.OGM_APP_ORIGIN },
    }),
  );
  expect(bootstrap.status).toBe(503);
});

it.each([
  [
    'missing',
    () => {
      throw new Error('sensitive internal path');
    },
  ],
  ['empty', () => ' \n'],
  ['oversized', () => 'x'.repeat(4 * 1024 * 1024 + 1)],
])('fails enforced startup when the frame runtime is %s', (_label, readRuntime) => {
  const enforced = {
    ...environment,
    OGM_ENFORCE_FRAME_ASSET_AUTH: 'true',
    OGM_ARTIFACT_PROOF_SECRET: proofSecret,
  };
  expect(() => main(enforced, { readRuntime })).toThrow('games-host frame runtime bundle is unavailable or invalid');
  try {
    main(enforced, { readRuntime });
  } catch (error) {
    expect((error as Error).message).not.toContain('sensitive internal path');
    expect((error as Error).message).not.toContain(proofSecret);
  }
});
