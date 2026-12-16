import { isDeepStrictEqual } from 'node:util';

import { ImportStage, type ImportRequest, type ImportRunProgress, type ImportRunView } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';

export function checkProgress(run: ImportRunView, request: ImportRequest, progress: ImportRunProgress): void {
  const { status, currentStage, receipts, blockers, source, target, gameId } = progress;
  const stages = ImportStage.options;
  const stageIndex = stages.indexOf(currentStage);
  const lastReceiptIndex = receipts.length - 1;
  const cancellation = status === 'cancelled';
  const interrupted = status === 'blocked' || status === 'failed';
  const complete = status === 'complete';
  const sourceRevision = new URL(request.upstreamUrl).pathname.split('/')[4];

  if (
    status === 'planned' ||
    (cancellation &&
      (currentStage !== run.currentStage || lastReceiptIndex > Math.max(stageIndex, run.receipts.length - 1))) ||
    (complete && currentStage !== 'complete') ||
    complete !== (receipts.length === stages.length) ||
    stageIndex > receipts.length ||
    (!interrupted && !cancellation && stageIndex < lastReceiptIndex) ||
    interrupted !== blockers.length > 0 ||
    (interrupted && !blockers.some((blocker) => blocker.stage === currentStage))
  )
    throw new HttpError(422, 'invalid_import_progress');

  if (
    receipts.length < run.receipts.length ||
    !receipts.every(
      (receipt, index) =>
        receipt.stage === stages[index] &&
        receipt.attempt <= run.attempt &&
        (index >= run.receipts.length || isDeepStrictEqual(receipt, run.receipts[index])),
    )
  )
    throw new HttpError(422, 'invalid_import_receipts');

  const passed = new Set(receipts.map(({ stage }) => stage));
  if (
    source.repository !== run.source.repository ||
    (source.id !== undefined) !== passed.has('inspect') ||
    (source.revision !== undefined && sourceRevision !== undefined && sourceRevision !== source.revision) ||
    (run.source.id !== undefined && !isDeepStrictEqual(source, run.source)) ||
    target.repository !== run.target.repository ||
    (target.id !== undefined) !== passed.has('provision') ||
    (target.revision !== undefined) !== passed.has('adapt') ||
    (run.target.id !== undefined && target.id !== run.target.id) ||
    (run.target.revision !== undefined && target.revision !== run.target.revision) ||
    (gameId !== undefined) !== passed.has('register') ||
    (run.gameId !== undefined && gameId !== run.gameId)
  )
    throw new HttpError(422, 'invalid_import_identity');
}
