import { z } from 'zod';

import { PlaySnapshotIdSchema } from './saves.js';

/** What the app can make a short link for. It names a thing of ours; the API builds the address. */
export const ShortLinkTargetSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('snapshot'),
      gameId: z.string().min(1).max(128),
      snapshotId: PlaySnapshotIdSchema,
      scenario: z.string().min(1).max(128).optional(),
      seed: z.number().int().min(0).max(0xffff_ffff).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('task'),
      /** A game id, or `core` or `core:pc` for the app's own tasks. */
      source: z.string().min(1).max(128),
      ticket: z.string().regex(/^[1-9]\d{0,15}$/u),
    })
    .strict(),
]);
export type ShortLinkTarget = z.infer<typeof ShortLinkTargetSchema>;

export const shortLinkPath = (code: string): string => `/s/${code}`;

/** A task's place in the activity list. */
export const ticketLinkPath = (source: string, ticket: string): string =>
  `/all/activity?ticket=${encodeURIComponent(`${source}#${ticket}`)}`;
