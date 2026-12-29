import { z } from 'zod';

import { gameChangesPath, SourceChangeStateSchema } from './source-change.js';

// What the studio does with a change from outside (#4698): it builds the change and plays it for a private preview, and
// after the merge it builds the game again for the players.

const CommitId = z.string().regex(/^[0-9a-f]{40}$/u);

/** The check that refused a build, in words of the studio only, and pictures of it by name. */
export const ChangeRefusalSchema = z.strictObject({
  check: z.string(),
  detail: z.string().optional(),
  pictures: z.array(z.string()).optional(),
});

export const ChangeBuildSchema = z.strictObject({
  commit: CommitId,
  state: z.enum(['waiting', 'building', 'checking', 'ready', 'failed']),
  /** The path in the app that plays it. Only whoever may edit the game can open it. */
  preview: z.string().optional(),
  refusal: ChangeRefusalSchema.optional(),
});

export const ChangePublishSchema = z.strictObject({
  /** The commit on main that holds the change. */
  commit: CommitId,
  /** `built`: the version waits for the person who publishes, as any build of a game that players don't have yet. */
  state: z.enum(['waiting', 'building', 'checking', 'built', 'published', 'failed']),
  buildId: z.string().optional(),
  version: z.string().optional(),
  refusal: ChangeRefusalSchema.optional(),
});

/** What the API answers about a change: its state on GitHub, and what the studio made of it. */
export const ChangeStatusSchema = SourceChangeStateSchema.extend({
  build: ChangeBuildSchema.optional(),
  publish: ChangePublishSchema.optional(),
});

/** Publishing names the commit that was looked at, so that nothing newer goes along unseen. */
export const PublishChangeRequestSchema = z.strictObject({ commit: CommitId });

/** One build that the studio host has to make. */
export const ChangeWorkSchema = z.strictObject({
  gameId: z.string().min(1),
  slug: z.string().min(1),
  change: z.number().int().positive(),
  kind: z.enum(['preview', 'publish']),
  commit: CommitId,
});
export const ChangeWorkFailedSchema = z.strictObject({
  kind: z.enum(['preview', 'publish']),
  commit: CommitId,
  check: z.string().trim().min(1).max(100),
  detail: z.string().max(2_000).optional(),
});

export type ChangeRefusal = z.infer<typeof ChangeRefusalSchema>;
export type ChangeBuild = z.infer<typeof ChangeBuildSchema>;
export type ChangePublish = z.infer<typeof ChangePublishSchema>;
export type ChangeStatus = z.infer<typeof ChangeStatusSchema>;
export type ChangeWork = z.infer<typeof ChangeWorkSchema>;
export type ChangeWorkFailed = z.infer<typeof ChangeWorkFailedSchema>;

export const changePublishPath = (gameId: string, change: number) => `${gameChangesPath(gameId, change)}/publish`;
export const changePicturePath = (gameId: string, change: number, picture: string) =>
  `${gameChangesPath(gameId, change)}/pictures/${encodeURIComponent(picture)}`;
