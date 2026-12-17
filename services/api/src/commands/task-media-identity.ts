import type { Decision } from '@ogm/aiur-client';
import { GameTaskIdentity } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDeps } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { readTaskSource } from '../review-rounds/task-provenance.js';

const Expected = GameTaskIdentity.pick({ repo: true, daemon: true, ticket: true, command_id: true }).extend({
  version: z.coerce.number().int().positive(),
});
export type ExpectedMediaTask = z.infer<typeof Expected>;

// The absent form is retained for older, non-Task review surfaces; partial identities are never accepted.
export function expectedMediaTask(query: Record<string, string>): ExpectedMediaTask | undefined {
  const keys = ['task_repo', 'task_daemon', 'task_ticket', 'task_command', 'task_version'];
  if (!keys.some((key) => query[key] !== undefined)) return undefined;
  const parsed = Expected.safeParse({
    repo: query.task_repo,
    daemon: query.task_daemon,
    ticket: query.task_ticket,
    command_id: query.task_command,
    version: query.task_version,
  });
  if (!parsed.success) throw new HttpError(400, 'invalid_task_identity');
  return parsed.data;
}

export function decisionMatchesTask(decision: Decision, expected: ExpectedMediaTask): boolean {
  return (
    decision.decision_id === expected.command_id &&
    decision.ticket.identifier === expected.ticket &&
    decision.version === expected.version &&
    ['open', 'pending', 'deferred'].includes(decision.decision_status) &&
    !decision.answer &&
    !decision.active_answer
  );
}

export function gameMatchesTask(deps: AppDeps, gameId: string, expected: ExpectedMediaTask): boolean {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  return Boolean(
    game?.githubOwner &&
    game.githubRepo &&
    `${game.githubOwner}/${game.githubRepo}`.toLowerCase() === expected.repo &&
    daemonRowForGame(deps.db, gameId)?.slug === expected.daemon,
  );
}

export function roundMatchesTask(deps: AppDeps, gameId: string, roundId: string, expected: ExpectedMediaTask): boolean {
  const source = readTaskSource(deps.db, gameId, 'round', roundId);
  if (
    source &&
    (source.repo !== expected.repo ||
      source.ticket !== expected.ticket ||
      (source.daemon && source.daemon !== expected.daemon))
  )
    return false;
  return Boolean(
    deps.db
      .select()
      .from(schema.reviewTaskLinks)
      .where(
        and(
          eq(schema.reviewTaskLinks.gameId, gameId),
          eq(schema.reviewTaskLinks.kind, 'round'),
          eq(schema.reviewTaskLinks.itemId, roundId),
          eq(schema.reviewTaskLinks.repo, expected.repo),
          eq(schema.reviewTaskLinks.daemon, expected.daemon),
          eq(schema.reviewTaskLinks.ticket, expected.ticket),
          eq(schema.reviewTaskLinks.commandId, expected.command_id),
          eq(schema.reviewTaskLinks.commandVersion, expected.version),
        ),
      )
      .get(),
  );
}
