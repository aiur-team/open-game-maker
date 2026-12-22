// The API's aiur loops (feed consumers, decision waits, review delivery, Executor notify, usage reconciler). Intake
// starts through the work dispatch, which runs it in github mode even with aiur off (#3428).
// With aiur switched off none of them starts, so a stopped daemon logs no poll error (#3427).
import { parseAgentRoutes } from '../energy/agent-routes.js';

type Loop = { stop(): unknown };

// The switch, and what this host's launcher runs while it is off (#2158).
export const aiurConfig = (env: { OGM_AIUR_ENABLED: boolean; OGM_AGENT_ROUTES?: string }) => ({
  aiurEnabled: env.OGM_AIUR_ENABLED,
  agentRoutes: parseAgentRoutes(env.OGM_AGENT_ROUTES),
});

export function startAiurLoops<T extends Record<string, () => Loop>>(
  enabled: boolean,
  starts: T,
): { [K in keyof T]?: ReturnType<T[K]> } {
  if (!enabled) return {};
  return Object.fromEntries(Object.entries(starts).map(([name, start]) => [name, start()])) as {
    [K in keyof T]?: ReturnType<T[K]>;
  };
}

// Off: a fleet whose daemons all read as absent: every aiur client lookup answers null, and no daemon hook is rewritten.
export function aiurFleet<F extends { daemonFor: unknown; listDaemons: unknown; refreshManagedHooks: unknown }>(
  enabled: boolean,
  fleet: F,
): F {
  if (enabled) return fleet;
  return Object.assign(Object.create(fleet) as F, {
    daemonFor: async () => null,
    listDaemons: async () => [],
    refreshManagedHooks: async () => undefined,
  });
}

export function every(tick: () => void, ms: number): Loop {
  const timer = setInterval(tick, ms);
  return { stop: () => clearInterval(timer) };
}

// A daemon's URL and token only while aiur is on: legacy AIUR_* values left in the env file reach nothing when off.
export function aiurEndpoint(
  enabled: boolean,
  baseUrl: string | undefined,
  token: string | undefined,
): { baseUrl: string; token: string } | null {
  return enabled && baseUrl && token ? { baseUrl, token } : null;
}
