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

const sourceIdentity = z.strictObject({ repository, id: repositoryId, revision: gitRevision });
const targetIdentity = z.strictObject({
  repository,
  id: repositoryId.optional(),
  revision: gitRevision.optional(),
  visibility: z.literal('private'),
});

export const ImportRunView = z
  .strictObject({
    schemaVersion: z.literal(1),
    revision: z.number().int().nonnegative(),
    id: ImportRunId,
    status: ImportStatus,
    currentStage: ImportStage,
    source: sourceIdentity,
    target: targetIdentity,
    attempt: z.number().int().nonnegative(),
    cancelRequested: z.boolean(),
    updatedAt: IsoTime,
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
export type ImportRunView = z.infer<typeof ImportRunView>;

const runProjection = z.object({
  ...ImportRunView.shape,
  source: z.object(sourceIdentity.shape),
  target: z.object(targetIdentity.shape),
  blockers: z.array(z.object(ImportBlocker.shape)).max(ImportStage.options.length),
  receipts: z.array(z.object(ImportStageReceipt.shape)).max(ImportStage.options.length),
});

/** Select public fields from a run record and validate their values before emitting them. */
export function projectImportRunView(input: ImportRunView): ImportRunView {
  return ImportRunView.parse(runProjection.parse(input));
}
