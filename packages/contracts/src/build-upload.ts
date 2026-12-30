import { z } from 'zod';

// A finished build from outside (#4698). The server never builds or tests it: it checks the files, plays them in its
// own browsers, and keeps them apart until somebody who may publish the game releases them.

const CommitId = z.string().regex(/^[0-9a-f]{40}$/u);

/** How long an upload that nobody releases is kept, its preview and pictures included. */
export const UPLOAD_DAYS = 14;
/** How long an upload may take on a slow line, for `gm` and for the server. */
export const UPLOAD_TIME_MS = 15 * 60_000;
/** Header with the commit that the build was made from. */
export const UPLOAD_COMMIT_HEADER = 'x-gm-sha';

export const BuildUploadSchema = z.strictObject({
  buildId: z.string(),
  commit: CommitId,
  /** `released`: players can have it. Anything before that only the game's editors can open. */
  state: z.enum(['checking', 'ready', 'refused', 'released']),
  /** The path in the app that plays it. Only whoever may edit the game can open it. */
  preview: z.string().optional(),
  version: z.string().optional(),
  /** The check that refused it, in words of the server only, and pictures of it by name. */
  refusal: z
    .strictObject({ check: z.string(), detail: z.string().optional(), pictures: z.array(z.string()).optional() })
    .optional(),
});
export type BuildUpload = z.infer<typeof BuildUploadSchema>;

/** Where a commit stands, as the commit service reads it from the game's repository. */
export const CommitPlaceSchema = z.strictObject({
  onMain: z.boolean(),
  /** Whether it holds the commit asked about with `after`; true as well when the repository does not know that one. */
  after: z.boolean(),
});
export type CommitPlace = z.infer<typeof CommitPlaceSchema>;

export const gameUploadsPath = (gameId: string, buildId?: string) =>
  `/games/${encodeURIComponent(gameId)}/uploads${buildId === undefined ? '' : `/${encodeURIComponent(buildId)}`}`;
export const uploadPicturePath = (gameId: string, buildId: string, picture: string) =>
  `${gameUploadsPath(gameId, buildId)}/pictures/${encodeURIComponent(picture)}`;
