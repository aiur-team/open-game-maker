import { z } from 'zod';

export type Envelope<T extends string, P> = { v: 1; id: string; t: T; payload: P; replyTo?: string };
export const messageId = z.string().min(1).max(64);

/** Bridge form of the room input frame; kept in sync with the room contract. */
export const inputFrameSchema = z.strictObject({
  seq: z.number().int().min(0),
  tick: z.number().int().min(0),
  axes: z.array(z.number()).max(8),
  buttons: z.number().int().min(0),
});
export type InputFrame = z.infer<typeof inputFrameSchema>;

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

/** What a game tells its host of the run (`HostApi.events`). */
export const gameEventKinds = ['achievement', 'analytics', 'checkpoint', 'gameOption', 'gameOptionSaved'] as const;
export type GameEventKind = (typeof gameEventKinds)[number];
