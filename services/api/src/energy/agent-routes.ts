import type { AgentPriorityView } from '@ogm/contracts';
import { ConfigError } from '@ogm/config';

import { aiurOff } from '../app/aiur-switch.js';
import type { AppDeps } from '../app/types.js';
import { leftPercent } from './resources.js';
import type { EnergySnapshot } from './source.js';

// One route work can run on: a backend, the login it uses and the class it is pinned to (null takes any).
export type AgentRoute = {
  backend: string;
  account: string | null;
  model: string | null;
  // Part of the fallback order. aiur also lists routes that belong to one complexity level only.
  ranked: boolean;
};

const ROUTE = /^([a-z0-9][a-z0-9.-]*)(?:@([A-Za-z0-9._-]+))?(?::([A-Za-z0-9][A-Za-z0-9._/-]*))?$/u;

// OGM_AGENT_ROUTES: comma-separated `backend[@account][:class]` in priority order, as aiur writes `agent.priority`.
export function parseAgentRoutes(value: string | undefined): AgentRoute[] | null {
  if (value === undefined) return null;
  return value.split(',').map((entry) => {
    const match = ROUTE.exec(entry.trim());
    if (!match)
      throw new ConfigError(
        'api',
        [],
        [{ name: 'OGM_AGENT_ROUTES', reason: 'must be comma-separated backend[@account][:class]' }],
      );
    return { backend: match[1]!, account: match[2] ?? null, model: match[3] ?? null, ranked: true };
  });
}

type Deps = Pick<AppDeps, 'config' | 'registry'>;

// aiur is off and this host lists no routes of its own, so nothing reads a ticket's model labels.
export const agentRoutesOff = (deps: Deps): boolean => aiurOff(deps) && !deps.config.agentRoutes;

// aiur's configured routes while it is on, this host's own list while it is off. null when they cannot be read.
export async function agentRoutes(deps: Deps): Promise<AgentRoute[] | null> {
  if (aiurOff(deps)) return deps.config.agentRoutes ?? null;
  const client = deps.registry.coreAiurClient;
  if (!client) return null;
  try {
    const { routes } = await client.configuredModelRoutes(AbortSignal.timeout(5000));
    return [...routes]
      .sort((a, b) => a.position - b.position)
      .flatMap(({ backend, model, source, accounts }) =>
        (accounts?.length ? accounts.map(({ name }) => name) : [null]).map((account) => ({
          backend,
          account,
          model,
          ranked: source === 'agent.priority',
        })),
      );
  } catch {
    return null;
  }
}

// What is left of a route's login: its own window, or for a route on any login the tightest of its provider's.
function routeLeft(snapshot: EnergySnapshot, { backend, account }: AgentRoute): number | null {
  const left = snapshot.resources
    .filter(({ provider, kind }) => provider === backend && kind === 'subscription_window')
    .filter((window) => account === null || window.account === account || window.id === `${backend}/${account}`)
    .map((window) => leftPercent(window))
    .filter((value) => value !== null);
  return left.length ? Math.min(...left) : null;
}

export async function agentPriority(deps: Deps, snapshot: EnergySnapshot): Promise<AgentPriorityView> {
  if (agentRoutesOff(deps)) return { routes: null, source: 'off' };
  const routes = await agentRoutes(deps);
  const plans: Record<string, number | null> = {
    claude: snapshot.capValues['claude/plan'],
    codex: snapshot.capValues['codex/plan'],
  };
  return {
    routes:
      routes
        ?.filter(({ ranked }) => ranked)
        .map((route) => ({
          backend: route.backend,
          account: route.account,
          model: route.model,
          leftPercent: routeLeft(snapshot, route),
          planUsdPerMonth: plans[route.backend] ?? null,
        })) ?? null,
    source: aiurOff(deps) ? 'host' : 'aiur',
  };
}
