import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';

const launchWebkit = vi.hoisted(() => vi.fn());
vi.mock('../src/browser.js', () => ({ launchWebkit }));
vi.mock('../src/browser-scope.js', () => ({ pageExceededMemory: async () => false }));
import { checkReviewPlay } from '../src/review-play.js';
import { watchReviewAccess } from '../src/review-play-access.js';

const origin = 'https://app.example.test';
const url = `${origin}/g/game/play?build=b1`;

function setup(
  options: {
    status?: number;
    role?: string;
    denial?: string;
    denialGame?: string;
    denialStatus?: number;
    denialMethod?: string;
    playAvailable?: boolean;
    denialDuringTap?: boolean;
    frame?: boolean;
  } = {},
) {
  const tap = vi.fn(async () => {
    if (options.denialDuringTap) throw new Error('timeout waiting for Play to become enabled');
  });
  const page = Object.assign(new EventEmitter(), {
    goto: vi.fn(async () => {
      if (options.denial) {
        page.emit('response', {
          url: () => `${origin}/api/v1/games/${options.denialGame ?? 'game'}`,
          status: () => options.denialStatus ?? 403,
          request: () => ({ method: () => options.denialMethod ?? 'GET' }),
          json: async () => ({ error: options.denial }),
        });
      }
      return { ok: () => true };
    }),
    getByRole: vi.fn(() => ({
      waitFor: vi.fn(async () => {
        if (options.denial && !options.playAvailable) throw new Error('timeout waiting for Play');
      }),
      tap,
    })),
    frames: () => [],
    locator: vi.fn(() => ({ count: async () => (options.frame ? 1 : 0) })),
    evaluate: vi.fn(async () => ({ seen: options.frame ?? true, connected: true })),
  });
  const get = vi.fn(async () => ({
    status: () => options.status ?? 200,
    ok: () => (options.status ?? 200) === 200,
    json: async () => ({ user: { id: 'qa-user' }, platformRole: options.role ?? 'qa' }),
  }));
  const context = {
    request: { get },
    addInitScript: vi.fn(),
    addCookies: vi.fn(),
    newPage: vi.fn(async () => page),
    close: vi.fn(async () => {}),
  };
  const browser = Object.assign(new EventEmitter(), {
    newContext: vi.fn(async () => context),
    close: vi.fn(async () => {}),
  });
  launchWebkit.mockResolvedValue(browser);
  return { page, context, browser, tap, get };
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('fails without a configured QA session before launching a browser', async () => {
  expect(await checkReviewPlay(url, undefined, undefined, { requireQa: true })).toMatchObject({
    verdict: 'fail',
    failure: 'session_missing',
  });
  expect(launchWebkit).not.toHaveBeenCalled();
});

it('distinguishes expired sessions and sessions without the QA role', async () => {
  const expired = setup({ status: 401 });
  expect(await checkReviewPlay(url, 'expired.json', undefined, { requireQa: true })).toMatchObject({
    verdict: 'fail',
    failure: 'session_expired',
  });
  expect(expired.context.newPage).not.toHaveBeenCalled();
  const ungranted = setup({ role: 'none' });
  expect(await checkReviewPlay(url, 'player.json', undefined, { requireQa: true })).toMatchObject({
    verdict: 'fail',
    failure: 'qa_role_required',
  });
  expect(ungranted.context.newPage).not.toHaveBeenCalled();
});

it('checks live-session expiry without requiring that account to have the QA role', async () => {
  const { context } = setup({ status: 401, role: 'none' });
  expect(await checkReviewPlay(url, 'live.json', undefined, { requireSession: true })).toMatchObject({
    verdict: 'fail',
    failure: 'session_expired',
  });
  expect(context.newPage).not.toHaveBeenCalled();
});

it('reports an expired supplied session even when no role option was requested', async () => {
  vi.useFakeTimers();
  const cookie = setup({ status: 401 });
  let pending = checkReviewPlay(url, undefined, 'session=redacted');
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await pending).toMatchObject({
    verdict: 'fail',
    failure: 'session_expired',
  });
  expect(cookie.context.newPage).not.toHaveBeenCalled();
  const state = setup({ status: 401 });
  pending = checkReviewPlay(url, 'expired.json');
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await pending).toMatchObject({
    verdict: 'fail',
    failure: 'session_expired',
  });
  expect(state.context.newPage).not.toHaveBeenCalled();
});

