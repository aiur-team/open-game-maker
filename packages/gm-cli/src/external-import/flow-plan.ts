import { createHash, randomUUID } from 'node:crypto';

import { ImportRequest, type ImportBlocker, type ImportRunView } from '@ogm/contracts';
import { z } from 'zod';

import { inferRecipe, type SourceSnapshot } from './plan-source.js';

export type SourceReader = (upstreamUrl: string, expected?: ImportRunView['source']) => Promise<SourceSnapshot>;

function sortedEntries(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedEntries);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, sortedEntries(item)]),
    );
  }
  return value;
}

export const digest = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(sortedEntries(value)))
    .digest('hex');
const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
const relativeEvidence = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (path) =>
      !/^[a-z]:|\\/iu.test(path) &&
      !Array.from(path).some((character) => {
        const code = character.codePointAt(0)!;
        return code < 32 || code === 127;
      }),
  )
  .refine((path) =>
    path.split('/').every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git'),
  );

export const RightsApproval = z.strictObject({
  planDigest: sha256,
  distribution: z.literal('private'),
  reviewed: z.strictObject({
    source: z.literal(true),
    history: z.literal(true),
    assets: z.literal(true),
    dependencies: z.literal(true),
    attribution: z.literal(true),
  }),
  evidence: z.record(relativeEvidence, sha256).refine((paths) => Object.keys(paths).length <= 50),
});
export type RightsApproval = z.infer<typeof RightsApproval>;

export type ImportPlan = Awaited<ReturnType<typeof planImport>>;

export async function planImport(input: ImportRequest, readSource: SourceReader) {
  const request = ImportRequest.parse(input);
  const snapshot = await readSource(request.upstreamUrl);
  const { source, treeDigest } = snapshot;
  const { candidate, signals } = inferRecipe(snapshot);
  const evidence = snapshot.evidenceDigests;
  const target = { repository: `its-everdred/${request.slug}`, visibility: 'private' } as const;
  const content = { request, source, treeDigest, evidence, target, candidate, signals };
  const blockers: ImportBlocker[] = [{ code: 'rights_review_required', stage: 'rights' }];
  if (!candidate) blockers.unshift({ code: 'recipe_needs_input', stage: 'inspect' });
  return {
    id: `imp_${randomUUID()}`,
    ...content,
    planDigest: digest(content),
    blockers,
    hostSteps: ['provision', 'adapt', 'build', 'conformance', 'register', 'complete'] as const,
  };
}

export async function approvedRights(
  plan: ImportPlan,
  supplied: unknown,
  readSource: SourceReader,
): Promise<RightsApproval | null> {
  const approval = RightsApproval.safeParse(supplied);
  if (!approval.success || approval.data.planDigest !== plan.planDigest) return null;
  const { evidence } = approval.data;
  if (!Object.keys(evidence).some((path) => /^(?:licen[cs]e|copying)(?:[._-].*)?$/iu.test(path))) return null;
  if (Object.entries(plan.evidence).some(([path, checksum]) => evidence[path] !== checksum)) return null;
  try {
    const snapshot = await readSource(plan.request.upstreamUrl, plan.source);
    if (
      digest(snapshot.source) !== digest(plan.source) ||
      snapshot.treeDigest !== plan.treeDigest ||
      snapshot.unsupported
    )
      return null;
    const observed = await snapshot.evidence(Object.keys(evidence));
    return Object.entries(evidence).every(([path, checksum]) => observed[path] === checksum) ? approval.data : null;
  } catch {
    return null;
  }
}
