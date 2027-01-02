import { z } from 'zod';

import { IsoTime } from './api.js';
import { isReservedGameSlug } from './game-links.js';
import { gameManifestSchema } from './game.js';

const owner = '[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?';
const repositoryName = '(?!\\.{1,2}(?:/|$))[a-z0-9._-]{1,100}';
const sourceUrl = new RegExp(
  `^https://github\\.com/(${owner})/(${repositoryName})(?:/(?:tree|commit)/([a-f0-9]{40}))?/?$`,
  'i',
);
const repository = z.string().regex(new RegExp(`^${owner}/${repositoryName}$`, 'u'));
const gitRevision = z.string().regex(/^[a-f0-9]{40}$/u);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const repositoryId = z.number().int().positive();

const importUrl = z
  .string()
  .trim()
  .max(250)
  .transform((value, ctx) => {
    const match = sourceUrl.exec(value);
    if (match) {
      const [, account, repo, revision] = match;
      const name = `${account}/${repo!.replace(/\.git$/iu, '')}`.toLowerCase();
      if (repository.safeParse(name).success && !name.endsWith('.git')) {
        return `https://github.com/${name}${revision ? `/tree/${revision.toLowerCase()}` : ''}`;
      }
    }
    ctx.addIssue({
      code: 'custom',
      message: 'expected a GitHub HTTPS repository URL with an optional full commit SHA',
    });
    return z.NEVER;
  });

export function normalizeImportUrl(input: string): string {
  return importUrl.parse(input);
}