it('accepts an already-authorized live session without claiming it is a QA account', async () => {
  vi.useFakeTimers();
  setup({ role: 'none' });
  const pending = checkReviewPlay(url, 'live.json', undefined, { requireSession: true });
  await vi.advanceTimersByTimeAsync(61_000);
  const result = await pending;
  expect(result).toMatchObject({ verdict: 'pass', sessionVerified: true });
  expect(result.sessionRole).toBeUndefined();
});

it('checks an authorized QA session on the exact URL in iPhone WebKit for a full minute', async () => {
  vi.useFakeTimers();
  const { page, get, tap } = setup();
  const pending = checkReviewPlay(url, 'qa.json', undefined, { requireQa: true });
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await pending).toMatchObject({ verdict: 'pass', sessionRole: 'qa', browser: 'webkit' });
  expect(get).toHaveBeenCalledWith(`${origin}/api/v1/me`, expect.objectContaining({ maxRedirects: 0 }));
  expect(page.goto).toHaveBeenCalledWith(url, expect.any(Object));
  expect(tap).toHaveBeenCalledOnce();
});

it('does not pass if the QA session expires during the observation', async () => {
  vi.useFakeTimers();
  const { get } = setup();
  get.mockResolvedValueOnce({
    status: () => 200,
    ok: () => true,
    json: async () => ({ user: { id: 'qa-user' }, platformRole: 'qa' }),
  });
  get.mockResolvedValueOnce({
    status: () => 401,
    ok: () => false,
    json: async () => ({ user: { id: 'qa-user' }, platformRole: 'qa' }),
  });
  const pending = checkReviewPlay(url, 'qa.json', undefined, { requireQa: true });
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'session_expired' });
});

it('reports session expiry during the final live-generation recheck', async () => {
  vi.useFakeTimers();
  const { page, get } = setup();
  get.mockResolvedValueOnce({
    status: () => 200,
    ok: () => true,
    json: async () => ({ user: { id: 'live-user' }, platformRole: 'none' }),
  });
  get.mockResolvedValueOnce({
    status: () => 401,
    ok: () => false,
    json: async () => ({ user: { id: 'live-user' }, platformRole: 'none' }),
  });
  page.goto.mockImplementation(async () => {
    page.emit('response', {
      url: () => `${origin}/api/v1/games/game/live/42`,
      request: () => ({ method: () => 'GET' }),
      status: () => 200,
      ok: () => true,
      json: async () => ({ version: 'first' }),
    });
    return { ok: () => true };
  });
  const pending = checkReviewPlay(`${origin}/live/game/42`, 'live.json', undefined, { requireSession: true });
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'session_expired' });
});

it('reports session expiry during startup instead of a missing frame', async () => {
  vi.useFakeTimers();
  const { get } = setup({ frame: false });
  get.mockResolvedValueOnce({
    status: () => 200,
    ok: () => true,
    json: async () => ({ user: { id: 'qa-user' }, platformRole: 'qa' }),
  });
  get.mockResolvedValueOnce({
    status: () => 401,
    ok: () => false,
    json: async () => ({ user: { id: 'qa-user' }, platformRole: 'qa' }),
  });
  const pending = checkReviewPlay(url, 'qa.json', undefined, { requireQa: true });
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'session_expired' });
});

it('reports a missing storage-state file without exposing its path', async () => {
  setup();
  const browser = await launchWebkit();
  browser.newContext.mockRejectedValue(new Error('ENOENT: private session path'));
  const result = await checkReviewPlay(url, 'missing.json', undefined, { requireQa: true });
  expect(result).toMatchObject({ verdict: 'fail', failure: 'session_missing' });
  expect(JSON.stringify(result)).not.toContain('private session path');
});

it('reports a coming-soon API denial instead of a missing Play button or boot failure', async () => {
  const { tap } = setup({ denial: 'coming_soon' });
  expect(await checkReviewPlay(url, undefined, 'session=redacted')).toMatchObject({
    verdict: 'fail',
    failure: 'coming_soon',
  });
  expect(tap).not.toHaveBeenCalled();
});

it('reports a denial when a visible but disabled Play control times out on tap', async () => {
  setup({ denial: 'coming_soon', playAvailable: true, denialDuringTap: true });
  expect(await checkReviewPlay(url, undefined, 'session=redacted')).toMatchObject({
    verdict: 'fail',
    failure: 'coming_soon',
  });
});

