import { schema, type Db } from '@ogm/db';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { isQaAddedBy, qaAccountEmail } from '../auth/qa-accounts.js';
import { isGameProvisioning } from '../games/games.js';
import { readQaState } from './state.js';

type QaConfig = Pick<AppDeps['config'], 'appOrigin' | 'instanceRepo'>;

function fixedMaker(db: Db, config: QaConfig) {
  const qa = readQaState(db);
  if (!qa || qa.email !== qaAccountEmail('maker', config.appOrigin)) throw new HttpError(404, 'qa_account_missing');
  const account = db
    .select({ role: schema.allowedUsers.role, addedBy: schema.allowedUsers.addedBy })
    .from(schema.allowedUsers)
    .innerJoin(schema.user, eq(schema.allowedUsers.email, sql`lower(${schema.user.email})`))
    .where(and(eq(schema.user.id, qa.userId), eq(schema.allowedUsers.email, qa.email)))
    .get();
  if (!account || account.role !== 'maker' || !isQaAddedBy(account.addedBy))
    throw new HttpError(404, 'qa_account_missing');
  return qa;
}

// Verify the DB identity before the host can act on the report, and again inside the deletion transaction.
function cleanupTarget(db: Db, id: string, config: QaConfig) {
  const qa = fixedMaker(db, config);
  const game = db.select().from(schema.games).where(eq(schema.games.id, id)).get();
  if (!game || game.id === qa.gameId || game.ownerId !== qa.userId || !game.test)
    throw new HttpError(404, 'qa_game_not_found');
  const slug = game.slug;
  if (slug === null || slug.length > 48 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug))
    throw new HttpError(409, 'qa_game_slug_missing');
  if (game.githubPath !== `games/${slug}`) throw new HttpError(409, 'qa_game_slug_mismatch');
  const other = db
    .select({ id: schema.games.id })
    .from(schema.games)
    .where(and(ne(schema.games.id, id), eq(schema.games.githubPath, game.githubPath)))
    .get();
  if (other) throw new HttpError(409, 'qa_game_cleanup_mismatch');
  const repo = `${config.instanceRepo.owner}/${config.instanceRepo.name}`;
  if (
    (game.githubOwner !== null || game.githubRepo !== null) &&
    `${game.githubOwner}/${game.githubRepo}`.toLowerCase() !== repo.toLowerCase()
  )
    throw new HttpError(409, 'qa_game_cleanup_mismatch');
  if (game.repoUrl !== null && game.repoUrl.toLowerCase() !== `https://github.com/${repo}`.toLowerCase())
    throw new HttpError(409, 'qa_game_provisioning_unverified');
  return { game, slug, repo };
}

/** A snapshot lets the host identify a row even if creation failed before returning its ID. */
export function listNewQaGames(db: Db, config: QaConfig) {
  const qa = fixedMaker(db, config);
  return db
    .select({ id: schema.games.id })
    .from(schema.games)
    .where(and(eq(schema.games.ownerId, qa.userId), ne(schema.games.id, qa.gameId), eq(schema.games.test, true)))
    .all();
}

/** The host needs the exact QA game's folder and filed requests to verify and clean up its run. */
export function newGameQaReport(db: Db, id: string, config: QaConfig) {
  const { game, slug } = cleanupTarget(db, id, config);
  const jobs = db
    .select({
      id: schema.jobs.id,
      kind: schema.jobs.kind,
      state: schema.jobs.state,
      releasedAt: schema.jobs.releasedAt,
      repo: schema.jobs.aiurRepo,
      issue: schema.jobs.aiurIssueNumber,
    })
    .from(schema.jobs)
    .where(eq(schema.jobs.gameId, id))
    .all();
  const daemon = db
    .select({ status: schema.gameDaemons.status, repo: schema.gameDaemons.repo })
    .from(schema.gameDaemons)
    .where(eq(schema.gameDaemons.slug, slug))
    .get();
  const tickets = qaJobTickets(
    db,
    jobs.map((job) => job.id),
  );
  return {
    game: {
      id: game.id,
      test: game.test,
      slug: game.slug,
      path: game.githubPath,
      repoUrl: game.repoUrl,
      repository: game.githubOwner && game.githubRepo ? `${game.githubOwner}/${game.githubRepo}` : null,
    },
    jobs,
    tickets,
    sessions: qaScopeSessions(db, id),
    daemon: daemon ?? null,
  };
}

