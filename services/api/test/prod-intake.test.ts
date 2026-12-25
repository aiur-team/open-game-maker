import { schema } from '@ogm/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { asUser, INTERNAL_TOKEN } from './helpers.js';
import { ids, reportsApp } from './reports-helpers.js';

const TOKEN = 'promotion-token-for-tests-0123456789';
const PROD = 'https://prod.example.test';
const branchId = 'branch_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const NOW = new Date('2026-12-24T09:00:00.000Z');

const play = () => ({
  events: [{ ts: NOW.toISOString(), branchId, env: 'published', sessionId: 's1', name: 'session_start' }],
});
const load = (gameId = ids.game) => ({
  events: [
    {
      ts: NOW.toISOString(),
      gameId,
      actor: 'human',
      activity: 'playtesting',
      boundary: 'point',
      source: 'sdk',
      meta: {},
    },
  ],
});
const crashed = () => ({
  events: [
    {
      kind: 'crash',
      crash: 'shell_error',
      message: 'boom',
      breadcrumbs: [],
      at: NOW.toISOString(),
      sessionId: '11111111-1111-4111-8111-111111111111',
      origin: 'https://app.example.test',
      appVersion: 'v1',
      device: 'test',
    },
  ],
});
const playPath = (gameId = ids.game) => `/api/v1/games/${gameId}/play-events`;
const sent = [
  [playPath(), play],
  ['/api/v1/analytics/events', load],
  ['/api/v1/telemetry/client-events', crashed],
] as const;

async function world() {
  const { deps: prod } = await reportsApp();
  const app = createApp(prod);
  await scanRoutes(app, { deps: prod, role: 'prod' });
  const { deps: studio, app: studioApp } = await reportsApp();
  prod.config.promotionToken = TOKEN;
  Object.assign(studio.config, { promotionToken: TOKEN, prodApiUrl: PROD, identitySource: 'prod' });
  const link = { down: false, loseAck: false };
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe(PROD);
    if (link.down || (link.loseAck && url.pathname.endsWith('/taken'))) return new Response(null, { status: 503 });
    return app.request(`${url.pathname}${url.search}`, init);
  });
  const post = (path: string, user: string | undefined, body: unknown) => {
    const headers = { ...(user ? asUser(user) : {}), 'content-type': 'application/json' };
    return app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
  };
  const pull = async () => {
    const init = { method: 'POST', headers: { 'x-ogm-internal': INTERNAL_TOKEN } };
    const answer = await studioApp.request('/internal/sync/intake/pull', init);
    return [answer.status, await answer.json()];
  };
  const stored = () => [
    studio.db.select().from(schema.creatorAnalyticsEvents).all().length,
    studio.db.select().from(schema.activityEvents).all().length,
    studio.db.select().from(schema.clientEvents).all().length,
  ];
  const waiting = () => prod.db.select().from(schema.prodIntake).all().length;
  return { app, prod, studio, link, post, pull, stored, waiting };
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('play statistics and app errors from production (#3738)', () => {
  it('arrive in the studio once each, also after the connection was down', async () => {
    const { studio, link, post, pull, stored, waiting } = await world();
    for (const [path, body] of sent) expect((await post(path, ids.player, body())).status).toBe(202);
    link.down = true;
    expect((await pull())[0]).toBe(502);
    expect(stored()).toEqual([0, 0, 0]);

    // The studio stored them but prod never heard so: they come again and are not stored again.
    vi.setSystemTime(new Date('2026-12-26T09:00:00.000Z'));
    Object.assign(link, { down: false, loseAck: true });
    expect((await pull())[0]).toBe(502);
    expect([stored(), waiting()]).toEqual([[1, 1, 1], 3]);
    link.loseAck = false;
    expect(await pull()).toEqual([200, { added: 0 }]);
    expect([stored(), waiting()]).toEqual([[1, 1, 1], 0]);
    expect(await pull()).toEqual([200, { added: 0 }]);
    // Dated when prod received them, and the crash is grouped for the listener.
    expect(studio.db.select().from(schema.clientEvents).all()).toMatchObject([
      { userId: ids.player, receivedAt: NOW.toISOString() },
    ]);
    expect(studio.db.select().from(schema.crashGroups).all()).toHaveLength(1);
  });

  it('keeps nothing from somebody signed out, or without access to the game', async () => {
    const { post, waiting } = await world();
    for (const [path, body] of sent) expect((await post(path, undefined, body())).status).toBe(401);
    for (const user of [ids.outsider, ids.player]) {
      expect((await post(playPath(ids.privateGame), user, play())).status).toBe(404);
      expect((await post('/api/v1/analytics/events', user, load(ids.privateGame))).status).toBe(403);
    }
    expect(waiting()).toBe(0);
  });

  it('refuses what is too large, too frequent or malformed, as the studio does', async () => {
    const { post, waiting } = await world();
    const many = { events: Array.from({ length: 201 }, () => play().events[0]) };
    expect((await post(playPath(), ids.player, many)).status).toBe(413);
    const big = { events: ['x'.repeat(70_000)] };
    expect((await post('/api/v1/telemetry/client-events', ids.player, big)).status).toBe(413);
    expect((await post('/api/v1/telemetry/client-events', ids.player, { events: [{}] })).status).toBe(400);
    const tooMany = { events: Array.from({ length: 501 }, () => load().events[0]) };
    expect((await post('/api/v1/analytics/events', ids.player, tooMany)).status).toBe(400);
    const bad = await post(playPath(), ids.player, { events: [{ name: 'nothing' }] });
    expect(await bad.json()).toMatchObject({ accepted: 0, rejected: 1 });
    expect(waiting()).toBe(0);
    const statuses = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await post(playPath(), ids.player, play())).status);
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
  });

  it('drops what nobody fetched for 30 days', async () => {
    const { post, pull, waiting } = await world();
    await post(playPath(), ids.player, play());
    vi.setSystemTime(new Date('2027-01-24T09:00:00.000Z'));
    expect(await pull()).toEqual([200, { added: 0 }]);
    expect(waiting()).toBe(0);
  });

  it('gives them to the studio only, and prod opens no other route of these', async () => {
    const { app, post } = await world();
    for (const headers of [{}, { authorization: `Bearer ${INTERNAL_TOKEN}` }, asUser(ids.owner)]) {
      expect((await app.request('/internal/sync/intake', { headers })).status).toBe(401);
      const taken = { method: 'POST', headers, body: '{"ids":[]}' };
      expect((await app.request('/internal/sync/intake/taken', taken)).status).toBe(401);
    }
    expect((await post('/internal/sync/intake/pull', ids.admin, {})).status).toBe(404);
    for (const path of [
      `/api/v1/games/${ids.game}/analytics/overview`,
      `/api/v1/games/${ids.game}/analytics/funnel`,
      '/api/v1/analytics/rollups',
    ])
      expect((await app.request(path, { headers: asUser(ids.admin) })).status).toBe(404);
  });
});