it('matches live-resolve and the resolved game ID to the selected live link', async () => {
  const page = new EventEmitter();
  const access = watchReviewAccess(page as unknown as Page, `${origin}/live/restorebound/42`, true);
  const response = (path: string, status: number, body: unknown) => ({
    url: () => `${origin}/api/v1/games/${path}`,
    request: () => ({ method: () => 'GET' }),
    status: () => status,
    json: async () => body,
  });
  page.emit('response', response('live-resolve/restorebound/42', 200, { game: { id: 'g-actual' } }));
  page.emit('response', response('other/live/42', 403, { error: 'forbidden' }));
  page.emit('response', response('g-actual/live/42', 403, { error: 'coming_soon' }));
  expect((await access.failure())?.failure).toBe('coming_soon');
  access.dispose();
});

it('follows a short build link to its game', async () => {
  for (const [denied, failure] of [
    ['resolve/castle-game/builds/12bc34', 'access_denied'],
    ['g-actual', 'access_denied'],
    ['g-other', undefined],
  ] as const) {
    const page = new EventEmitter();
    const access = watchReviewAccess(page as unknown as Page, `${origin}/castle-game/build/12bc34`, true);
    const answer = (path: string, status: number, body: unknown) =>
      page.emit('response', {
        url: () => `${origin}/api/v1/games/${path}`,
        request: () => ({ method: () => 'GET' }),
        status: () => status,
        json: async () => body,
      });
    if (!denied.startsWith('resolve/'))
      answer('resolve/castle-game/builds/12bc34', 200, { gameId: 'g-actual', buildId: 'b1' });
    answer(denied, 403, { error: 'forbidden' });
    expect((await access.failure())?.failure).toBe(failure);
    access.dispose();
  }
});

it('matches a denial from the exact live-resolve request', async () => {
  const page = new EventEmitter();
  const access = watchReviewAccess(page as unknown as Page, `${origin}/live/restorebound/42`, true);
  page.emit('response', {
    url: () => `${origin}/api/v1/games/live-resolve/restorebound/42`,
    request: () => ({ method: () => 'GET' }),
    status: () => 403,
    json: async () => ({ error: 'forbidden' }),
  });
  expect((await access.failure())?.failure).toBe('access_denied');
  access.dispose();
});

it('reports an unavailable live preview without identifying a concealed 404 as a boot failure', async () => {
  const page = new EventEmitter();
  const access = watchReviewAccess(page as unknown as Page, `${origin}/live/restorebound/42`, true);
  const response = (path: string) => ({
    url: () => `${origin}/api/v1/games/${path}`,
    request: () => ({ method: () => 'GET' }),
    status: () => 404,
  });
  page.emit('response', response('other/live/42'));
  expect(await access.failure()).toBeUndefined();
  page.emit('response', response('live-resolve/restorebound/42'));
  expect((await access.failure())?.failure).toBe('game_unavailable');
  access.dispose();
});

it('reports a stale pinned live generation separately from a missing frame', async () => {
  const page = new EventEmitter();
  const access = watchReviewAccess(page as unknown as Page, `${origin}/live/restorebound/42?generation=old`, true);
  page.emit('response', {
    url: () => `${origin}/api/v1/games/live-resolve/restorebound/42`,
    request: () => ({ method: () => 'GET' }),
    status: () => 200,
    json: async () => ({ game: { id: 'g-actual' } }),
  });
  page.emit('response', {
    url: () => `${origin}/api/v1/games/g-actual/live/42?generation=old`,
    request: () => ({ method: () => 'GET' }),
    status: () => 409,
  });
  expect((await access.failure())?.failure).toBe('generation_changed');
  access.dispose();
});

it('reports a denied slice artifact access check as unavailable before blaming the missing frame', async () => {
  vi.useFakeTimers();
  const { page, tap } = setup({ frame: false });
  tap.mockImplementation(async () => {
    page.emit('response', {
      url: () => `${origin}/api/v1/artifacts/access`,
      request: () => ({ method: () => 'POST', postDataJSON: () => ({ gameId: 'game', buildId: 'b1' }) }),
      status: () => 404,
    });
  });
  const pending = checkReviewPlay(url, 'qa.json', undefined, { requireQa: true });
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'game_unavailable' });
});

