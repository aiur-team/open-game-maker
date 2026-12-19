import { describe, expect, it } from 'vitest';

import { createApp } from '../src/app/app.js';
import { isAgentRoute, isQaPreviewRead } from '../src/app/agent-routes.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';
import * as jobs from '../src/jobs/routes.js';
import * as chat from '../src/build-chat/routes.js';
import * as commands from '../src/commands/routes.js';
import * as jobCommands from '../src/job-commands/routes.js';
import * as drafts from '../src/game-drafts/routes.js';
import * as newGameLogos from '../src/new-game-logos/routes.js';
import * as executor from '../src/executor-thread/routes.js';
import * as workers from '../src/worker-progress/routes.js';
import * as reviews from '../src/review-rounds/routes.js';
import * as reviewLedger from '../src/reviews/routes.js';
import * as previews from '../src/previews/routes.js';
import * as buildOrder from '../src/build-order/routes.js';

describe('agent route session boundary', () => {
  const routes = [
    '/api/v1/jobs/j/chat',
    '/api/v1/jobs',
    '/api/v1/game-drafts',
    '/api/v1/new-game/logos',
    '/api/v1/me/executor/thread/messages',
    '/api/v1/me/commands',
    '/api/v1/energy/admin/caps',
    '/api/v1/energy',
    '/api/v1/analytics/builds/j/timeline',
    '/api/v1/admin/allowances/u',
    '/api/v1/admin/users/u/weekly-budget',
    '/api/v1/core/commands/x/answer',
    '/api/v1/core/inbox-dismissals/x',
    '/api/v1/voice/token',
    '/api/v1/games/g/editor/previews',
    '/api/v1/games/g/commands',
    '/api/v1/games/g/question-session/dismiss',
    '/api/v1/games/g/inbox-dismissals/x',
    '/api/v1/games/g/review-rounds/r/answer',
    '/api/v1/games/g/review-play-check',
    '/api/v1/games/g/workers',
    '/api/v1/games/g/tickets/1/conversation',
    '/api/v1/games/g/previews/1/answer',
    '/api/v1/games/g/build-order',
    '/api/v1/games/g/build-order/feature',
  ];

  it('rejects anonymous, player, QA and stale sessions but preserves ordinary play routes', async () => {
    const deps = makeDeps();
    deps.config.instanceOwnerId = 'u';
    deps.registry.principalResolvers.push(async (c) => {
      const kind = c.req.header('x-test-kind');
      if (!kind) return null;
      c.set('agentAuthenticated', kind === 'fresh' || kind === 'player' || kind === 'qa');
      return {
        kind: 'user',
        userId: 'u',
        capability: kind === 'player' ? 'player' : 'creator',
        platformRole: kind === 'qa' ? 'qa' : 'admin',
      };
    });
    const app = createApp(deps);
    app.all('*', (c) => c.text('ok'));
    for (const path of routes) {
      expect(isAgentRoute(path), path).toBe(true);
      expect((await app.request(path)).status, path).toBe(401);
      for (const [kind, expected] of [
        ['player', 403],
        ['qa', 403],
        ['stale', 401],
        ['fresh', 200],
      ] as const) {
        expect((await app.request(path, { headers: { 'x-test-kind': kind } })).status, `${kind}: ${path}`).toBe(
          expected,
        );
      }
    }
    for (const path of [
      '/api/v1/games/g/play',
      '/api/v1/games/g/new-game-logo/option.png',
      '/api/v1/reports',
      '/ws/rooms',
    ]) {
      expect(isAgentRoute(path), path).toBe(false);
      expect((await app.request(path)).status, path).toBe(200);
    }
    expect((await app.request('/api/v1/%6aobs')).status).toBe(401);
    expect((await app.request('/api/v1/games', { method: 'POST' })).status).toBe(401);
    expect((await app.request('/api/v1/games/g/provision', { method: 'POST' })).status).toBe(401);
    expect((await app.request('/api/v1/games')).status).toBe(200);
    expect(
      (await app.request('/api/v1/new-game/logos', { method: 'POST', headers: { 'x-test-kind': 'stale' } })).status,
    ).toBe(401);
  });

  it('classifies every route in the agent-facing contexts', () => {
    for (const context of [
      jobs,
      chat,
      commands,
      jobCommands,
      drafts,
      newGameLogos,
      executor,
      workers,
      reviews,
      reviewLedger,
      previews,
      buildOrder,
    ]) {
      for (const { method, path } of context.default.routes) {
        if (method === 'ALL' || method === 'OPTIONS') continue;
        const base = context.prefix === '/' ? '' : context.prefix.replace(/\/$/u, '');
        const route = `${base}${path === '/' ? '' : path}`.replace(/:[A-Za-z0-9_]+/gu, 'sample');
        if (route === '/api/v1/me/review-games') continue;
        expect(isAgentRoute(route, method), `${method} ${route}`).toBe(true);
      }
    }
  });

  it('rejects anonymous users and players on each mounted agent route', async () => {
    const deps = makeDeps();
    installUsers(deps, [
      { kind: 'user', userId: 'player', capability: 'player', platformRole: 'none', email: 'player@example.test' },
    ]);
    const { app } = await makeApp(deps);
    const routes = app.routes.filter(
      ({ method, path }) => method !== 'ALL' && method !== 'OPTIONS' && isAgentRoute(path, method),
    );
    expect(routes.length).toBeGreaterThan(30);
    for (const { method, path } of routes) {
      const url = path.replace(/:[A-Za-z0-9_]+/gu, 'sample');
      expect((await app.request(url, { method })).status, `${method} ${path}`).toBe(401);
      /* A player may read previews of a game they can play (Kevin 2026-12-17); this game does not exist. */
      const player = await app.request(url, { method, headers: asUser('player') });
      expect(player.status, `${method} ${path}`).toBe(isQaPreviewRead(url, method) ? 404 : 403);
    }
  }, 60_000);

  it('leaves retired scope-session and preview-history routes unmounted', async () => {
    const { app } = await makeApp();
    for (const [method, path] of [
      ['GET', '/api/v1/games/g/editor/preview-history'],
      ['POST', '/api/v1/games/g/scope/sessions'],
      ['GET', '/api/v1/games/g/scope/sessions/s'],
      ['POST', '/api/v1/games/g/scope/sessions/s/revisions'],
      ['POST', '/api/v1/games/g/scope/sessions/s/images'],
      ['POST', '/api/v1/games/g/scope/sessions/s/abandon'],
    ] as const) {
      expect((await app.request(path, { method })).status).toBe(404);
    }
  });
});
