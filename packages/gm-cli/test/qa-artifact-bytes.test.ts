import { afterEach, expect, it, vi } from 'vitest';
import { AccessUnavailableError, operatorArtifactRead } from '../src/qa-artifact-access.js';

afterEach(() => {
  vi.unstubAllGlobals();
});
const input = { apiPort: '4300', token: 'secret', game: 'castle-game', build: 'build_1', file: 'art/café wall.png' };

it('requests encoded scoped files on loopback with the secret only in its header', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response('asset'));
  vi.stubGlobal('fetch', fetch);
  const response = await operatorArtifactRead(input);
  expect(await response.text()).toBe('asset');
  const [url, options] = fetch.mock.calls[0]!;
  expect(url).toBe(
    'http://127.0.0.1:4300/internal/operator/games/castle-game/builds/build_1/files/art/caf%C3%A9%20wall.png',
  );
  expect(url).not.toContain('secret');
  expect(options.headers.get('x-ogm-internal')).toBe('secret');
  expect(options.redirect).toBe('error');
});

it('rejects traversal, encoded separators and query strings before any request', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const file of ['../secret', 'art/a%2Fb', 'art/a%5cb', 'art/%00', 'a.png?token=secret'])
    await expect(operatorArtifactRead({ ...input, file })).rejects.toThrow('invalid artifact path');
  expect(fetch).not.toHaveBeenCalled();
});

it('retries temporary failures, but never retries a denial', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response('ok'));
  vi.stubGlobal('fetch', fetch);
  const waits: number[] = [];
  expect(await (await operatorArtifactRead(input, async (ms) => void waits.push(ms))).text()).toBe('ok');
  expect(waits).toEqual([2000]);
  fetch.mockReset().mockResolvedValue(new Response(null, { status: 401 }));
  waits.length = 0;
  await expect(operatorArtifactRead(input, async (ms) => void waits.push(ms))).rejects.toThrow('HTTP 401');
  expect(waits).toEqual([]);
  fetch.mockReset().mockRejectedValue(new Error('down'));
  waits.length = 0;
  await expect(operatorArtifactRead(input, async (ms) => void waits.push(ms))).rejects.toBeInstanceOf(
    AccessUnavailableError,
  );
  expect(waits).toEqual([2000, 5000, 15000]);
});
