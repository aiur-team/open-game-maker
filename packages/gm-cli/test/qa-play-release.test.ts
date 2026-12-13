import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  observeGameFrameFaults,
  openScopedPlay,
  playGrant,
  releasePlayDesign,
  watchScopedPlayNetwork,
  type PlayPage,
} from '../src/qa-play-route.js';

const token = 'a'.repeat(43);
const games = 'https://games.example.test';
const build = new URL(`/d/game/candidate/${token}/`, games);
const opening = 'https://app.example.test/g/game?test=1&build=candidate';
type Predicate = Parameters<PlayPage['waitForResponse']>[0];

afterEach(() => vi.unstubAllGlobals());

describe('scoped candidate play', () => {
  it('records trusted unhandled rejections even when the reason has no message', () => {
    const listeners = new Map<string, (event: unknown) => void>();
    const report = vi.fn(async () => undefined);
    vi.stubGlobal('window', {
      __ogmQaGameFrameFault: report,
      addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener),
    });
    observeGameFrameFaults();
    const reject = listeners.get('unhandledrejection')!;
    reject({ isTrusted: false, reason: 'synthetic' });
    reject({ isTrusted: true, reason: { code: 42 } });
    reject({ isTrusted: true, reason: new Error('load failed') });
    expect(report.mock.calls).toEqual([['unhandled promise rejection'], ['load failed']]);
  });

  it('requires the folded candidate document from the exact requested revision', async () => {
    const doc = { check: 'folded' };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ designRev: 17, doc }))
      .mockResolvedValueOnce(Response.json({ designRev: 18, doc }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    vi.stubGlobal('fetch', fetcher);
    const candidate = { port: '8080', token: 'fixture', gameId: 'game', buildId: 'candidate', designRev: 17 };
    await expect(releasePlayDesign(candidate)).resolves.toEqual({ value: doc });
    expect(fetcher).toHaveBeenCalledWith(
      'http://127.0.0.1:8080/internal/operator/games/game/builds/candidate/release-design?rev=17',
      expect.objectContaining({ headers: { 'x-ogm-internal': 'fixture' }, redirect: 'error' }),
    );
    await expect(releasePlayDesign(candidate)).resolves.toMatchObject({
      failure: 'host',
      error: expect.stringContaining('did not match'),
    });
    await expect(releasePlayDesign(candidate)).resolves.toMatchObject({
      failure: 'host',
      error: expect.stringContaining('HTTP 409'),
    });
  });

  it('accepts only the grant scoped to the requested game and build', () => {
    expect(playGrant(build, 'game', 'candidate')).toBe(token);
    expect(playGrant(build, 'other', 'candidate')).toBeUndefined();
    expect(playGrant(build, 'game', 'live')).toBeUndefined();
    expect(playGrant(new URL('manifest.json', build), 'game', 'candidate')).toBeUndefined();
  });

  it('allows an absent cache plan without ignoring an authorization failure or a missing required asset', () => {
    const listeners = new Map<string, (response: unknown) => void>();
    const page = { on: (event: string, listener: (response: unknown) => void) => listeners.set(event, listener) };
    const problem = vi.fn();
    watchScopedPlayNetwork(page as unknown as PlayPage, new URL(opening).origin, build, problem);
    const response = (path: string, missing: boolean) =>
      listeners.get('response')!({
        status: () => 404,
        headers: () => (missing ? { 'x-ogm-artifact-status': 'missing' } : {}),
        request: () => ({ url: () => new URL(path, build).href }),
      });

    response('assets/cache-plan.json', true);
    expect(problem).not.toHaveBeenCalled();
    response('assets/cache-plan.json', false);
    expect(problem).toHaveBeenLastCalledWith('host', expect.stringContaining('HTTP 404'));
    response('assets/startup.js', true);
    expect(problem).toHaveBeenLastCalledWith('artifact', expect.stringContaining('missing file'));
  });

  it.each([
    { actual: new URL('index.html?protocol=1', build).href, navigation: true, ok: true, expected: true },
    { actual: new URL('index.html', build).href, navigation: true, ok: false, expected: false },
    { actual: new URL('index.html', build).href, navigation: false, ok: true, expected: false },
    { actual: `${games}/d/game/live/${token}/index.html`, navigation: true, ok: true, expected: false },
    {
      actual: `https://other.example.test/d/game/candidate/${token}/index.html`,
      navigation: true,
      ok: true,
      expected: false,
    },
  ])(
    'requires a successful document from the scoped game origin ($actual)',
    async ({ actual, navigation, ok, expected }) => {
      const response = {
        url: () => actual,
        request: () => ({ isNavigationRequest: () => navigation }),
        ok: () => ok,
      };
      const waitForResponse = vi.fn(async (predicate: Predicate) => {
        if (typeof predicate === 'function' && (await predicate(response as never))) return response;
        throw new Error('wait timed out');
      });
      const goto = vi.fn(async () => expect(waitForResponse).toHaveBeenCalledOnce());
      const result = openScopedPlay({ goto, waitForResponse } as unknown as PlayPage, opening, build, 100);
      if (expected) await expect(result).resolves.toBeUndefined();
      else await expect(result).rejects.toThrow('could not load the requested scoped build');
      expect(goto).toHaveBeenCalledWith(opening, { timeout: 100 });
    },
  );
});
