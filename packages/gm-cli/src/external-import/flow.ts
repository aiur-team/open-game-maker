import {
  ImportRequest,
  ImportRunId,
  ImportRunView,
  ImportSourceIdentity,
  projectImportRunView,
  ImportBlocker,
  type ImportStage,
} from '@ogm/contracts';
import { z } from 'zod';

import {
  approvedRights,
  digest,
  importHostStages,
  type ImportPlan,
  RightsApproval,
  type SourceReader,
} from './flow-plan.js';
import { RecipeSignalsSchema } from './plan-recipe.js';
import { recipeSchema } from './recipe.js';
export { planImport } from './flow-plan.js';

const sha = z.string().regex(/^[0-9a-f]{40}$/u);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/u);
const outcomes = {
  provision: z.strictObject({
    repository: z.string(),
    id: z.number().int().positive(),
    visibility: z.literal('private'),
  }),
  adapt: z.strictObject({ revision: sha, adapterDigest: sha256, coreRevision: sha }),
  build: z.strictObject({ sourceRevision: sha, artifactDigest: sha256 }),
  conformance: z.strictObject({ reportDigest: sha256 }),
  register: z.strictObject({
    gameId: ImportRunView.shape.gameId.unwrap(),
    repositoryId: z.number().int().positive(),
    slug: z.string(),
    path: z.literal(''),
    visibility: z.literal('private'),
    repoVisibility: z.literal('private'),
  }),
  complete: z.strictObject({ playDigest: sha256 }),
};

type Stage = keyof typeof outcomes;
type Results = { [S in Stage]: z.infer<(typeof outcomes)[S]> };
const stages: Stage[] = importHostStages;
const reconcileFirst = new Set<Stage>(['provision', 'adapt', 'register']);

export type ImportRecord = {
  plan: ImportPlan;
  view: ImportRunView;
  apiManaged?: true;
  rights?: RightsApproval;
  results: Partial<Results>;
  intent?: { stage: Stage; digest: string; writeStarted?: true; candidate?: Results['adapt'] };
};

const storedPlan = z.strictObject({
  id: ImportRunId,
  request: ImportRequest,
  source: ImportSourceIdentity,
  treeDigest: sha256,
  evidence: z.record(z.string().max(500), sha256).refine((value) => Object.keys(value).length <= 50),
  target: z.strictObject({
    repository: z.templateLiteral(['its-everdred/', ImportRequest.shape.slug]),
    visibility: z.literal('private'),
  }),
  candidate: z
    .strictObject({
      family: z.literal('vite'),
      packageManager: z.literal('pnpm'),
      version: z.string().regex(/^\d+\.\d+\.\d+$/u),
      build: recipeSchema.shape.build,
    })
    .nullable(),
  signals: RecipeSignalsSchema,
  planDigest: sha256,
  blockers: z.array(ImportBlocker).max(2),
  hostSteps: z
    .array(z.enum(stages))
    .refine((steps) => steps.length === stages.length && steps.every((stage, index) => stage === stages[index])),
});

export function parseImportRecord(value: unknown): ImportRecord {
  const raw = z
    .strictObject({
      plan: storedPlan,
      view: ImportRunView,
      apiManaged: z.literal(true).optional(),
      results: z.strictObject(outcomes).partial(),
      rights: RightsApproval.optional(),
      intent: z
        .strictObject({
          stage: z.enum(stages),
          digest: sha256,
          writeStarted: z.literal(true).optional(),
          candidate: outcomes.adapt.optional(),
        })
        .optional(),
    })
    .parse(value);
  const record: ImportRecord = raw;
  const { id, planDigest, request, source, treeDigest, evidence, target, candidate, signals } = record.plan;
  const content = { request, source, treeDigest, evidence, target, candidate, signals };
  if (
    record.view.id !== id ||
    digest(content) !== planDigest ||
    digest(content.source) !== digest(record.view.source) ||
    content.target.repository !== `its-everdred/${content.request.slug}` ||
    content.target.repository !== record.view.target.repository
  )
    throw new Error('import plan is inconsistent with the saved run');
  for (const stage of stages) {
    const outcome = record.results[stage];
    const receipt = record.view.receipts.find((entry) => entry.stage === stage);
    if (outcome ? receipt?.evidenceDigest !== digest(outcome) : receipt !== undefined)
      throw new Error('inconsistent import stage receipt');
    if (stage === 'build' && receipt?.artifactDigest !== record.results.build?.artifactDigest)
      throw new Error('inconsistent import artifact receipt');
    if (outcome) validateResult(record, stage, outcome);
  }
  return record;
}

