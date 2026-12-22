import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { serve } from '@hono/node-server';
import { expect, it, vi } from 'vitest';
import { main } from '../src/index.js';

vi.mock('@hono/node-server', () => ({ serve: vi.fn(() => new EventEmitter()) }));

const environment = {
  OGM_GAMES_PORT: '3400',
  OGM_GAMES_ROOT: '/unused',
  OGM_APP_ORIGIN: 'https://app.example.test',
  OGM_API_INTERNAL_URL: 'http://127.0.0.1:4300',
  OGM_ARTIFACT_PROOF_SECRET: 'test-artifact-proof-secret',
};

it('reports the deployed checkout version when started outside it', async () => {
  const repo = process.cwd();
  const expected = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(tmpdir());
  syncBuiltinESMExports();
  try {
    main(environment, { readRuntime: () => 'test runtime' });
  } finally {
    cwd.mockRestore();
    syncBuiltinESMExports();
  }
  const fetch = vi.mocked(serve).mock.lastCall?.[0].fetch;
  const response = await fetch!(new Request('http://127.0.0.1:3400/healthz'));
  expect(await response.json()).toMatchObject({ version: expected });
});

it('refuses a non-loopback bind address', () => {
  expect(() =>
    main({
      ...environment,
      OGM_GAMES_BIND: '0.0.0.0',
    }),
  ).toThrow('OGM_GAMES_BIND must be 127.0.0.1');
});

it('requires the proof secret before binding and starts with a valid secret', async () => {
  vi.mocked(serve).mockClear();
  expect(() => main({ ...environment, OGM_ARTIFACT_PROOF_SECRET: undefined })).toThrow(
    /OGM_ARTIFACT_PROOF_SECRET.*~\/\.config\/ogm\/env\/games\.env/,
  );
  expect(serve).not.toHaveBeenCalled();

  main(environment, { readRuntime: () => 'test runtime' });
  const fetch = vi.mocked(serve).mock.lastCall?.[0].fetch;
  expect(fetch).toBeTypeOf('function');
  expect((await fetch!(new Request('http://127.0.0.1:3400/healthz'))).status).toBe(200);
});

it('starts a staged host with a missing frame bundle', async () => {
  main(environment, {
    readRuntime() {
      throw new Error('unavailable frame bundle');
    },
  });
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
  };
  expect(() => main(enforced, { readRuntime })).toThrow('games-host frame runtime bundle is unavailable or invalid');
  try {
    main(enforced, { readRuntime });
  } catch (error) {
    expect((error as Error).message).not.toContain('sensitive internal path');
    expect((error as Error).message).not.toContain(environment.OGM_ARTIFACT_PROOF_SECRET);
  }
});
