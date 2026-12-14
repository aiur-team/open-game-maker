import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  observeGameFrameFaults,
  openScopedPlay,
  releasePlayDesign,
  scopedPlayDocument,
  scopedPlayTarget,
  watchScopedPlayNetwork,
  type PlayPage,
} from '../src/qa-play-route.js';

const token = 'a'.repeat(43);
const games = 'https://games.example.test';
const app = 'https://app.example.test';
const build = new URL(`/d/game/candidate/${token}/`, games);
const opening = `${app}/g/game?test=1&build=candidate`;
const target = scopedPlayTarget(app, games, 'game', 'candidate', false);
const enforced = scopedPlayTarget(app, games, 'game', 'candidate', true);
const bootstrap = `${games}/frame-bootstrap/game/candidate/index.html?protocol=1`;
const index = `${app}/api/v1/artifacts/bytes/game/candidate/index.html`;
const legacy = new URL('index.html?protocol=1', build).href;
const mainFrame = {};
const gameFrame = { parentFrame: () => mainFrame };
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

  it('recognizes only the exact candidate document and honors enforced transport', () => {
    expect(scopedPlayDocument(enforced, new URL(bootstrap))).toBe('bootstrap');
    expect(scopedPlayDocument(enforced, new URL(bootstrap.replace('/candidate/', '/live/')))).toBeUndefined();
    expect(scopedPlayDocument(enforced, new URL(legacy))).toBeUndefined();
    expect(scopedPlayDocument(target, new URL(legacy))).toBe('legacy');
    expect(scopedPlayDocument(target, new URL(legacy.replace('/candidate/', '/live/')))).toBeUndefined();
  });

  it.each([build.href, app + target.assetPrefix])(
    'allows an absent cache plan without ignoring an authorization failure or missing required asset (%s)',
    (assetRoot) => {
      const listeners = new Map<string, (response: unknown) => void>();
      const page = {
        on: (event: string, listener: (response: unknown) => void) => listeners.set(event, listener),
        mainFrame: () => mainFrame,
      };
      const problem = vi.fn();
      watchScopedPlayNetwork(page as unknown as PlayPage, target, problem);
      const response = (path: string, missing: boolean) =>
        listeners.get('response')!({
          status: () => 404,
          headers: () => (missing ? { 'x-ogm-artifact-status': 'missing' } : {}),
          request: () => ({
            url: () => new URL(path, assetRoot).href,
            method: () => 'GET',
            frame: () => mainFrame,
            headers: () => ({ 'x-ogm-artifact-request': '1' }),
          }),
        });

      response('assets/cache-plan.json', true);
      expect(problem).not.toHaveBeenCalled();
      response('assets/cache-plan.json', false);
      expect(problem).toHaveBeenLastCalledWith('host', expect.stringContaining('HTTP 404'));
      response('assets/startup.js', true);
      expect(problem).toHaveBeenLastCalledWith('artifact', expect.stringContaining('missing file'));
    },
  );

  const document = (url: string, method = 'GET', navigation = true, status = 200) => ({
    url,
    method,
    navigation,
    status,
  });
  const bootstrapNavigation = document(bootstrap, 'POST');
  const assetRead = { ...document(index, 'GET', false), broker: true, fromMain: true };
  it.each([
    { name: 'authenticated game', actual: [bootstrapNavigation, assetRead], expected: true },
    { name: 'bootstrap without game bytes', actual: [bootstrapNavigation], expected: false },
    { name: 'game bytes without a bootstrap', actual: [assetRead], expected: false },
    { name: 'GET bootstrap', actual: [document(bootstrap), assetRead], expected: false },
    { name: 'denied byte request', actual: [bootstrapNavigation, { ...assetRead, status: 404 }], expected: false },
    { name: 'partial byte request', actual: [bootstrapNavigation, { ...assetRead, status: 206 }], expected: false },
    {
      name: 'byte request from an iframe',
      actual: [bootstrapNavigation, { ...assetRead, fromMain: false }],
      expected: false,
    },
    {
      name: 'byte request without the broker marker',
      actual: [bootstrapNavigation, { ...assetRead, broker: false }],
      expected: false,
    },
    {
      name: 'different build bytes',
      actual: [bootstrapNavigation, { ...assetRead, url: index.replace('/candidate/', '/live/') }],
      expected: false,
    },
    { name: 'legacy navigation during rollout', actual: [document(legacy)], expected: true },
    { name: 'legacy navigation after enforcement', actual: [document(legacy)], expected: false, enforce: true },
    { name: 'denied legacy navigation', actual: [document(legacy, 'GET', true, 404)], expected: false },
    { name: 'legacy subresource', actual: [document(legacy, 'GET', false)], expected: false },
    { name: 'wrong legacy build', actual: [document(legacy.replace('/candidate/', '/live/'))], expected: false },
    {
      name: 'wrong games origin',
      actual: [document(legacy.replace(games, 'https://other.example.test'))],
      expected: false,
    },
  ])('requires evidence of the requested game document for $name', async ({ actual, enforce, expected }) => {
    const waitForResponse = vi.fn(async (predicate: Predicate) => {
      for (const request of actual) {
        const response = {
          url: () => request.url,
          request: () => ({
            url: () => request.url,
            method: () => request.method,
            isNavigationRequest: () => request.navigation,
            frame: () => ('fromMain' in request && request.fromMain ? mainFrame : gameFrame),
            headers: () => ('broker' in request && request.broker ? { 'x-ogm-artifact-request': '1' } : {}),
          }),
          status: () => request.status,
        };
        if (typeof predicate === 'function' && (await predicate(response as never))) return response;
      }
      throw new Error('wait timed out');
    });
    const goto = vi.fn(async () => expect(waitForResponse).toHaveBeenCalledOnce());
    const page = { goto, waitForResponse, mainFrame: () => mainFrame };
    const result = openScopedPlay(page as unknown as PlayPage, opening, enforce ? enforced : target, 100);
    if (expected) await expect(result).resolves.toBeUndefined();
    else await expect(result).rejects.toThrow('could not load the requested scoped build');
    expect(goto).toHaveBeenCalledWith(opening, { timeout: 100 });
  });
});