export interface ImportStore {
  readonly read: (id: string) => ImportRecord;
  readonly save: (record: ImportRecord) => void;
  readonly lock: <T>(id: string, work: () => Promise<T>) => Promise<T>;
}

export type StageInput = Readonly<ImportRecord> & {
  claimDigest: string;
  beforeSideEffect: () => Promise<void>;
  beginWrite: (candidate?: Results['adapt']) => Promise<void>;
};
export type StagePort<S extends Stage> = {
  run: (input: StageInput) => Promise<Results[S]>;
  reconcile?: (input: StageInput) => Promise<Results[S] | undefined>;
};
export type ImportPorts = { [S in Stage]: StagePort<S> };

export class ImportBlocked extends Error {
  constructor(
    readonly code: ImportBlocker['code'],
    readonly writeRefused = false,
  ) {
    super(code);
  }
}

class ImportCheckpointRefused extends ImportBlocked {
  constructor(readonly failure: unknown) {
    super('import_busy');
  }
}

type Checkpoint = (view: ImportRunView) => Promise<void>;
type ImportOptions = { store: ImportStore; readSource: SourceReader; ports: ImportPorts; rights?: unknown };

export function initialImport(plan: ImportPlan, now = new Date().toISOString()): ImportRecord {
  const { id, source, target, blockers } = plan;
  return {
    plan,
    results: {},
    view: ImportRunView.parse({
      schemaVersion: 1,
      revision: 1,
      id,
      status: 'planned',
      currentStage: blockers[0]?.stage ?? 'rights',
      source,
      target,
      attempt: 0,
      cancelRequested: false,
      updatedAt: now,
      blockers,
      receipts: [{ stage: 'inspect', at: now, attempt: 0, outcome: 'passed', evidenceDigest: plan.planDigest }],
    }),
  };
}

function update(store: ImportStore, record: ImportRecord, delta: Partial<ImportRunView>) {
  record.view = ImportRunView.parse({
    ...record.view,
    ...delta,
    revision: record.view.revision + 1,
    updatedAt: new Date().toISOString(),
  });
  store.save(record);
}

function block(
  store: ImportStore,
  record: ImportRecord,
  stage: ImportStage,
  code: ImportBlocker['code'],
  failed = false,
) {
  update(store, record, { status: failed ? 'failed' : 'blocked', currentStage: stage, blockers: [{ stage, code }] });
}

function accept<S extends Stage>(store: ImportStore, record: ImportRecord, stage: S, result: Results[S]) {
  record.results[stage] = result;
  const { view, results } = record;
  const target = {
    ...view.target,
    ...(results.provision ? { id: results.provision.id } : {}),
    ...(results.adapt ? { revision: results.adapt.revision } : {}),
  };
  const receipt = {
    stage,
    at: new Date().toISOString(),
    attempt: view.attempt,
    outcome: 'passed' as const,
    claimDigest: record.intent!.digest,
    evidenceDigest: digest(result),
    ...(stage === 'build' && results.build ? { artifactDigest: results.build.artifactDigest } : {}),
  };
  delete record.intent;
  update(store, record, {
    target,
    receipts: [...view.receipts, receipt],
    blockers: [],
    ...(results.register ? { gameId: results.register.gameId } : {}),
    ...(stage === 'complete' ? { status: 'complete' as const } : {}),
  });
}

function validateResult<S extends Stage>(record: ImportRecord, stage: S, result: unknown): Results[S] {
  const parsed = outcomes[stage].parse(result) as Results[S];
  if (stage === 'provision' && (parsed as Results['provision']).repository !== record.plan.target.repository)
    throw new ImportBlocked('repository_collision');
  if (stage === 'build' && (parsed as Results['build']).sourceRevision !== record.results.adapt?.revision)
    throw new ImportBlocked('stage_failed');
  if (stage === 'register') {
    const registered = parsed as Results['register'];
    if (registered.slug !== record.plan.request.slug || registered.repositoryId !== record.results.provision?.id)
      throw new ImportBlocked('repository_collision');
  }
  return parsed;
}

