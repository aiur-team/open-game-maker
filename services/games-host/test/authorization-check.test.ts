import { describe, expect, it, vi } from 'vitest';
import { checkAuthorizationApi } from '../src/authorization-check.js';

const origin = 'http://127.0.0.1:10000';
const timeout = () => new DOMException('timed out', 'TimeoutError');

describe('authorization API response', () => {
  it('distinguishes explicit refusal from unavailable or malformed responses', async () => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(Response.json({ allowed: true }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).resolves.toEqual({ allowed: true });
    fetcher.mockResolvedValueOnce(Response.json({ allowed: false }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).resolves.toEqual({ allowed: false });
    fetcher.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    fetcher.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).rejects.toThrow('unavailable');
    fetcher.mockResolvedValueOnce(Response.json({}));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).rejects.toThrow('invalid');
  });

  // A single slow API call on a loaded host made a game's script a text/plain 503 and the game failed to boot (#1782).
  it('tries once more after a timeout or server error, so one slow call does not fail a game file', async () => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockRejectedValueOnce(timeout()).mockResolvedValueOnce(Response.json({ allowed: true }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).resolves.toEqual({ allowed: true });
    fetcher.mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));
    fetcher.mockResolvedValueOnce(Response.json({ allowed: false }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).resolves.toEqual({ allowed: false });
    expect(fetcher).toHaveBeenCalledTimes(4);
    const [first, second] = fetcher.mock.calls.slice(0, 2).map(([, init]) => init?.signal);
    expect(first).not.toBe(second);
  });

  it('releases a failed answer before trying again and stays closed when the retry also fails', async () => {
    const cancel = vi.fn();
    const failed = new Response(new ReadableStream({ cancel }), { status: 503 });
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(failed).mockResolvedValueOnce(Response.json({ allowed: true }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).resolves.toEqual({ allowed: true });
    expect(cancel).toHaveBeenCalled();
    fetcher.mockRejectedValueOnce(timeout()).mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).rejects.toThrow('unavailable');
  });

  it('stays closed after a second failure and never retries an answer', async () => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout());
    await expect(checkAuthorizationApi(origin, {}, fetcher)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockClear();
    fetcher.mockResolvedValueOnce(Response.json({ allowed: false }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).resolves.toEqual({ allowed: false });
    fetcher.mockResolvedValueOnce(new Response('bad request', { status: 400 }));
    await expect(checkAuthorizationApi(origin, {}, fetcher)).rejects.toThrow('unavailable');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
