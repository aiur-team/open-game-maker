import { expect, it } from 'vitest';

import { AGENT_SCOPES } from '@ogm/contracts/agents';

import { agentRoutes } from '../src/app/agent-table.js';
import { agentRule } from '../src/app/agent-gate.js';
import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { makeDeps } from './helpers.js';

const mounted = async (role: 'studio' | 'prod') => {
  const deps = makeDeps();
  // Mounts the refusals of the identity routes too.
  deps.config.identitySource = 'prod';
  const app = createApp(deps);
  await scanRoutes(app, { deps, role });
  return app.routes.filter(({ method }) => method !== 'ALL').map(({ method, path }) => `${method} ${path}`);
};

it('has a rule for every route, so a new route cannot open to agents or close by accident', async () => {
  const routes = new Set([...(await mounted('studio')), ...(await mounted('prod'))]);
  expect(routes.size).toBeGreaterThan(400);
  const unlisted = [...routes].filter((route) => {
    const [method, path] = route.split(' ') as [string, string];
    return agentRule(method, path) === undefined;
  });
  expect(unlisted, 'add these to src/app/agent-table.ts').toEqual([]);
  const stale = Object.entries(agentRoutes).flatMap(([path, methods]) =>
    Object.keys(methods)
      .map((method) => `${method} ${path}`)
      .filter((route) => !routes.has(route)),
  );
  expect(stale, 'remove these from src/app/agent-table.ts').toEqual([]);
});

it.each([
  ['POST', '/internal/operator/games'],
  ['GET', '/internal/anything/new'],
  ['POST', '/api/v1/internal/admin/x'],
  ['POST', '/auth/*'],
  ['GET', '/auth/*'],
  ['POST', '/auth/ws-token'],
  ['POST', '/api/v1/devices/pair-tokens'],
  ['POST', '/api/v1/devices/pair/claim'],
  ['GET', '/api/v1/me/devices'],
  ['POST', '/api/v1/agents/sign-ins/:userCode/approve'],
  ['GET', '/api/v1/me/agents'],
  ['DELETE', '/api/v1/me/agents/:agentId'],
  ['POST', '/api/v1/voice/token'],
  ['POST', '/api/v1/voice/dictation-token'],
  ['GET', '/api/v1/admin/mail/:id'],
  ['POST', '/api/v1/push/subscriptions'],
  ['POST', '/api/v1/games/:gameId/builds/:buildId/input-override'],
])('never opens %s %s', (method, path) => {
  expect(agentRule(method, path)).toBe('never');
});

it('keeps access, publishing and administration behind their own scopes', () => {
  expect(agentRule('PUT', '/api/v1/games/:gameId/access/:email')).toBe('share');
  expect(agentRule('POST', '/api/v1/invites')).toBe('share');
  expect(agentRule('POST', '/api/v1/rooms/:roomId/invites')).toBe('share');
  expect(agentRule('POST', '/api/v1/games/:gameId/publish')).toBe('publish');
  expect(agentRule('POST', '/api/v1/games/:gameId/review-rounds/:id/answer')).toBe('publish');
  for (const [path, methods] of Object.entries(agentRoutes))
    for (const rule of Object.values(methods)) {
      expect([...AGENT_SCOPES, 'never']).toContain(rule);
      if (path.startsWith('/api/v1/admin/') || path.startsWith('/api/v1/core/')) expect(rule).toBe('admin');
    }
});
