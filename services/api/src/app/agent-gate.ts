import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';

import { AGENT_ROUTE_CLOSED, AGENT_SCOPE_MISSING, type AgentScope } from '@ogm/contracts/agents';

import { liveAgent } from '../agents/store.js';
import { agentRoutes, neverForAgents } from './agent-table.js';
import { HttpError } from './errors.js';
import type { ApiBindings, AppDeps } from './types.js';

/** What the table says about a mounted route: a scope, `never`, or nothing for a route nobody listed. */
export function agentRule(method: string, path: string): AgentScope | 'never' | undefined {
  if (neverForAgents.some((prefix) => path.startsWith(prefix))) return 'never';
  return agentRoutes[path]?.[method];
}

/** For a change inside a request that needs more than the scope of its route. */
export function requireAgentScope(c: Context<ApiBindings>, scope: AgentScope): void {
  const principal = c.get('principal');
  if (principal.kind === 'user' && principal.agent && !principal.agent.scopes.includes(scope))
    throw new HttpError(403, AGENT_SCOPE_MISSING, undefined, { scope });
}

/** An original leaves the server for an agent only when its licence lets files be passed on; its previews always may. */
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
 * Agents (#4691) reach only the routes that agent-table.ts lists, each with its scope; an unlisted route refuses them.
 * It runs after the principal and before every context, and judges the routes that will answer, not the typed address.
 */
export function agentGate(): MiddlewareHandler<ApiBindings> {
  return async (c, next) => {
    const principal = c.get('principal');
    if (principal.kind !== 'user' || !principal.agent) return next();
    // `ALL` entries are middleware, or the refusals that scanRoutes puts before a context.
    const routes = matchedRoutes(c).filter(({ method }) => method !== 'ALL');
    const rules = routes.map(({ method, path }) => agentRule(method, path));
    if (rules.length === 0 || rules.some((rule) => rule === undefined || rule === 'never'))
      throw new HttpError(403, AGENT_ROUTE_CLOSED);
    for (const rule of rules) requireAgentScope(c, rule as AgentScope);
    await next();
    if (c.res.body && c.res.headers.get('content-type')?.startsWith('text/event-stream'))
      c.res = endWithAgent(c.get('deps'), principal.agent.id, c.res);
  };
}
