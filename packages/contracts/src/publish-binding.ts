import { z } from 'zod';

export const StandalonePublishBinding = z.strictObject({
  gameId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/u),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
    .max(48),
  repo: z
    .string()
    .regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/u)
    .max(201),
  repoVisibility: z.enum(['public', 'private']),
  repoPath: z.literal(''),
  checkout: z.string().min(1).max(4096),
  daemonPort: z.number().int().min(1).max(65_535),
});
export type StandalonePublishBinding = z.infer<typeof StandalonePublishBinding>;
