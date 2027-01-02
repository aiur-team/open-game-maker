import { and, eq, sql } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';

import { BadArchive } from '../builds/untar.js';
import type { GameRow } from '../games/games.js';

/** The branch of the job behind a ticket, for a game with a repository of its own. */
export function ticketBranch(db: Db, game: GameRow, ticket: string): string | undefined {
  if (game.githubPath !== '') return undefined;
  const repo = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
  const issue = Number(ticket);
  if (!Number.isSafeInteger(issue)) throw new BadArchive('invalid_ticket');
  const { jobs, jobTickets } = schema;
  const linked = db
    .select({ branchId: jobs.branchId })
    .from(jobTickets)
    .innerJoin(jobs, eq(jobs.id, jobTickets.jobId))
    .where(and(sql`lower(${jobTickets.repo}) = ${repo}`, eq(jobTickets.issueNumber, issue), eq(jobs.gameId, game.id)))
    .get();
  const direct =
    linked ??
    db
      .select({ branchId: jobs.branchId })
      .from(jobs)
      .where(and(sql`lower(${jobs.aiurRepo}) = ${repo}`, eq(jobs.aiurIssueNumber, issue), eq(jobs.gameId, game.id)))
      .get();
  return direct?.branchId;
}
