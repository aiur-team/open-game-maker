import { AgentEffort, AgentName, type AgentDefault, type AgentOption } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

import { agentRoutes } from './agent-routes.js';

// A creator's account-wide model, class and effort for new tickets (#2158); null until they pick one.
export function readAgentDefault(db: Db, userId: string): AgentDefault | null {
  const row = db.select().from(schema.agentDefaults).where(eq(schema.agentDefaults.userId, userId)).get();
  return row ? { backend: row.backend, model: row.model, effort: row.effort } : null;
}

export function writeAgentDefault(db: Db, userId: string, value: AgentDefault, now: Date): void {
  const values = { ...value, updatedAt: now.toISOString() };
  db.insert(schema.agentDefaults)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: schema.agentDefaults.userId, set: values })
    .run();
}

// What the configured routes offer, per backend in priority order: its classes, and the effort labels any backend
// accepts. null when the routes cannot be read.
export async function agentOptions(deps: Parameters<typeof agentRoutes>[0]): Promise<AgentOption[] | null> {
  const routes = await agentRoutes(deps);
  if (!routes) return null;
  const byBackend = new Map<string, AgentOption>();
  for (const route of routes) {
    // A name aiur could not take back as a label is not offered.
    if (!AgentName.safeParse(route.backend).success) continue;
    const option = byBackend.get(route.backend) ?? {
      backend: route.backend,
      models: [],
      efforts: [...AgentEffort.options],
    };
    if (route.model !== null && AgentName.safeParse(route.model).success && !option.models.includes(route.model))
      option.models.push(route.model);
    byBackend.set(route.backend, option);
  }
  return [...byBackend.values()];
}

// A choice aiur's config does not list is refused; with no options to check against, nothing can be chosen.
export function offered(options: AgentOption[] | null, value: AgentDefault): boolean {
  const option = options?.find(({ backend }) => backend === value.backend);
  if (!option) return false;
  return value.model === null || option.models.includes(value.model);
}
