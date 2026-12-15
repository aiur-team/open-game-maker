import { expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { createApp } from '../src/app/app.js';
import artifactRoutes from '../src/artifacts/routes.js';
import previewRoutes from '../src/previews/routes.js';
import { ids, setup } from './release-fixtures.js';
import { invalidateArtifactGrants } from '../src/artifacts/session-grants.js';

const state = vi.hoisted(() => ({
  version: '12345678-1234-1234-1234-123456789abc',
  accessId: 'lv-11111111-1111-1111-1111-111111111111',
  available: true,
  checks: 0,
  beforeWorkspaceCheck: undefined as (() => Promise<void>) | undefined,
  waitForIssue: false,
  releaseIssue: undefined as (() => void) | undefined,
}));
vi.mock('../src/previews/live.js', () => ({
  currentLiveVersion: async () => {
    state.checks += 1;
    await state.beforeWorkspaceCheck?.();
    return state.available ? state.version : null;
  },
  issueLiveAccess: async () => {
    if (state.waitForIssue) await new Promise<void>((resolve) => (state.releaseIssue = resolve));
    return { accessId: state.accessId, version: state.version, design: {} };
  },
}));

it('keeps live capabilities server-side and rechecks access and generation for every byte request', async () => {
  const { deps } = setup();
  let signedIn = true;
  let creator = true;
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('agentAuthenticated', true);
      c.set('sessionId', 'live-session');
      return signedIn
        ? {
            kind: 'user',
            userId: ids.user,
            displayName: 'Owner',
            platformRole: 'none',
            capability: creator ? 'creator' : 'player',
          }
        : null;
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1', previewRoutes);
  app.route('/api/v1/artifacts', artifactRoutes);
  const fetch = vi.fn(async (target: URL, init: RequestInit) => {
    void target;
    void init;
    return new Response('live bytes', {
      headers: { 'content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  let now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    const live = `/api/v1/games/${ids.game}/live/123`;
    const response = await app.request(live, {
      headers: { 'x-ogm-live-transport': '1', 'sec-fetch-site': 'same-origin' },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.version).toBe(state.version);
    expect(body).not.toHaveProperty('accessId');
    const path = `/api/v1/artifacts/live-bytes/${ids.game}/123/${state.version}/game.js`;
    const base = { 'x-ogm-artifact-request': '1', 'sec-fetch-site': 'same-origin' };
    const registration = await app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers: base,
      body: JSON.stringify({ id: 'a'.repeat(32), kind: 'live', game: ids.game, build: state.version, ticket: '123' }),
    });
    expect(registration.status).toBe(200);
    const { binding } = (await registration.json()) as { binding: string };
    const headers = { ...base, 'x-ogm-frame-binding': binding };
    const bytes = await app.request(path, { headers });
    expect(bytes.status).toBe(200);
    expect(await bytes.text()).toBe('live bytes');
    const [target, init] = fetch.mock.calls[0]!;
    expect(String(target)).toContain(
      `/hl/${ids.game}/lv-11111111-1111-1111-1111-111111111111/${state.version}/game.js`,
    );
    expect(new Headers(init!.headers).get('x-ogm-artifact-proof')).toBeTruthy();
    const restarted = createApp({ ...deps });
    restarted.route('/api/v1/artifacts', artifactRoutes);
    expect((await restarted.request(path, { headers })).status).toBe(200);
    const pinnedVersion = state.version;
    state.version = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    expect((await app.request(path, { headers })).status).toBe(200);
    state.version = pinnedVersion;
    expect(state.checks).toBe(2);
    expect((await app.request(path, { headers: { ...headers, 'sec-fetch-site': 'cross-site' } })).status).toBe(404);
    const game = deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
    deps.db.update(schema.games).set({ slug: 'different-live-scope' }).where(eq(schema.games.id, ids.game)).run();
    expect((await app.request(path, { headers })).status).toBe(404);
    deps.db.update(schema.games).set({ slug: game.slug }).where(eq(schema.games.id, ids.game)).run();
    expect(
      (
        await app.request(live, {
          headers: { 'x-ogm-live-transport': '1', 'sec-fetch-site': 'same-origin' },
        })
      ).status,
    ).toBe(200);
    creator = false;
    expect((await app.request(path, { headers })).status).toBe(404);
    creator = true;
    state.available = false;
    now += 1_001;
    expect((await app.request(path, { headers })).status).toBe(404);
    state.available = true;
    invalidateArtifactGrants(deps.db, 'game', ids.game);
    expect((await app.request(path, { headers })).status).toBe(404);
    expect(
      (
        await app.request(live, {
          headers: { 'x-ogm-live-transport': '1', 'sec-fetch-site': 'same-origin' },
        })
      ).status,
    ).toBe(200);
    signedIn = false;
    expect((await app.request(path, { headers })).status).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally {
    state.available = true;
    state.checks = 0;
    clock.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('does not issue a live binding if the game epoch changes while resolving the workspace', async () => {
  const { deps } = setup();
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('agentAuthenticated', true);
      c.set('sessionId', 'live-session');
      return { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' };
    },
  ];
  const app = createApp(deps);
  app.route('/api/v1', previewRoutes);
  state.waitForIssue = true;
  try {
    const pending = app.request(`/api/v1/games/${ids.game}/live/123`, {
      headers: { 'x-ogm-live-transport': '1', 'sec-fetch-site': 'same-origin' },
    });
    await vi.waitFor(() => expect(state.releaseIssue).toBeTypeOf('function'));
    invalidateArtifactGrants(deps.db, 'game', ids.game);
    state.releaseIssue!();
    expect((await pending).status).toBe(404);
  } finally {
    state.waitForIssue = false;
    state.releaseIssue = undefined;
  }
});

it.each([
  { phase: 'workspace check', status: undefined },
  { phase: 'asset fetch', status: 200 },
  { phase: 'expired asset fetch', status: 404 },
])(
  'serves an in-flight live asset when another tab opens the same generation during the $phase',
  async ({ status }) => {
    const { deps } = setup();
    deps.registry.principalResolvers = [
      async (c) => {
        c.set('agentAuthenticated', true);
        c.set('sessionId', 'live-session');
        return { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' };
      },
    ];
    const app = createApp(deps);
    app.route('/api/v1', previewRoutes);
    app.route('/api/v1/artifacts', artifactRoutes);
    const live = `/api/v1/games/${ids.game}/live/123`;
    const path = `/api/v1/artifacts/live-bytes/${ids.game}/123/${state.version}/game.js`;
    const base = { 'x-ogm-artifact-request': '1', 'sec-fetch-site': 'same-origin' };
    const initialAccessId = state.accessId;
    const refreshedAccessId = 'lv-22222222-2222-2222-2222-222222222222';
    const cancel = vi.fn();
    const responseHeaders = { 'content-type': 'text/javascript', 'x-ogm-transformed-integrity': 'identity' };
    const fetch = vi.fn<(target: URL) => Promise<Response>>(
      async () => new Response('refreshed live bytes', { headers: responseHeaders }),
    );
    const reopen = async () => {
      state.accessId = refreshedAccessId;
      expect((await app.request(live)).status).toBe(200);
    };
    if (status !== undefined) {
      fetch.mockImplementationOnce(async () => {
        await reopen();
        return new Response(new ReadableStream({ cancel }), { status, headers: responseHeaders });
      });
    }
    vi.stubGlobal('fetch', fetch);
    try {
      expect((await app.request(live)).status).toBe(200);
      const registration = await app.request('/api/v1/artifacts/frame-bindings', {
        method: 'POST',
        headers: base,
        body: JSON.stringify({ id: 'a'.repeat(32), kind: 'live', game: ids.game, build: state.version, ticket: '123' }),
      });
      expect(registration.status).toBe(200);
      const { binding } = (await registration.json()) as { binding: string };
      const restarted = createApp({ ...deps });
      restarted.route('/api/v1/artifacts', artifactRoutes);
      if (status === undefined) state.beforeWorkspaceCheck = reopen;
      const bytes = await restarted.request(path, { headers: { ...base, 'x-ogm-frame-binding': binding } });
      expect(bytes.status).toBe(200);
      expect(await bytes.text()).toBe('refreshed live bytes');
      expect(fetch.mock.calls.map(([target]) => target.pathname.split('/')[3])).toEqual(
        status === undefined ? [refreshedAccessId] : [initialAccessId, refreshedAccessId],
      );
      expect(cancel).toHaveBeenCalledTimes(status === undefined ? 0 : 1);
    } finally {
      state.accessId = initialAccessId;
      state.beforeWorkspaceCheck = undefined;
      state.checks = 0;
      vi.unstubAllGlobals();
    }
  },
);
