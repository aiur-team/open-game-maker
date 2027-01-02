import type { AppDeps } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import {
  CopyRunningError,
  CopyStoppedError,
  GitHubRateLimitError,
  ProvisioningOutcomeUnknownError,
  ProvisioningRefusedError,
} from './repo-provisioner.js';

/** What only an operator can clear: a sign-in, a quota, a repository permission, a refusal or missing setup. */
export type OperatorReason = 'login' | 'quota' | 'permission' | 'refused' | 'config';

/*
 * Every provisioning failure keeps the game row and names it, so the creator's title, art and answers survive and the
 * same game is resumed. `retryable` marks a short failure worth retrying at once; `operator` one that waits on a person.
 */
export type ProvisioningFailureDetails = { gameId: string; retryable: boolean; operator?: OperatorReason };

export class GameProvisioningOutcomeUnknown extends HttpError {
  constructor(gameId: string) {
    super(502, 'repo_provisioning_failed', undefined, { gameId, retryable: true } satisfies ProvisioningFailureDetails);
  }
}

export const COPY_RUNNING = 'This game is still being copied. Ask again in a minute.';

const COPY_STOPPED = 'The copy stopped before it was done. Import the game again to continue.';

/** An import whose copy goes on without this request; whoever asks again later gets the finished game. */
export class GameCopyRunning extends HttpError {
  constructor(gameId: string) {
    const details: ProvisioningFailureDetails = { gameId, retryable: false };
    super(409, 'copy_in_progress', COPY_RUNNING, details);
  }
}

function failed(gameId: string, retryable: boolean, operator?: OperatorReason, message?: string): HttpError {
  const details: ProvisioningFailureDetails = { gameId, retryable, ...(operator ? { operator } : {}) };
  return new HttpError(502, 'repo_provisioning_failed', message, details);
}

function refusedReason(error: ProvisioningRefusedError): OperatorReason | null {
  if (error.status === 401) return 'login';
  if (error.status === 403) return 'permission';
  if (error.status === 429) return 'quota';
  // Another request is creating the same game right now; the commit service's own retry answers it.
  if (error.status === 409 && error.code === 'create_in_progress') return null;
  return 'refused';
}

export function provisioningFailure(deps: AppDeps, gameId: string, error: unknown): HttpError {
  if (error instanceof GitHubRateLimitError) return failed(gameId, false, 'quota', error.message);
  if (error instanceof ProvisioningOutcomeUnknownError) {
    deps.log({ event: 'repo-provision-outcome-unknown', gameId });
    return new GameProvisioningOutcomeUnknown(gameId);
  }
  if (error instanceof CopyRunningError) return new GameCopyRunning(gameId);
  deps.log({ event: 'repo-provision-failed', gameId, error: (error as Error).message });
  if (error instanceof CopyStoppedError) return failed(gameId, false, undefined, COPY_STOPPED);
  if (error instanceof ProvisioningRefusedError && error.original)
    return new HttpError(422, 'repository_not_importable', error.reason, {
      gameId,
      retryable: false,
    } satisfies ProvisioningFailureDetails);
  if (error instanceof ProvisioningRefusedError) {
    const reason = refusedReason(error);
    return reason === null ? failed(gameId, true) : failed(gameId, false, reason, error.reason);
  }
  return failed(gameId, true);
}

/** Setup errors raised before the commit service is called, mapped to the operator reason they wait on. */
export function setupOperatorReason(error: unknown): OperatorReason | null {
  if (!(error instanceof HttpError)) return null;
  if (error.code === 'repo_provisioner_unavailable') return 'config';
  if (error.code === 'repo_provisioning_failed') {
    const details = error.details as Partial<ProvisioningFailureDetails> | undefined;
    return details?.operator ?? null;
  }
  return null;
}
