import { afterEach, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { createApp } from '../src/app/app.js';
import routes from '../src/artifacts/routes.js';
import * as authRoutes from '../src/auth/routes.js';
import { authorizedPreview } from '../src/artifacts/authorized-preview.js';
import { authorizedLive } from '../src/artifacts/authorized-live.js';
import { invalidateArtifactGrants } from '../src/artifacts/session-grants.js';
import { ids, setup } from './release-fixtures.js';

vi.mock('../src/artifacts/authorized-preview.js', () => ({ authorizedPreview: vi.fn() }));
vi.mock('../src/artifacts/authorized-live.js', () => ({ authorizedLive: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function context() {
  const { deps } = setup();
  deps.registry.principalResolvers = [
    async (c) => {
      c.set('sessionId', 'original-session');
      return { kind: 'user', userId: ids.user, displayName: 'Owner', platformRole: 'none', capability: 'creator' };
    },
  ];
  const now = new Date();
  deps.db
    .insert(schema.user)
    .values({
      id: ids.user,
      email: 'owner@example.test',
      name: 'Owner',
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  deps.db
    .insert(schema.session)
    .values({
      id: 'original-session',
      token: 'test-session',
      userId: ids.user,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
    })
    .run();
  vi.spyOn(authRoutes, 'authContextFor').mockReturnValue(
    {} as NonNullable<ReturnType<typeof authRoutes.authContextFor>>,
  );
  vi.mocked(authorizedPreview).mockReset().mockResolvedValue(true);
  vi.mocked(authorizedLive).mockReset().mockResolvedValue('lv-12345678-1234-1234-1234-123456789abc');
  const app = createApp(deps);
  app.route('/api/v1/artifacts', routes);
  const headers = { 'x-ogm-artifact-request': '1', 'sec-fetch-site': 'same-origin' };
  return {
    app,
    deps,
    headers,
    signOut: () => deps.db.delete(schema.session).where(eq(schema.session.id, 'original-session')).run(),
  };
}

const preview = 'preview-12345678-1234-1234-1234-123456789abc';
const live = '12345678-1234-1234-1234-123456789abc';

it.each(['preview', 'live'] as const)(
  'does not create a %s frame after sign-out during authorization',
  async (kind) => {
    const { app, headers, signOut } = context();
    const authorize = kind === 'preview' ? vi.mocked(authorizedPreview) : vi.mocked(authorizedLive);
    let finish!: (value: never) => void;
    authorize.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve as (value: never) => void)));
    const request = app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 'a'.repeat(32),
        kind,
        game: ids.game,
        build: kind === 'preview' ? preview : live,
        ticket: '123',
      }),
    });
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledOnce());
    signOut();
    finish((kind === 'preview' ? true : 'lv-12345678-1234-1234-1234-123456789abc') as never);
    expect((await request).status).toBe(404);
  },
);

it.each(['preview', 'live'] as const)(
  'stops %s bytes and frame renewal when the original session ends',
  async (kind) => {
    const { app, headers, signOut } = context();
    const build = kind === 'preview' ? preview : live;
    const registered = await app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: 'b'.repeat(32), kind, game: ids.game, build, ticket: '123' }),
    });
    expect(registered.status).toBe(200);
    const { binding } = (await registered.json()) as { binding: string };
    const frameHeaders = { ...headers, 'x-ogm-frame-binding': binding };
    const authorize = kind === 'preview' ? vi.mocked(authorizedPreview) : vi.mocked(authorizedLive);
    let finish!: (value: never) => void;
    authorize.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve as (value: never) => void)));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const request = app.request(`/api/v1/artifacts/${kind}-bytes/${ids.game}/123/${build}/game.js`, {
      headers: frameHeaders,
    });
    await vi.waitFor(() => expect(authorize).toHaveBeenCalledTimes(2));
    signOut();
    finish((kind === 'preview' ? true : 'lv-12345678-1234-1234-1234-123456789abc') as never);
    expect((await request).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
    expect(
      (await app.request('/api/v1/artifacts/frame-bindings/renew', { method: 'POST', headers: frameHeaders })).status,
    ).toBe(404);
  },
);

it('discards a pending games-host response when the session ends', async () => {
  const { app, headers, signOut } = context();
  const registered = await app.request('/api/v1/artifacts/frame-bindings', {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: 'c'.repeat(32), kind: 'preview', game: ids.game, build: preview, ticket: '123' }),
  });
  const { binding } = (await registered.json()) as { binding: string };
  let finish!: (response: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
  vi.stubGlobal('fetch', fetch);
  const request = app.request(`/api/v1/artifacts/preview-bytes/${ids.game}/123/${preview}/game.js`, {
    headers: { ...headers, 'x-ogm-frame-binding': binding },
  });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  signOut();
  finish(new Response('bytes', { headers: { 'x-ogm-transformed-integrity': 'identity' } }));
  expect((await request).status).toBe(404);
});

it.each(['bytes', 'media'] as const)('discards pending preview %s after review access is removed', async (kind) => {
  const { app, headers } = context();
  let frameHeaders: Record<string, string> = headers;
  if (kind === 'bytes') {
    const registered = await app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: 'd'.repeat(32), kind: 'preview', game: ids.game, build: preview, ticket: '123' }),
    });
    const { binding } = (await registered.json()) as { binding: string };
    frameHeaders = { ...headers, 'x-ogm-frame-binding': binding };
  }
  let finish!: (response: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
  vi.stubGlobal('fetch', fetch);
  const path =
    kind === 'bytes'
      ? `/api/v1/artifacts/preview-bytes/${ids.game}/123/${preview}/cover.png`
      : `/api/v1/artifacts/media/p/${ids.game}/123/${preview}/cover.png`;
  const request = app.request(path, { headers: frameHeaders });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  vi.mocked(authorizedPreview).mockResolvedValue(false);
  finish(new Response('bytes', { headers: { 'x-ogm-transformed-integrity': 'identity' } }));
  expect((await request).status).toBe(404);
});

it.each(['bytes', 'media'] as const)('discards pending preview %s after game revocation', async (kind) => {
  const { app, deps, headers } = context();
  let frameHeaders: Record<string, string> = headers;
  if (kind === 'bytes') {
    const registered = await app.request('/api/v1/artifacts/frame-bindings', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: 'e'.repeat(32), kind: 'preview', game: ids.game, build: preview, ticket: '123' }),
    });
    const { binding } = (await registered.json()) as { binding: string };
    frameHeaders = { ...headers, 'x-ogm-frame-binding': binding };
  }
  let finish!: (response: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
  vi.stubGlobal('fetch', fetch);
  const path =
    kind === 'bytes'
      ? `/api/v1/artifacts/preview-bytes/${ids.game}/123/${preview}/cover.png`
      : `/api/v1/artifacts/media/p/${ids.game}/123/${preview}/cover.png`;
  const request = app.request(path, { headers: frameHeaders });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  invalidateArtifactGrants(deps.db, 'game', ids.game);
  finish(new Response('bytes', { headers: { 'x-ogm-transformed-integrity': 'identity' } }));
  expect((await request).status).toBe(404);
});

it('does not forward preview media after sign-out during authorization', async () => {
  const { app, headers, signOut } = context();
  let finish!: (value: boolean) => void;
  vi.mocked(authorizedPreview).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const request = app.request(`/api/v1/artifacts/media/p/${ids.game}/123/${preview}/cover.png`, { headers });
  await vi.waitFor(() => expect(authorizedPreview).toHaveBeenCalledOnce());
  signOut();
  finish(true);
  expect((await request).status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});
