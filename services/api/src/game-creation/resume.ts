import { AgreedScope, type CreateJobAccepted, type JobPlan } from '@ogm/contracts';
import type { Actor } from '@ogm/policy';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { findGame, isGameProvisioning, provisionGame, type GameRow } from '../games/games.js';
import { setupOperatorReason, type ProvisioningFailureDetails } from '../games/provision-failure.js';
import { admit } from '../jobs/admission.js';
import { gameDrafts } from '../new-game/drafts.js';
import { notifyCreationOperator } from './operator.js';
import {
  attachedDraft,
  hasNewGameJob,
  isMarkedCreating,
  markCreating,
  settleDraftReservation,
  wizardStillFinishing,
} from './steps.js';

// Short failures (a dropped connection, a busy commit service) are retried at once before the creator sees any.
const RETRY_DELAYS_MS = [1_000, 3_000];

export function isCreationRunning(gameId: string): boolean {
  return isMarkedCreating(gameId) || isGameProvisioning(gameId);
}

function retryable(error: unknown): boolean {
  return (
    error instanceof HttpError && (error.details as Partial<ProvisioningFailureDetails> | undefined)?.retryable === true
  );
}

/** Provisions with retries; a failure that waits on an operator tells the Executor and leaves the game resumable. */
export async function provisionWithRetry(deps: AppDeps, game: GameRow): Promise<GameRow> {
  const delays = deps.registry.creationRetryDelaysMs ?? RETRY_DELAYS_MS;
  // Marked for the whole loop, so the game reads "Creating" and refuses a resume during the pauses too.
  const unmark = markCreating(game.id);
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await provisionGame(deps, game);
      } catch (error) {
        if (retryable(error) && attempt < delays.length) {
          await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
          continue;
        }
        const reason = setupOperatorReason(error);
        if (reason) void notifyCreationOperator(deps, game.id, reason);
        throw error;
      }
    }
  } finally {
    unmark();
  }
}

export function newGamePlan(scope: Omit<AgreedScope, 'session_id' | 'revision'>): JobPlan {
  return {
    title: scope.title,
    summary: scope.summary,
    scope: scope.scope,
    tickets: scope.tickets.map(({ key, title, skills, dependsOn, acceptanceCriteria }) => ({
      key,
      title,
      skills,
      dependsOn,
      acceptanceCriteria,
    })),
  };
}

async function admitNewGameJob(deps: AppDeps, game: GameRow, actor: Actor, qaEnergyProbe: boolean) {
  const draft = attachedDraft(deps.db, game.id);
  if (!draft?.scope || hasNewGameJob(deps.db, game.id)) return undefined;
  if (draft.status === 'agreed') gameDrafts.complete(deps.db, draft.id);
  settleDraftReservation(deps.db, draft);
  const scope = AgreedScope.parse(JSON.parse(draft.scope));
  return admit(
    {
      db: deps.db,
      sqlite: deps.sqlite,
      events: deps.events,
      defaults: {
        dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
        creatorJobLimit: deps.config.creatorJobLimit,
        defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
        resetZone: deps.config.resetZoneDefault,
      },
      newGameDailyLimit: deps.config.testerNewGamesPerDay,
      qaEnergyProbe,
      recordTypedOpening: true,
    },
    {
      gameId: game.id,
      branchId: 'main',
      kind: 'new_game',
      complexity: scope.complexity,
      plan: newGamePlan(scope),
      start: 'now',
      // The wizard's first Finish uses the same key, so a resume after it never files a second ticket.
      idempotencyKey: `scope:${draft.id}:1`,
    },
    actor,
  );
}

/*
 * Continues a New Game from its first unfinished step with the title, art and agreed answers it already holds. Every
 * step is idempotent: the commit service returns the existing folder, a completed draft stays completed, and a game
 * that already has its `new_game` job files no other.
 */
export async function resumeGameCreation(
  deps: AppDeps,
  gameId: string,
  actor: Actor,
  options: { qaEnergyProbe?: boolean } = {},
): Promise<{ game: GameRow; job?: CreateJobAccepted }> {
  const stored = findGame(deps.db, gameId);
  // A plan from outside has no wizard that could still be saving picks.
  const wizard = !gameDrafts.isExternal(deps.db, gameId) && wizardStillFinishing(stored);
  if (isCreationRunning(gameId) || (stored.repoUrl !== null && wizard))
    throw new HttpError(409, 'creation_in_progress');
  const unmark = markCreating(gameId);
  try {
    let game = stored;
    if (game.repoUrl === null) game = await provisionWithRetry(deps, game);
    const job = await admitNewGameJob(deps, game, actor, options.qaEnergyProbe ?? false);
    return { game: findGame(deps.db, gameId), ...(job ? { job } : {}) };
  } finally {
    unmark();
  }
}
