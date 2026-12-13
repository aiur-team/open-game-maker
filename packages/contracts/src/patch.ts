import { z } from 'zod';

/** T08 §4 patch (Immer / RFC 6902 subset), shared by the bridge and the design log. */
export const patchSchema = z.looseObject({
  op: z.enum(['replace', 'add', 'remove']),
  path: z.array(z.union([z.string(), z.number().int().min(0)])),
  value: z.unknown().optional(),
});
export type Patch = z.infer<typeof patchSchema>;