// The host verifies GitHub cleanup before this call; a null repo URL alone does not prove the remote folder is absent.
type QaTicket = { jobId: string; key: string; repo: string; issue: number };
type QaSession = { id: string; jobId: string };

function qaScopeSessions(db: Db, gameId: string): QaSession[] {
  return db
    .select({ id: schema.scopeSessions.id, jobId: schema.scopeSessions.jobId })
    .from(schema.scopeSessions)
    .where(eq(schema.scopeSessions.gameId, gameId))
    .all();
}

function qaJobTickets(db: Db, ids: string[]): QaTicket[] {
  if (ids.length === 0) return [];
  return db
    .select({
      jobId: schema.jobTickets.jobId,
      key: schema.jobTickets.key,
      repo: schema.jobTickets.repo,
      issue: schema.jobTickets.issueNumber,
    })
    .from(schema.jobTickets)
    .where(inArray(schema.jobTickets.jobId, ids))
    .all();
}

function ticketKeys(tickets: QaTicket[]): string[] {
  return tickets.map(({ jobId, key, repo, issue }) => JSON.stringify([jobId, key, repo, issue])).sort();
}

export function deleteQaNewGame(
  db: Db,
  id: string,
  expected: { folder: string; repo: string; jobs: string[]; tickets: QaTicket[]; sessions: QaSession[] },
  config: QaConfig,
): void {
  db.transaction((tx) => {
    if (isGameProvisioning(id)) throw new HttpError(409, 'qa_game_provisioning_active');
    const { game, repo, slug } = cleanupTarget(tx, id, config);
    if (game.githubPath !== expected.folder) throw new HttpError(409, 'qa_game_cleanup_mismatch');
    if (repo.toLowerCase() !== expected.repo.toLowerCase()) throw new HttpError(409, 'qa_game_cleanup_mismatch');
    const jobs = tx.select().from(schema.jobs).where(eq(schema.jobs.gameId, id)).all();
    if (game.repoUrl === null && jobs.length > 0) throw new HttpError(409, 'qa_game_provisioning_unverified');
    const ids = jobs.map((job) => job.id).sort();
    if (
      JSON.stringify(ids) !== JSON.stringify([...expected.jobs].sort()) ||
      JSON.stringify(ticketKeys(qaJobTickets(tx, ids))) !== JSON.stringify(ticketKeys(expected.tickets)) ||
      JSON.stringify(
        qaScopeSessions(tx, id)
          .map((s) => JSON.stringify([s.id, s.jobId]))
          .sort(),
      ) !== JSON.stringify(expected.sessions.map((s) => JSON.stringify([s.id, s.jobId])).sort()) ||
      jobs.some(
        (job) =>
          !['scope', 'new_game'].includes(job.kind) ||
          !['cancelled', 'done', 'failed'].includes(job.state) ||
          job.releasedAt === null,
      )
    )
      throw new HttpError(409, 'qa_game_has_active_or_unexpected_jobs');
    const daemon = tx.select().from(schema.gameDaemons).where(eq(schema.gameDaemons.slug, slug)).get();
    if (game.repoUrl === null && daemon) throw new HttpError(409, 'qa_game_provisioning_unverified');
    if (daemon && (daemon.status !== 'stopped' || daemon.repo.toLowerCase() !== repo.toLowerCase()))
      throw new HttpError(409, 'qa_game_daemon_active');
    if (daemon) tx.delete(schema.gameDaemons).where(eq(schema.gameDaemons.slug, slug)).run();
    tx.delete(schema.games).where(eq(schema.games.id, id)).run();
  });
}
