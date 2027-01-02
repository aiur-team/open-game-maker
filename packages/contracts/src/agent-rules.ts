import { z } from 'zod';

// How a new task gets its agent (#5123): one set of rules for the whole app, in the words of aiur's own config, so that
// aiur can take them over: `agent.account_selection`, `agent.priority` and `agent.routing` (size 1-5 to
// `<backend>:<model>[:<effort>]`). Models are family names, never versions.
export const AGENT_MODELS = {
  claude: ['opus', 'sonnet', 'haiku'],
  codex: ['sol', 'terra'],
} as const;
export const AgentBackend = z.enum(['claude', 'codex']);
export type AgentBackend = z.infer<typeof AgentBackend>;
export const RouteEffort = z.enum(['low', 'medium', 'high', 'max']);
export type RouteEffort = z.infer<typeof RouteEffort>;
export const TASK_SIZES = ['1', '2', '3', '4', '5'] as const;
export type TaskSize = (typeof TASK_SIZES)[number];

/** One line of the routing; no effort leaves it to the launcher, which gives design work more than the rest. */
export type AgentRoute = { backend: AgentBackend; model: string; effort: RouteEffort | null };

export const formatRoute = ({ backend, model, effort }: AgentRoute): string =>
  [backend, model, ...(effort ? [effort] : [])].join(':');

export function parseRoute(text: string): AgentRoute | null {
  const [backend, model, effort, ...rest] = text.split(':');
  const known = AgentBackend.safeParse(backend);
  if (!known.success || rest.length || !(AGENT_MODELS[known.data] as readonly string[]).includes(model ?? ''))
    return null;
  if (effort === undefined) return { backend: known.data, model: model!, effort: null };
  const step = RouteEffort.safeParse(effort);
  return step.success ? { backend: known.data, model: model!, effort: step.data } : null;
}

// Every size names a model for every agent, so that turning one on or off needs no other change.
const Routes = z.array(z.string().refine((text) => parseRoute(text) !== null, { message: 'unknown_route' })).refine(
  (routes) =>
    routes
      .map((route) => route.split(':')[0])
      .sort()
      .join() === AgentBackend.options.join(),
  { message: 'one_route_per_agent' },
);

export const AgentRules = z
  .object({
    // In order, Even (the login used least this week) and Smart (whoever has most left).
    account_selection: z.enum(['priority', 'balance', 'headroom']),
    // The agents that are on, first choice first.
    priority: z
      .array(AgentBackend)
      .min(1)
      .refine((all) => new Set(all).size === all.length, { message: 'agent_twice' }),
    routing: z.object({ '1': Routes, '2': Routes, '3': Routes, '4': Routes, '5': Routes }).strict(),
  })
  .strict();
export type AgentRules = z.infer<typeof AgentRules>;

/** What a task runs on until an admin changes something. */
const ROUTES = ['claude:opus', 'codex:sol'];
export const DEFAULT_AGENT_RULES: AgentRules = {
  account_selection: 'priority',
  priority: ['claude'],
  routing: { '1': ROUTES, '2': ROUTES, '3': ROUTES, '4': ROUTES, '5': ROUTES },
};
