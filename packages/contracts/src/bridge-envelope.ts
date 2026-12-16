import { z } from 'zod';

export type Envelope<T extends string, P> = { v: 1; id: string; t: T; payload: P; replyTo?: string };
export const messageId = z.string().min(1).max(64);

/** The strict envelope shared by host and game messages. */
export function envelope<T extends string, P extends z.ZodType>(t: T, payload: P) {
  return z.strictObject({
    v: z.literal(1),
    id: messageId,
    t: z.literal(t),
    payload,
    replyTo: messageId.optional(),
  });
}
