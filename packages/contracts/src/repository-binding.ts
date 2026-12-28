import { z } from 'zod';

const repository = z.strictObject({
  owner: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/iu),
  name: z
    .string()
    .min(1)
    .max(100)
    .regex(/^(?!\.{1,2}$)[a-z0-9._-]+$/iu),
  path: z.string().max(200),
});

const checkout = z.strictObject({
  port: z.number().int().min(1).max(65_535),
  checkoutPath: z.string().min(1).max(4096),
});

const daemon = checkout.extend({
  unit: z.string().min(1).max(200),
  envFile: z.string().min(1).max(4096),
});
const resolvedDaemon = z.strictObject({ daemonKey: z.string().min(1).max(100), daemon });

const repoVisibility = z.enum(['public', 'private']);

export const RepositoryRebindPlanSchema = z.strictObject({
  gameId: z.string().min(1).max(100),
  expected: z.strictObject({ repo: repository, repoVisibility, daemon }),
  target: z.strictObject({ repo: repository, repoVisibility, daemon: checkout }),
});

export type RepositoryRebindPlan = z.infer<typeof RepositoryRebindPlanSchema>;

export const RepositoryRebindRequestSchema = RepositoryRebindPlanSchema.extend({
  apply: z.boolean().default(false),
  expectedTarget: resolvedDaemon.optional(),
});

export const RepositoryRebindResultSchema = resolvedDaemon.extend({
  slug: z.string().min(1).max(48),
  plan: RepositoryRebindPlanSchema,
  applied: z.boolean(),
  // The API's GitHub identity cannot read the target repository's issues.
  repoAccess: z.literal('denied').optional(),
});

export type RepositoryRebindResult = z.infer<typeof RepositoryRebindResultSchema>;

/** Only matching the remote identity is needed. No network or local configuration is read here. */
export function githubCheckoutRepository(origin: string): string | undefined {
  const match = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/]+)\/([^/]+)$/iu.exec(
    origin.trim().replace(/\.git$/iu, ''),
  );
  return match ? `${match[1]}/${match[2]}`.toLowerCase() : undefined;
}