/** The `owner/name` a pasted GitHub link or a typed `owner/name` means, in lower case; nothing for any other text. */
export function importRepositoryName(input: string): string | undefined {
  const text = input.trim();
  const path = /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)([^?#]+)/iu.exec(text)?.[1];
  const [account, name, ...rest] = (path ?? text).split('/');
  // A link may point into the repository; typed text may only end with a slash.
  if (!account || !name || (path === undefined && rest.some((part) => part !== ''))) return undefined;
  const url = importUrl.safeParse(`https://github.com/${account}/${name}`);
  return url.success ? new URL(url.data).pathname.slice(1) : undefined;
}

/** One public repository on GitHub that a game can be imported from. */
export const ImportableRepository = z.strictObject({
  repository: z.string(),
  description: z.string().nullable(),
  stars: z.number().int().nonnegative(),
  fork: z.boolean(),
  archived: z.boolean(),
  /** The short name GitHub gives the licence; null when it found none. */
  license: z.string().nullable(),
  defaultBranch: z.string(),
  /** More than the studio copies. */
  tooLarge: z.boolean(),
  /** Nothing to copy. Only looked up for a repository asked for by its name. */
  empty: z.literal(true).optional(),
});
export type ImportableRepository = z.infer<typeof ImportableRepository>;
export const RepositorySearchAnswer = z.strictObject({ repositories: z.array(ImportableRepository).max(10) });
export type RepositorySearchAnswer = z.infer<typeof RepositorySearchAnswer>;

/** An import that names only the repository: the server makes the copy and finds everything else. */
export const ImportRepositoryRequest = z.strictObject({
  repository: z
    .string()
    .max(250)
    .transform((value, ctx) => {
      const name = importRepositoryName(value);
      if (name !== undefined) return name;
      ctx.addIssue({ code: 'custom', message: 'expected a GitHub repository' });
      return z.NEVER;
    }),
  title: z.string().trim().min(1).max(120).optional(),
  ownerId: z.string().trim().min(1).max(64).optional(),
});

export const ImportRequest = z.strictObject({
  upstreamUrl: importUrl,
  slug: z
    .string()
    .max(48)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
    .refine((slug) => !isReservedGameSlug(slug), 'slug is reserved'),
  title: z.string().trim().pipe(gameManifestSchema.shape.title),
});
export type ImportRequest = z.infer<typeof ImportRequest>;

export const ImportRunId = z.templateLiteral(['imp_', z.uuid()]);
export type ImportRunId = z.infer<typeof ImportRunId>;

export const ImportStage = z.enum([
  'inspect',
  'rights',
  'provision',
  'adapt',
  'build',
  'conformance',
  'register',
  'complete',
]);
export type ImportStage = z.infer<typeof ImportStage>;

export const ImportStatus = z.enum(['planned', 'running', 'blocked', 'failed', 'cancelled', 'complete']);
export type ImportStatus = z.infer<typeof ImportStatus>;

export const ImportBlocker = z.strictObject({
  stage: ImportStage,
  code: z.enum([
    'rights_review_required',
    'recipe_needs_input',
    'source_unavailable',
    'repository_collision',
    'outcome_unknown',
    'host_required',
    'stage_failed',
    'import_busy',
  ]),
});
export type ImportBlocker = z.infer<typeof ImportBlocker>;

export const ImportStageReceipt = z.strictObject({
  stage: ImportStage,
  at: IsoTime,
  attempt: z.number().int().nonnegative(),
  outcome: z.literal('passed'),
  claimDigest: digest.optional(),
  evidenceDigest: digest.optional(),
  artifactDigest: digest.optional(),
});
export type ImportStageReceipt = z.infer<typeof ImportStageReceipt>;

export const ImportSourceIdentity = z.strictObject({ repository, id: repositoryId, revision: gitRevision });
const sourceIdentity = z
  .strictObject({ repository, id: repositoryId.optional(), revision: gitRevision.optional() })
  .refine(({ id, revision }) => (id === undefined) === (revision === undefined), {
    message: 'source repository ID and pinned revision must be supplied together',
  });
const targetIdentity = z.strictObject({
  repository,
  id: repositoryId.optional(),
  revision: gitRevision.optional(),
  visibility: z.literal('private'),
});

const runRevision = z.number().int().nonnegative();
const leaseToken = z.uuid();

export const ImportRunProgress = z
  .strictObject({
    status: ImportStatus,
    currentStage: ImportStage,
    source: sourceIdentity,
    target: targetIdentity,
    blockers: z.array(ImportBlocker).max(ImportStage.options.length),
    receipts: z.array(ImportStageReceipt).max(ImportStage.options.length),
    gameId: z.templateLiteral(['g_', z.uuid()]).optional(),
  })
  .refine(
    ({ receipts }) =>
      receipts.every(
        (receipt, index) =>
          index === 0 ||
          ImportStage.options.indexOf(receipts[index - 1]!.stage) < ImportStage.options.indexOf(receipt.stage),
      ),
    { path: ['receipts'], message: 'receipts must be in stage order' },
  );
export type ImportRunProgress = z.infer<typeof ImportRunProgress>;

export const ImportRunView = ImportRunProgress.safeExtend({
  schemaVersion: z.literal(1),
  revision: runRevision,
  id: ImportRunId,
  attempt: z.number().int().nonnegative(),
  cancelRequested: z.boolean(),
  updatedAt: IsoTime,
});
export type ImportRunView = z.infer<typeof ImportRunView>;

export const ImportIdempotencyKey = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\x21-\x7e]+$/u);
export const ImportRunClaimRequest = z.strictObject({ revision: runRevision });
export const ImportRunWork = z.strictObject({ run: ImportRunView, request: ImportRequest });
export const ImportRunClaim = ImportRunWork.extend({
  lease: z.strictObject({ token: leaseToken, expiresAt: IsoTime }),
});
export const ImportRunReceiptUpdate = z.strictObject({
  revision: runRevision,
  leaseToken,
  progress: ImportRunProgress,
});
export type ImportRunReceiptUpdate = z.infer<typeof ImportRunReceiptUpdate>;

const runProjection = z.object({
  ...ImportRunView.shape,
  source: z.object(sourceIdentity.shape),
  target: z.object(targetIdentity.shape),
  blockers: z.array(z.object(ImportBlocker.shape)).max(ImportStage.options.length),
  receipts: z.array(z.object(ImportStageReceipt.shape)).max(ImportStage.options.length),
});

/** Select public fields from a run record and validate their values before emitting them. */
export function projectImportRunView(input: unknown): ImportRunView {
  return ImportRunView.parse(runProjection.parse(input));
}
