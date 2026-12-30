import { z } from 'zod';

import { logoChoice } from '../new-game/logos.js';

export const createBody = z
  .object({
    title: z.string().trim().min(1).max(120),
    repoVisibility: z.enum(['public', 'private']),
    logo: logoChoice.optional(),
    draftId: z.string().min(1).optional(),
    draftRevision: z.number().int().positive().optional(),
  })
  .strict();
export const patchBody = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    logo: logoChoice.optional(),
    preserveSlug: z.boolean().optional(),
    preserveVisibility: z.boolean().optional(),
    visibility: z.enum(['listed', 'private']).optional(),
    releaseState: z.enum(['released', 'coming_soon']).optional(),
    demo: z.boolean().optional(),
    unreleasedInGit: z.boolean().optional(),
    creatorName: z.string().trim().min(1).max(40).nullable().optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.title !== undefined ||
      body.logo !== undefined ||
      body.visibility !== undefined ||
      body.releaseState !== undefined ||
      body.demo !== undefined ||
      body.unreleasedInGit !== undefined ||
      body.creatorName !== undefined,
    { message: 'no changes' },
  );
