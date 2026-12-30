import type { GameCommand } from '@ogm/contracts';
import type { Context } from 'hono';

import { answerRaised, dismissRaised, findRaised, raisedCommands } from '../agent-work/raised.js';
import { HttpError } from '../app/errors.js';
import { isAppDecision } from '../job-commands/app-owned.js';
import { answerAppOwned } from './app-answer.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import type { GameRow } from '../games/games.js';
import { answerReportApproval, isReportDecision, reportApprovalCommands } from '../reports/approval.js';
import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';

// The Commands of a game that OGM keeps itself, with no daemon behind them: approvals of player reports, and what an
// agent from outside raised (#4697).

export async function keptCommands(deps: AppDeps, game: GameRow, userId?: string, origin?: string) {
  const reports: GameCommand[] = userId ? reportApprovalCommands(deps, game, userId, origin) : [];
  return [...reports, ...(await raisedCommands(deps, game.id, origin))];
}

type Answer = Parameters<typeof answerRaised>[3] & Parameters<typeof answerReportApproval>[4];

/** The response to an answer, or undefined when a daemon holds the Command. */
export async function answerKept(c: Context<ApiBindings>, game: GameRow, decisionId: string, body: Answer) {
  const deps = c.get('deps');
  if (isReportDecision(decisionId)) {
    const { userId } = requirePrincipal(c, ['user']);
    return c.json(await answerReportApproval(deps, game, userId, decisionId, body));
  }
  if (isAppDecision(decisionId)) return answerAppOwned(c, game, decisionId, body);
  const raised = findRaised(deps.db, game.id, decisionId);
  if (!raised) return undefined;
  const answered = await answerRaised(deps, game.id, raised, body);
  return c.json(answered, answered.status === 'conflict' ? 409 : 200);
}

/** Hides what an agent from outside raised; undefined when it is another Command. */
export function dismissKept(c: Context<ApiBindings>, game: GameRow, decisionId: string, version: number) {
  const deps = c.get('deps');
  const raised = findRaised(deps.db, game.id, decisionId);
  if (!raised) return undefined;
  const hidden = dismissRaised(deps, game.id, raised, version);
  if (!hidden) throw new HttpError(409, 'command_dismissed');
  return c.json({ id: hidden.id, remainingMs: Math.max(0, dismissalDeadline(hidden.dismissedAt) - Date.now()) });
}
