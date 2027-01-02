import { z } from 'zod';

// Opening a game's source and handing in a change from outside the studio (#4695). Whoever may edit the game gets its
// files over the API and hands back what changed; the commit service makes a pull request of it. No git address and no
// git credential is part of any of this.

const CommitId = z.string().regex(/^[0-9a-f]{40}$/u);
/** Relative to the game's own folder. The commit service checks it again before anything is written. */
const SourcePath = z.string().min(1).max(1_024);
const ChangeNumber = z.number().int().positive();

export const MAX_CHANGE_FILES = 2_000;
/** The whole request, with its files in base64. */
export const MAX_CHANGE_REQUEST_BYTES = 48 * 1024 * 1024;

export const ChangedFileSchema = z.union([
  z.strictObject({ path: SourcePath, content: z.base64(), mode: z.enum(['100644', '100755']).optional() }),
  z.strictObject({ path: SourcePath, removed: z.literal(true) }),
]);

const change = {
  /** The commit whose source the change was made on: `commit` of the source that was opened. */
  base: CommitId,
  title: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u, 'one line'),
  description: z.string().max(20_000),
  /** A ticket of this game that the change belongs to. Without one, the change gets a ticket of its own. */
  ticket: ChangeNumber.optional(),
  /** An open change that this one replaces, after it was refused or main moved. */
  change: ChangeNumber.optional(),
  files: z.array(ChangedFileSchema).min(1).max(MAX_CHANGE_FILES),
};
export const SourceChangeRequestSchema = z.strictObject(change);

/** The same as an operation of the commit service. */
export const SubmitChangeOp = z.strictObject({
  kind: z.literal('submit_change'),
  gameId: z.string().min(1),
  ...change,
  // The API says the game has the host's file grants and is still private, as it does for the pull request's own check.
  hostFileGrants: z.literal(true).optional(),
});

/** What is on main instead of the commit a change was made on, and the game's files that differ between the two. */
export const MainMovedSchema = z.strictObject({ head: CommitId, changed: z.array(z.string()) });
/** The `error` of a 409: open the source again, put the change on it and hand it in with the new base. */
export const MAIN_MOVED = 'main_moved';
/**
 * The `error` of a 409 for who may edit a game and doesn't own it: the change goes into their own copy, and from there to
 * the original as an offer. `details` name that copy, or none when they have yet to make one.
 */
export const OWN_COPY_FIRST = 'own_copy_first';
export const OwnCopyFirstSchema = z.strictObject({
  copy: z.strictObject({ id: z.string(), slug: z.string(), title: z.string() }).nullable(),
});
/** The `error` of a 422 whose `details` are the reasons of the checks. */
export const CHANGE_REFUSED = 'change_refused';

export const SourceChangeResponseSchema = z.strictObject({
  change: ChangeNumber,
  ticket: ChangeNumber,
  commit: CommitId,
});

export const SourceChangeStateSchema = z.strictObject({
  change: ChangeNumber,
  state: z.enum(['open', 'merged', 'closed']),
  title: z.string(),
  commit: CommitId,
  checks: z.array(
    z.strictObject({
      name: z.string(),
      state: z.enum(['waiting', 'passed', 'failed']),
      detail: z.string().optional(),
    }),
  ),
  /** Set while the change is open and the game's files on main are no longer the ones it was made on. */
  moved: MainMovedSchema.optional(),
});

/** `source.json`, the first entry of the `.tar.gz`. The content of each file that isn't withheld follows once, named by its `sha`. */
export const SourceManifestSchema = z.strictObject({
  gameId: z.string().min(1),
  slug: z.string().min(1),
  commit: CommitId,
  files: z.array(
    z.strictObject({
      path: SourcePath,
      /** Git's id of the content. */
      sha: CommitId,
      /** `120000` is a symbolic link; its content is the target as text. */
      mode: z.string(),
      size: z.number().int().nonnegative(),
      /** An original that may not leave the server. It is in the game, so its absence is no removal. */
      withheld: z.literal(true).optional(),
    }),
  ),
});
/** Which original asset files a source holds: only those whose licence lets them be passed on, or all of them. */
export const SourceOriginals = z.enum(['free', 'all']);

export type ChangedFile = z.infer<typeof ChangedFileSchema>;
export type SourceChangeRequest = z.infer<typeof SourceChangeRequestSchema>;
export type SourceChangeResponse = z.infer<typeof SourceChangeResponseSchema>;
export type SourceChangeState = z.infer<typeof SourceChangeStateSchema>;
export type SourceManifest = z.infer<typeof SourceManifestSchema>;
export type SourceOriginals = z.infer<typeof SourceOriginals>;
export type OwnCopyFirst = z.infer<typeof OwnCopyFirstSchema>;
export type MainMoved = z.infer<typeof MainMovedSchema>;

// Paths under `/api/v1`.
export const gameSourcePathOf = (gameId: string) => `/games/${encodeURIComponent(gameId)}/source`;
export const gameChangesPath = (gameId: string, change?: number) =>
  `/games/${encodeURIComponent(gameId)}/changes${change === undefined ? '' : `/${change}`}`;
