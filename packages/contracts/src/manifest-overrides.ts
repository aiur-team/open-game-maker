import { z } from 'zod';

export const manifestOverridesSchema = z.looseObject({
  aliases: z.record(z.string(), z.string()),
  retired: z.array(z.string()),
  migrate: z.array(z.string()).optional(),
});
