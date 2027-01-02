import { randomUUID } from 'node:crypto';

import type { Principal } from '@ogm/contracts';
import { Hono } from 'hono';

import { agentName } from '../agents/store.js';
import { agentGate } from './agent-gate.js';
import { browserCors } from './browser-cors.js';
import { notFound, onError } from './errors.js';
import { maintenanceGate } from './maintenance.js';
import { makersOnly, principalMiddleware } from './principal.js';
import type { ApiBindings, AppDeps } from './types.js';

export { HttpError } from './errors.js';
export { createAppEvents, type AppEventMap, type AppEvents } from './events.js';
export { JOB_TOKEN_TTL_SEC, signJobToken, verifyJobToken } from './job-token.js';
export { requirePrincipal } from './principal.js';
export {
  createRegistry,
  type AiurClientResolver,
  type ChatJob,
  type ChatJobDirectory,
  type DraftScopeAssistant,
  resolveGame,
  type GameInfo,
  type GameResolver,
  type Registry,
  type Resolver,
  type TicketJob,
  type TicketJobResolver,
} from './registry.js';
export { scanRoutes } from './routes-scan.js';
export type { ApiBindings, AppDeps, LogLine } from './types.js';
export { parseBody, parseQuery } from './validate.js';
export { WS_TOKEN_TTL_SEC, signWsToken, verifyWsToken, type WsTokenClaims } from '../auth/ws-token.js';

const requestIdPattern = /^[A-Za-z0-9-]{1,64}$/;
const invitePathSegment =
  /(\/api\/v1\/(?:agents\/sign-ins|invites|join|short-links|web-shell\/(?:[^/]+\/)?join)\/)[^/]+/gi;

function requestLogPath(path: string): string {
  return path.replace(invitePathSegment, '$1:token');
}

// Routes are mounted afterwards by `scanRoutes`, so these middlewares run before every context.
export function createApp(deps: AppDeps): Hono<ApiBindings> {
  const app = new Hono<ApiBindings>();

  app.use(async (c, next) => {
    const started = performance.now();
    const incoming = c.req.header('x-request-id');
    const requestId = incoming && requestIdPattern.test(incoming) ? incoming : randomUUID();
    c.set('requestId', requestId);
    c.set('deps', deps);
    // Kept here because the principal exchanges an agent's credential for its session (auth/principal.ts).
    const authorization = c.req.header('authorization') ?? '';
    c.set('ask', async (path, change) =>
      app.request(new URL(path, c.req.url), {
        method: change?.method ?? 'GET',
        headers: {
          ...{ authorization, 'x-request-id': requestId },
          ...(change?.body ? { 'content-type': 'application/json' } : {}),
        },
        ...(change?.body ? { body: JSON.stringify(change.body) } : {}),
      }),
    );
    await next();
    c.header('x-request-id', requestId);
    // An ended key is refused before any route runs, and an MCP client looks for this header (#4787).
    if (c.res.status === 401 && c.req.path === '/api/v1/mcp') c.header('www-authenticate', 'Bearer');
    // What an agent does carries its name, so its owner's own actions can be told apart (#4691).
    const principal = c.get('principal') as Principal | undefined;
    const by = principal?.kind === 'user' && principal.agent ? principal : undefined;
    deps.log({
      event: 'request',
      method: c.req.method,
      path: requestLogPath(c.req.path),
      status: c.res.status,
      ms: Math.round(performance.now() - started),
      requestId,
      ...(by?.agent ? { userId: by.userId, agentId: by.agent.id, agent: agentName(deps.db, by.agent.id) } : {}),
    });
  });
  app.use(browserCors(), maintenanceGate(deps.sqlite), principalMiddleware(), agentGate());
  // Here and not in each route, so a new catalogue route follows the same rule.
  app.use('/api/catalog/*', makersOnly());
  app.onError(onError);
  app.notFound(notFound);

  return app;
}