async function executeStage<S extends Stage>(
  store: ImportStore,
  record: ImportRecord,
  stage: S,
  port: StagePort<S>,
  checkpoint?: Checkpoint,
) {
  const claimDigest = digest([record.plan.id, record.plan.planDigest, stage, record.rights, record.results]);
  const pending = record.intent?.stage === stage;
  if (pending && record.intent?.digest !== claimDigest) {
    block(store, record, stage, 'outcome_unknown');
    return false;
  }
  const reconcile = pending && record.intent?.writeStarted === true;
  if (!pending) record.intent = { stage, digest: claimDigest };
  update(store, record, { currentStage: stage, status: 'running', blockers: [] });
  await checkpoint?.(record.view);
  const beforeSideEffect = async () => {
    try {
      await checkpoint?.(record.view);
    } catch (error) {
      throw new ImportCheckpointRefused(error);
    }
  };
  const input: StageInput = {
    ...record,
    claimDigest,
    beforeSideEffect,
    async beginWrite(candidate) {
      if (!reconcileFirst.has(stage) || record.intent?.writeStarted) throw new Error('write intent cannot be replaced');
      await beforeSideEffect();
      if (stage === 'adapt') record.intent!.candidate = outcomes.adapt.parse(candidate);
      record.intent!.writeStarted = true;
      store.save(record);
    },
  };
  let result: Results[S] | undefined;
  try {
    result = reconcile ? await port.reconcile?.(input) : await port.run(input);
  } catch (error) {
    if (error instanceof ImportCheckpointRefused) throw error.failure;
    const known = error instanceof ImportBlocked;
    const uncertain = record.intent?.writeStarted === true && !(known && error.writeRefused);
    if (known && !uncertain) delete record.intent;
    block(
      store,
      record,
      stage,
      known ? error.code : uncertain ? 'outcome_unknown' : 'stage_failed',
      !known && !uncertain,
    );
    return false;
  }
  if (!result) {
    block(store, record, stage, 'outcome_unknown');
    return false;
  }
  let verified;
  try {
    verified = validateResult(record, stage, result);
  } catch (error) {
    block(store, record, stage, error instanceof ImportBlocked ? error.code : 'outcome_unknown');
    return false;
  }
  accept(store, record, stage, verified);
  return true;
}

export async function runImport(id: string, options: ImportOptions): Promise<ImportRunView> {
  ImportRunId.parse(id);
  const { store } = options;
  return store.lock(id, async () => {
    const record = store.read(id);
    if (record.apiManaged) throw new ImportBlocked('import_busy');
    return runImportRecord(record, options);
  });
}

/** Execute with the caller holding the local run lock. */
export async function runImportRecord(
  record: ImportRecord,
  options: ImportOptions & { checkpoint?: Checkpoint; attempt?: number },
): Promise<ImportRunView> {
  const { store, readSource, ports, checkpoint } = options;
  const result = () => projectImportRunView(record.view);
  if (record.view.status === 'complete' || record.view.status === 'cancelled') return result();
  if (record.view.cancelRequested) {
    update(store, record, { status: 'cancelled', blockers: [] });
    return result();
  }
  if (!record.plan.candidate) {
    block(store, record, 'inspect', 'recipe_needs_input');
    await checkpoint?.(record.view);
    return result();
  }
  const approval = await approvedRights(
    record.plan,
    options.rights === undefined ? record.rights : options.rights,
    readSource,
  );
  if (approval === 'source_unavailable' || !approval || (record.rights && digest(record.rights) !== digest(approval))) {
    block(store, record, 'rights', approval === 'source_unavailable' ? approval : 'rights_review_required');
    await checkpoint?.(record.view);
    return result();
  }
  record.rights = approval;
  const view = record.view;
  const attempt = options.attempt ?? view.attempt + 1;
  if (!view.receipts.some(({ stage }) => stage === 'rights')) {
    update(store, record, {
      attempt,
      status: 'running',
      blockers: [],
      receipts: [
        ...view.receipts,
        {
          stage: 'rights',
          outcome: 'passed',
          attempt,
          at: new Date().toISOString(),
          evidenceDigest: digest(approval),
        },
      ],
    });
    await checkpoint?.(record.view);
  } else update(store, record, { attempt, status: 'running', blockers: [] });
  for (const stage of stages) {
    if (record.results[stage]) continue;
    const advanced = await executeStage(store, record, stage, ports[stage], checkpoint);
    await checkpoint?.(record.view);
    if (!advanced) break;
  }
  return result();
}