it('only attributes frame-binding denials for the selected game and build', async () => {
  const page = new EventEmitter();
  const access = watchReviewAccess(page as unknown as Page, `${origin}/play/restorebound?build=b1`, true);
  const response = (
    path: string,
    status: number,
    body: unknown,
    binding?: { game: string; build: string; kind: string; ticket?: string },
  ) => ({
    url: () => `${origin}/api/v1/${path}`,
    request: () => ({ method: () => (binding ? 'POST' : 'GET'), postDataJSON: () => binding }),
    status: () => status,
    json: async () => body,
  });
  page.emit('response', response('games/resolve/restorebound', 200, { game: { id: 'g-actual' } }));
  page.emit('response', response('artifacts/frame-bindings', 404, {}, { game: 'other', build: 'b1', kind: 'build' }));
  page.emit(
    'response',
    response('artifacts/frame-bindings', 404, {}, { game: 'g-actual', build: 'other', kind: 'build' }),
  );
  page.emit(
    'response',
    response('artifacts/frame-bindings', 404, {}, { game: 'g-actual', build: 'b1', kind: 'preview', ticket: '42' }),
  );
  expect(await access.failure()).toBeUndefined();
  page.emit(
    'response',
    response('artifacts/frame-bindings', 404, {}, { game: 'g-actual', build: 'b1', kind: 'build' }),
  );
  expect((await access.failure())?.failure).toBe('game_unavailable');
  access.dispose();
});

it.each([
  [401, 'session_expired'],
  [403, 'access_denied'],
] as const)(
  'classifies a matching frame-binding HTTP %i without hiding it as a boot failure',
  async (status, expected) => {
    const page = new EventEmitter();
    const access = watchReviewAccess(page as unknown as Page, url, true);
    page.emit('response', {
      url: () => `${origin}/api/v1/artifacts/frame-bindings`,
      request: () => ({ method: () => 'POST', postDataJSON: () => ({ game: 'game', build: 'b1', kind: 'build' }) }),
      status: () => status,
      json: async () => ({ error: 'forbidden' }),
    });
    expect((await access.failure())?.failure).toBe(expected);
    access.dispose();
  },
);

it('matches a live binding denial only for the selected ticket and generation', async () => {
  const page = new EventEmitter();
  const access = watchReviewAccess(page as unknown as Page, `${origin}/live/game/42?generation=selected`, true);
  const denial = (ticket: string, build: string) => ({
    url: () => `${origin}/api/v1/artifacts/frame-bindings`,
    request: () => ({ method: () => 'POST', postDataJSON: () => ({ game: 'game', kind: 'live', ticket, build }) }),
    status: () => 404,
  });
  page.emit('response', denial('43', 'selected'));
  page.emit('response', denial('42', 'old'));
  expect(await access.failure()).toBeUndefined();
  page.emit('response', denial('42', 'selected'));
  expect((await access.failure())?.failure).toBe('game_unavailable');
  access.dispose();
});

it('reports the coming-soon denial on a slug play link before any game frame loads', async () => {
  vi.useFakeTimers();
  setup({ denial: 'coming_soon', denialGame: 'resolve/restorebound', frame: false });
  const pending = checkReviewPlay(`${origin}/play/restorebound?build=b1`, undefined, 'session=redacted');
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'coming_soon' });
});

it('does not mistake a denied play-telemetry POST for a failed game frame', async () => {
  vi.useFakeTimers();
  setup({ denial: 'forbidden', denialMethod: 'POST', playAvailable: true, frame: false });
  const pending = checkReviewPlay(url, 'qa.json');
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'frame_missing' });
});

it('does not mistake the optional published-build probe for a missing game', async () => {
  vi.useFakeTimers();
  setup({ denial: 'not_found', denialGame: 'game/published', denialStatus: 404, playAvailable: true, frame: false });
  const pending = checkReviewPlay(url, 'qa.json');
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'frame_missing' });
});

it('reports a missing game named published rather than ignoring its resolve response', async () => {
  const page = new EventEmitter();
  const access = watchReviewAccess(page as unknown as Page, `${origin}/play/published?build=b1`, true);
  page.emit('response', {
    url: () => `${origin}/api/v1/games/resolve/published`,
    request: () => ({ method: () => 'GET' }),
    status: () => 404,
  });
  expect((await access.failure())?.failure).toBe('game_unavailable');
  access.dispose();
});

it('does not attribute a denial for another game to the review target', async () => {
  setup({ denial: 'coming_soon', denialGame: 'other' });
  expect(await checkReviewPlay(url)).toMatchObject({ verdict: 'fail', failure: 'play_missing' });
});

it('separates a missing game frame from a frame that never reports readiness', async () => {
  vi.useFakeTimers();
  const missing = setup({ frame: false });
  let pending = checkReviewPlay(url);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'frame_missing' });
  missing.page.evaluate.mockResolvedValue({ seen: false, connected: true });
  missing.page.locator.mockReturnValue({ count: async () => 1 });
  pending = checkReviewPlay(url);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(await pending).toMatchObject({ verdict: 'fail', failure: 'first_frame_missing' });
});
