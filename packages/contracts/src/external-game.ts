import { z } from 'zod';

import { textEntryOptionsSchema } from './portable.js';

/** A request to the host; the host decides whether and how to open the link. */
export const externalUrlRequestSchema = z.strictObject({
  url: z
    .string()
    .url()
    .max(2048)
    .refine((value) => {
      try {
        return ['http:', 'https:'].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, 'Expected an HTTP or HTTPS URL'),
});

export const externalTextInputSchema = z.strictObject({
  enabled: z.boolean(),
  rect: z.strictObject({
    x: z.number().finite().min(-8192).max(8192),
    y: z.number().finite().min(-8192).max(8192),
    width: z.number().finite().min(0).max(8192),
    height: z.number().finite().min(0).max(8192),
  }),
  options: textEntryOptionsSchema.optional(),
});
export type ExternalTextInputRequest = z.infer<typeof externalTextInputSchema>;
