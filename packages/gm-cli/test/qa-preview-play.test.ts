import { afterEach, expect, it, vi } from 'vitest';

import { EXIT, UsageError, type GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/preview-play.js';

const url =
  'https://preview.example.test/g/g_example/review-play-test?preview=42&build=preview-00000000-0000-0000-0000-000000000000&scenario=yard&p.scenario=yard';
const internalToken = 'fixture-internal-token';

function context(json = false): GmContext {
  return {
    cwd: '/tmp',
    assetsRoot: null,
    skillsDir: null,
    config: { verifySoftwareGl: true, verifyQueue: false },
    json,
    limit: 10,
    fields: null,
    out: vi.fn(),
    err: vi.fn(),
    emit: vi.fn(),
    blobRoot: null,
    blocklistFile: null,
    env: { OGM_INTERNAL_TOKEN: internalToken, OGM_API_PORT: '8080' },
    home: '/tmp',
  };
}

afterEach(() => vi.unstubAllGlobals());

it('posts the exact pinned URL to the loopback API and reports a pass', async () => {
  const result = { verdict: 'pass', durationMs: 63_000 };
  const fetch = vi.fn().mockResolvedValue(Response.json({ ...result, cookie: 'private-data' }));
  vi.stubGlobal('fetch', fetch);
  const ctx = context(true);

  expect(await command.run(ctx, [url], {})).toBe(EXIT.ok);
  expect(fetch).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:8080/internal/qa/preview-play', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-ogm-internal': internalToken },
    body: JSON.stringify({ url }),
    redirect: 'error',
    signal: expect.any(AbortSignal),
  });
  expect(ctx.out).toHaveBeenCalledExactlyOnceWith(JSON.stringify(result));
});

it('returns a failed exit and prints the recognized browser failure code', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ verdict: 'fail', durationMs: 500, failure: 'access_denied' })),
  );
  const ctx = context();

  expect(await command.run(ctx, [url], {})).toBe(EXIT.failed);
  expect(ctx.out).toHaveBeenCalledExactlyOnceWith('fail: access_denied');
});

it('prints a fixed note when the build cannot verify the scenario', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ verdict: 'pass', durationMs: 62_000, scenarioUnchecked: true })),
  );
  const ctx = context();

  expect(await command.run(ctx, [url], {})).toBe(EXIT.ok);
  expect(ctx.out).toHaveBeenCalledWith('scenario unchecked: the build declares no scenarios');
});

it('reports an HTTP failure without printing the response body', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private-data', { status: 503 })));
  const ctx = context();

  await expect(command.run(ctx, [url], {})).rejects.toThrow(/^preview Play check failed \(HTTP 503\)$/u);
  expect(ctx.out).not.toHaveBeenCalled();
});

it('refuses URLs that contain credentials before calling the API', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  await expect(command.run(context(), ['https://qa:secret@preview.example.test/'], {})).rejects.toBeInstanceOf(
    UsageError,
  );
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['8000@elsewhere.example.test', '65536', '0'])(
  'refuses invalid API port %s before sending a token',
  async (port) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const ctx = context();
    ctx.env = { ...ctx.env, OGM_API_PORT: port };

    await expect(command.run(ctx, [url], {})).rejects.toBeInstanceOf(UsageError);
    expect(fetch).not.toHaveBeenCalled();
  },
);
