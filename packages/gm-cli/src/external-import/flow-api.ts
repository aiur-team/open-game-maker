import { isDeepStrictEqual } from 'node:util';

import { ImportRunClaim, ImportRunId, ImportRunView, ImportRunWork, ImportStage } from '@ogm/contracts';
import type { ImportRunProgress, ImportRunReceiptUpdate } from '@ogm/contracts';
import type { z } from 'zod';

import { CommandError } from '../command.js';
import type { SourceReader } from './flow-plan.js';
import type { FileImportStore } from './flow-store.js';
import {
  ImportBlocked,
  initialImport,
  planImport,
  runImportRecord,
  type ImportPorts,
  type ImportRecord,
} from './flow.js';

type Work = z.infer<typeof ImportRunWork>;
type Claim = z.infer<typeof ImportRunClaim>;
type Options = { store: FileImportStore; readSource: SourceReader; ports: ImportPorts; rights?: unknown };

export interface ImportRunOperator {
  read(): Promise<Work>;
  claim(revision: number): Promise<Claim | undefined>;
  update(input: ImportRunReceiptUpdate): Promise<ImportRunView | undefined>;
}

export function createImportRunOperator(id: string, connection: { api: string; token: string }): ImportRunOperator {
  const url = `${connection.api}/internal/operator/game-imports/${ImportRunId.parse(id)}`;
  const headers = { 'x-ogm-internal': connection.token, 'content-type': 'application/json' };
  async function request(path = '', body?: object) {
    return fetch(url + path, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
  }
  async function readJson<S extends z.ZodType>(response: Response, schema: S): Promise<z.output<S>> {
    if (!response.ok) throw new CommandError(`import operator request failed (HTTP ${response.status})`);
    const result = schema.safeParse(await response.json().catch(() => undefined));
    if (!result.success) throw new CommandError('import operator returned an invalid response');
    return result.data;
  }
  return {
    async read() {
      return readJson(await request(), ImportRunWork);
    },
    async claim(revision) {
      const response = await request('/claim', { revision });
      if (response.status === 409) return undefined;
      return readJson(response, ImportRunClaim);
    },
    async update(input) {
      const response = await request('/receipts', input);
      if (response.status === 409) return undefined;
      return readJson(response, ImportRunView);
    },
  };
}

function progressOf({
  status,
  currentStage,
  source,
  target,
  blockers,
  receipts,
  gameId,
}: ImportRunView): ImportRunProgress {
  return { status, currentStage, source, target, blockers, receipts, gameId };
}

function hasReceiptPrefix(local: ImportRunView, remote: ImportRunView): boolean {
  return remote.receipts.every((receipt, index) => isDeepStrictEqual(receipt, local.receipts[index]));
}

function matchesClaim(record: ImportRecord, claim: Claim): boolean {
  const { run, request } = claim;
  const { view } = record;
  return (
    record.apiManaged === true &&
    isDeepStrictEqual(record.plan.request, request) &&
    view.source.repository === run.source.repository &&
    (run.source.id === undefined || isDeepStrictEqual(view.source, run.source)) &&
    view.target.repository === run.target.repository &&
    (run.target.id === undefined || view.target.id === run.target.id) &&
    (run.target.revision === undefined || view.target.revision === run.target.revision) &&
    (run.gameId === undefined || view.gameId === run.gameId) &&
    hasReceiptPrefix(view, run)
  );
}

function cancellingProgress(remote: ImportRunView, local: ImportRunView): ImportRunProgress {
  const progress = { ...progressOf(remote), status: 'cancelled' as const, blockers: [] };
  const stages = ImportStage.options;
  const lastStage = Math.min(stages.indexOf(remote.currentStage), stages.indexOf('register'));
  const receipts = local.receipts.slice(0, lastStage + 1);
  if (receipts.length <= remote.receipts.length || !hasReceiptPrefix(local, remote)) return progress;
  const passed = (stage: ImportStage) => receipts.some((receipt) => receipt.stage === stage);
  return {
    ...progress,
    receipts,
    source: passed('inspect') ? local.source : remote.source,
    target: {
      ...remote.target,
      id: passed('provision') ? local.target.id : remote.target.id,
      revision: passed('adapt') ? local.target.revision : remote.target.revision,
    },
    gameId: passed('register') ? local.gameId : remote.gameId,
  };
}

class ImportCancelled extends Error {
  constructor(readonly view: ImportRunView) {
    super('import cancelled');
  }
}

function protectClaim(operator: ImportRunOperator, claim: Claim) {
  let remote = claim.run;
  let pending = Promise.resolve();
  let renewing = true;
  const send = (revision: number, progress: ImportRunProgress) =>
    operator.update({ revision, leaseToken: claim.lease.token, progress });

  function serialize(work: () => Promise<void>): Promise<void> {
    const next = pending.then(work);
    pending = next.catch(() => {});
    return next;
  }

  function accept(next: ImportRunView) {
    if (next.id !== remote.id || next.attempt !== remote.attempt || next.revision !== remote.revision + 1)
      throw new ImportBlocked('import_busy');
    remote = next;
  }

  function stopRenewing() {
    renewing = false;
    clearInterval(timer);
  }

  const timer = setInterval(() => {
    // Let the next stage checkpoint acknowledge cancellation with durable in-flight evidence.
    void serialize(async () => {
      if (!renewing || remote.status !== 'running') return;
      const next = await send(remote.revision, progressOf(startProgress(remote, remote)));
      if (next) accept(next);
      else stopRenewing();
    }).catch(stopRenewing);
  }, 5 * 60_000);
  timer.unref();

  return {
    view: () => remote,
    checkpoint(local: ImportRunView) {
      return serialize(async () => {
        const next = await send(remote.revision, progressOf(local));
        if (next) {
          accept(next);
          return;
        }
        const { run } = await operator.read();
        if (run.id !== remote.id || !run.cancelRequested) throw new ImportBlocked('import_busy');
        if (run.status === 'cancelled') throw new ImportCancelled(run);
        if (run.attempt !== remote.attempt) throw new ImportBlocked('import_busy');
        const cancelled = await send(run.revision, cancellingProgress(run, local));
        if (!cancelled) throw new ImportBlocked('import_busy');
        throw new ImportCancelled(cancelled);
      });
    },
    async close() {
      stopRenewing();
      await pending;
    },
  };
}

function blocked(run: ImportRunView, code: 'outcome_unknown' | 'source_unavailable'): ImportRunView {
  return { ...run, status: 'blocked', blockers: [{ stage: run.currentStage, code }] };
}

async function loadClaim(claim: Claim, options: Options): Promise<ImportRecord | ImportRunView> {
  const { request, run } = claim;
  const { store, readSource } = options;
  let saved: ImportRecord | undefined;
  try {
    saved = store.find(run.id);
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return blocked(run, 'outcome_unknown');
  }
  if (saved) return matchesClaim(saved, claim) ? saved : blocked(run, 'outcome_unknown');
  if (run.receipts.length) return blocked(run, 'outcome_unknown');
  let plan;
  try {
    plan = await planImport(request, readSource);
  } catch {
    return blocked(run, 'source_unavailable');
  }
  const record = initialImport({ ...plan, id: run.id });
  record.apiManaged = true;
  if (!matchesClaim(record, claim)) return blocked(run, 'outcome_unknown');
  store.save(record);
  return record;
}

function startProgress(local: ImportRunView, remote: ImportRunView): ImportRunView {
  if (local.status === 'complete') return local;
  const stages = ImportStage.options;
  const stageIndex = Math.max(
    stages.indexOf(remote.currentStage),
    stages.indexOf(local.currentStage),
    local.receipts.length - 1,
  );
  return { ...local, status: 'running', currentStage: stages[stageIndex]!, blockers: [] };
}

function importStopped(run: ImportRunView): boolean {
  return run.status === 'complete' || run.cancelRequested;
}

export async function runApiImport(id: string, operator: ImportRunOperator, options: Options): Promise<ImportRunView> {
  ImportRunId.parse(id);
  const { run } = await operator.read();
  if (run.id !== id) throw new ImportBlocked('import_busy');
  if (importStopped(run)) return run;
  return options.store.lock(
    id,
    async () => {
      const claim = await operator.claim(run.revision);
      if (
        !claim ||
        claim.run.id !== id ||
        claim.run.revision !== run.revision + 1 ||
        claim.run.attempt !== run.attempt + 1 ||
        claim.run.status !== 'running'
      )
        throw new ImportBlocked('import_busy');

      const worker = protectClaim(operator, claim);
      try {
        const loaded = await loadClaim(claim, options);
        if (!('plan' in loaded)) {
          await worker.checkpoint(loaded);
          return worker.view();
        }
        await worker.checkpoint(startProgress(loaded.view, claim.run));
        if (worker.view().status !== 'complete') {
          await runImportRecord(loaded, {
            ...options,
            checkpoint: worker.checkpoint,
            attempt: claim.run.attempt,
          });
        }
        return worker.view();
      } catch (error) {
        if (error instanceof ImportCancelled) return error.view;
        throw error;
      } finally {
        await worker.close();
      }
    },
    true,
  );
}
