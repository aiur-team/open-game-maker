import { ChangeNoteSchema } from '@ogm/contracts';
import { z } from 'zod';

export const ReleaseNoteFileSchema = z
  .object({
    impact: z.enum(['major', 'minor', 'patch']),
    kind: z.enum(['fix', 'add', 'change', 'remove']).optional(),
    url: ChangeNoteSchema.shape.url,
    covers: z
      .array(z.string().regex(/^(?:pr:[1-9][0-9]*|commit:[a-f0-9]{40})$/u))
      .max(100)
      .optional(),
    text: z.string().trim().min(1).max(240),
  })
  .strict();
