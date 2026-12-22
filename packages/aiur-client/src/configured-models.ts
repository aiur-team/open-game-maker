import { z } from 'zod';

// This is the daemon's global configuration, not a conversation's resolved route. In particular, entries sourced
// from agent.routing belong to specific complexity levels and are not necessarily fallbacks for the current chat.
export const ConfiguredModelRoutesSchema = z.object({
  observed_at: z.string(),
  routes: z.array(
    z.object({
      position: z.number().int().positive(),
      backend: z.string(),
      model: z.string().nullable(),
      effort: z.string().nullable(),
      source: z.string(),
      // The host logins behind the route, in order. For admins only: a creator's view must drop them.
      accounts: z.array(z.object({ name: z.string().min(1) })).optional(),
    }),
  ),
});

export type ConfiguredModelRoutes = z.output<typeof ConfiguredModelRoutesSchema>;
