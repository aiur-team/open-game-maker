import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';

import { AGENT_ROUTE_CLOSED } from '@ogm/contracts/agents';

import { liveAgent } from '../agents/store.js';
import { agentRoutes, neverForAgents } from './agent-table.js';
import { HttpError } from './errors.js';
import type { ApiBindings, AppDeps } from './types.js';

/** Whether the table opens a mounted route to agents, closes it, or does not know it. */
export function agentRule(method: string, path: string): 'open' | 'never' | undefined {
  if (neverForAgents.some((prefix) => path.startsWith(prefix))) return 'never';
  return agentRoutes[path]?.split(' ').includes(method) ? 'open' : undefined;
}

/**
 * The one decision about which originals an agent may read: those whose licence lets files be passed on. Previews always
 * may leave, and so do the files inside a game's build, which whoever may play it gets. The instance's own setting for it (#4694) belongs here.
 */
export function requireOriginalForAgent(c: Context<ApiBindings>, redistribution: string | undefined): void {
  const principal = c.get('principal');
  if (principal.kind === 'user' && principal.agent && redistribution !== 'free')
    throw new HttpError(403, 'asset_original_restricted');
}

/** A stream outlives the check at its start, so each part it sends asks again whether the agent still is signed in. */
function endWithAgent(deps: AppDeps, agentId: string, response: Response): Response {
  const body = response.body!.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (liveAgent(deps.db, agentId)) controller.enqueue(chunk);
        else controller.terminate();
      },
    }),
  );
  return new Response(body, response);
}

/**
 * Agents (#4691) reach only the routes that agent-table.ts lists, as their owner; an unlisted route refuses them.
 * It runs after the principal and before every context, and judges the routes that will answer, not the typed address.
 */
export function agentGate(): MiddlewareHandler<ApiBindings> {
  return async (c, next) => {
    const principal = c.get('principal');
    if (principal.kind !== 'user' || !principal.agent) return next();
    // `ALL` entries are middleware, or the refusals that scanRoutes puts before a context.
    const routes = matchedRoutes(c).filter(({ method }) => method !== 'ALL');
    if (routes.length === 0 || routes.some(({ method, path }) => agentRule(method, path) !== 'open'))
      throw new HttpError(403, AGENT_ROUTE_CLOSED);
    await next();
    if (c.res.body && c.res.headers.get('content-type')?.startsWith('text/event-stream'))
      c.res = endWithAgent(c.get('deps'), principal.agent.id, c.res);
  };
}
