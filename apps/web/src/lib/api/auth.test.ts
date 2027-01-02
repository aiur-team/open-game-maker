import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AUTH_REQUEST_TIMEOUT_MS,
  authFetch,
  getAuthCapabilities,
  connectGitHubInstallation,
  getGitHubStatus,
  gitHubInstallUrl,
  getRepoVisibilityDefault,
  readGitHubInstallState,
  safeNext,
  setRepoVisibilityDefault,
  signOut,
} from './auth';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/signin');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('auth client helpers', () => {
  it('sends the expected session ID with a Settings sign-out', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(JSON.stringify({ success: true }), { headers: { 'content-type': 'application/json' } }),
    );
    vi.stubGlobal('fetch', fetch);

    await signOut('initial-session');
    const [url, request] = fetch.mock.calls.at(-1)!;
    expect(new URL(String(url), window.location.origin).pathname).toBe('/auth/sign-out');
    expect(new Headers(request?.headers).get('x-ogm-expected-session-id')).toBe('initial-session');
  });

  it('reads the configured sign-in methods from the same-origin auth route', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ providers: ['magic-link', 'passkey'] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(getAuthCapabilities()).resolves.toEqual({ providers: ['magic-link', 'passkey'] });
    expect(fetch).toHaveBeenCalledWith('/auth/providers', expect.objectContaining({ credentials: 'include' }));
  });

  it('retries an aborted auth request once', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('fetch aborted', 'AbortError'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ providers: ['magic-link'] }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetch);
    await expect(getAuthCapabilities()).resolves.toEqual({ providers: ['magic-link'] });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    '/auth/sign-in/magic-link',
    '/auth/passkey/generate-authenticate-options',
    '/auth/passkey/generate-register-options',
  ])('retries an aborted %s request once', async (path) => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('aborted', 'AbortError'))
      .mockResolvedValueOnce(new Response('ok'));
    vi.stubGlobal('fetch', fetch);
    expect((await authFetch(path)).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockReset().mockRejectedValue(new DOMException('fetch aborted', 'AbortError'));
    await expect(authFetch('/auth/passkey/verify-registration', { method: 'POST' })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('aborts a stalled same-origin auth request at the client deadline', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        }),
    );
    vi.stubGlobal('fetch', fetch);

    const request = expect(getAuthCapabilities()).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(AUTH_REQUEST_TIMEOUT_MS * 2);

    await request;
    vi.useRealTimers();
  });

  it('reads the GitHub connection the API stored, not Better Auth accounts', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ connected: true, login: 'octocat' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(getGitHubStatus()).resolves.toEqual({ connected: true, login: 'octocat' });
    expect(fetch).toHaveBeenCalledWith('/api/v1/github/connection', expect.anything());
  });

  it('posts the installation ID, OAuth code and initiating user', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(JSON.stringify({ connected: true, login: 'octocat' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(connectGitHubInstallation('4242', 'code-abc', 'creator')).resolves.toEqual({
      connected: true,
      login: 'octocat',
    });
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/github/connect');
    const request = fetch.mock.calls[0]?.[1];
    expect(request).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ installationId: '4242', code: 'code-abc' }),
    });
    expect(new Headers(request?.headers).get('x-ogm-expected-user-id')).toBe('creator');
  });

  it('builds the App installation URL with a tab nonce and next as state, or null without a slug', () => {
    const url = new URL(gitHubInstallUrl('/games', 'creator', 'ogm-app') ?? '');
    const state = url.searchParams.get('state');

    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/apps/ogm-app/installations/new');
    expect(state).toMatch(/^[0-9a-f-]{36}:\/games$/u);
    expect(gitHubInstallUrl('/games', 'creator', '')).toBeNull();
  });

  it('accepts only the install state this tab started, once', () => {
    const state = new URL(gitHubInstallUrl('/g/1?x=a:b', 'creator', 'ogm-app') ?? '').searchParams.get('state');

    expect(readGitHubInstallState('someone-else:/games', 'creator')).toBeNull();
    expect(readGitHubInstallState(null, 'creator')).toBeNull();
    expect(readGitHubInstallState(state, 'creator')).toBe('/g/1?x=a:b');
    expect(readGitHubInstallState(state, 'creator')).toBeNull();
  });

  it('discards a pending GitHub connection when the signed-in account has changed', () => {
    const url = gitHubInstallUrl('/settings', 'first-creator', 'ogm-app');
    const state = new URL(url ?? '').searchParams.get('state');

    expect(readGitHubInstallState(state, 'second-creator')).toBeNull();
    expect(readGitHubInstallState(state, 'first-creator')).toBeNull();
  });

  it('does not start a GitHub install when the tab cannot store the nonce', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage access denied', 'SecurityError');
    });

    expect(gitHubInstallUrl('/settings', 'creator', 'ogm-app')).toBeNull();
  });

  it.each(['getItem', 'removeItem'] as const)('rejects callback state when sessionStorage.%s fails', (method) => {
    const state = new URL(gitHubInstallUrl('/settings', 'creator', 'ogm-app') ?? '').searchParams.get('state');
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('Storage access denied', 'SecurityError');
    });

    expect(readGitHubInstallState(state, 'creator')).toBeNull();
  });

  it('uses private visibility by default and persists an explicit choice', () => {
    expect(getRepoVisibilityDefault()).toBe('private');
    setRepoVisibilityDefault('public');
    expect(getRepoVisibilityDefault()).toBe('public');
    expect(localStorage.getItem('ogm.repoVisibility')).toBe('public');
  });

  it('keeps next destinations on this origin', () => {
    expect(safeNext('/games?sort=recent', '/signin')).toBe('/games?sort=recent');
    expect(safeNext('//example.com', '/signin')).toBe('/signin');
    expect(safeNext('/\\example.com', '/signin')).toBe('/signin');
  });
});

describe('signing out with an unfinished New Game', () => {
  const sessionHere = { id: 's1', userId: 'kim' };
  it.each([
    ['ends it with the maker’s last sign-in', [sessionHere], true],
    ['keeps it while another device is signed in', [sessionHere, { id: 's2', userId: 'kim' }], false],
  ])('%s (#5135)', async (_case, sessions, ended) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
      String(input).includes('list-sessions')
        ? Response.json(sessions)
        : Response.json({ success: true }, { headers: { 'x-ogm-user-id': 'kim' } }),
    );
    vi.stubGlobal('fetch', fetch);
    await signOut('s1');
    const calls = fetch.mock.calls.map(
      ([input, init]) => `${init?.method} ${new URL(String(input), window.location.origin).pathname}`,
    );
    expect(calls.includes('DELETE /api/v1/new-game/unfinished')).toBe(ended);
    expect(calls.at(-1)).toBe('POST /auth/sign-out');
  });
});
