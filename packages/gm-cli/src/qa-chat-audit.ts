import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { CheckUnavailable } from './qa-executor-access.js';

export type ChatWork = { jobs: string[]; tickets: string[] };

/** Other QA checks seed temporary jobs on the same game. Keep them out of both work snapshots. */
export async function withChatAuditLocks<T>(
  envDir: string,
  waitMs: number,
  run: () => Promise<T>,
  extra: readonly string[] = [],
): Promise<T> {
  const { acquireSlot } = await import('@ogm/gm-verify');
  const locks: { release(): void }[] = [];
  try {
    for (const name of ['qa-review-e2e-lock', 'qa-voice-e2e-lock', ...extra]) {
      locks.push(await acquireSlot({ runtimeDir: join(envDir, name), slots: 1, waitMs, pollMs: 1_000 }));
    }
    return await run();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('no free capture slot'))
      throw new CheckUnavailable('unchecked: another QA check is using the QA game');
    throw error;
  } finally {
    for (const lock of locks.reverse()) lock.release();
  }
}

export function newChatWork(before: ChatWork, after: ChatWork) {
  const jobs = new Set(before.jobs);
  const tickets = new Set(before.tickets);
  return {
    jobs: after.jobs.filter((id) => !jobs.has(id)).length,
    tickets: after.tickets.filter((id) => !tickets.has(id)).length,
  };
}

function qaGame(db: DatabaseSync, gameId: string) {
  const row = db
    .prepare(
      `SELECT owner_id, slug, github_owner, github_repo FROM games
       JOIN app_meta ON key = 'qa:review'
         AND json_extract(value, '$.gameId') = games.id
         AND json_extract(value, '$.userId') = games.owner_id
       WHERE games.id = ? AND games.test = 1`,
    )
    .get(gameId);
  if (typeof row?.owner_id !== 'string' || !row.owner_id)
    throw new Error("the chat target must be the QA maker's own test game");
  if (typeof row.slug !== 'string' || !row.slug || !row.github_owner || !row.github_repo)
    throw new Error('the QA game must have a provisioned repository');
  return { ownerId: row.owner_id, slug: row.slug, repo: `${row.github_owner}/${row.github_repo}`.toLowerCase() };
}

/** Verify the game in the local preview database before signing in or sending anything. */
export function qaChatGameOwner(database: string, gameId: string): string {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    return qaGame(db, gameId).ownerId;
  } finally {
    db.close();
  }
}

/** Every question of the chat check has its own marker, so its words alone find it. */
export function isQuestionStored(database: string, question: string): boolean {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    return db.prepare('SELECT 1 FROM game_conversation_turns WHERE message = ?').get(question) !== undefined;
  } finally {
    db.close();
  }
}

/** Talk has no game yet, so a plain question must not give its maker a game, a job or a ticket. */
export function talkWorkSnapshot(database: string, ownerId: string): ChatWork {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const ids = (sql: string) =>
      db
        .prepare(sql)
        .all({ ownerId })
        .map(({ id }) => String(id));
    return {
      jobs: ids(`SELECT id FROM jobs WHERE creator_id = :ownerId
                 UNION SELECT id FROM games WHERE owner_id = :ownerId`),
      tickets: ids(`SELECT job_tickets.repo || '#' || job_tickets.issue_number AS id FROM job_tickets
                      JOIN jobs ON jobs.id = job_tickets.job_id WHERE jobs.creator_id = :ownerId
                    UNION SELECT ticket_repo || '#' || ticket_number FROM game_drafts
                      WHERE creator_id = :ownerId AND ticket_number IS NOT NULL`),
    };
  } finally {
    db.close();
  }
}

/** Read every job state and the authoritative tracker, including issues that immediately closed. */
export async function chatWorkSnapshot(database: string, repos: readonly string[], gameId?: string): Promise<ChatWork> {
  const db = new DatabaseSync(database, { readOnly: true });
  let jobs: string[];
  let label: string | undefined;
  let jobTickets: string[] = [];
  try {
    if (gameId !== undefined) {
      const game = qaGame(db, gameId);
      if (!repos.some((repo) => repo.toLowerCase() === game.repo))
        throw new Error('the QA game repository is missing from the chat trackers');
      label = `game:${game.slug}`;
      jobs = db
        .prepare('SELECT id FROM jobs WHERE game_id = ?')
        .all(gameId)
        .map(({ id }) => String(id));
      // Job tickets may lack a game label on a managed route. Include their durable mappings, including older jobs.
      jobTickets = db
        .prepare(
          `SELECT job_tickets.repo, job_tickets.issue_number FROM job_tickets
           JOIN jobs ON jobs.id = job_tickets.job_id WHERE jobs.game_id = ?
           UNION
           SELECT aiur_repo, aiur_issue_number FROM jobs
           WHERE game_id = ? AND aiur_repo IS NOT NULL AND aiur_issue_number IS NOT NULL`,
        )
        .all(gameId, gameId)
        .map(({ repo, issue_number }) => `${String(repo).toLowerCase()}#${issue_number}`);
    } else {
      jobs = db
        .prepare('SELECT id FROM jobs')
        .all()
        .map(({ id }) => String(id));
    }
  } finally {
    db.close();
  }
  const tickets = await Promise.all(
    repos.map(async (repo) => {
      const { stdout } = await promisify(execFile)(
        'gh',
        [
          'api',
          '--method',
          'GET',
          '--paginate',
          `repos/${repo}/issues`,
          '-f',
          'state=all',
          '-f',
          'per_page=100',
          ...(label ? ['-f', `labels=${label}`] : []),
          '--jq',
          '.[] | select(has("pull_request") | not) | .number',
        ],
        { timeout: 30_000, maxBuffer: 1_000_000 },
      ).catch((error: Error & { stderr?: string }) => {
        /* GitHub's own words: a used-up limit reads like a broken chat otherwise. */
        const reason = (error.stderr?.trim() || error.message).split('\n')[0]!.slice(0, 160);
        throw new Error(`could not read the tracker issue IDs (${reason})`);
      });
      return stdout
        .split(/\s+/u)
        .filter(Boolean)
        .map((id) => `${repo.toLowerCase()}#${id}`);
    }),
  );
  return { jobs, tickets: [...new Set([...tickets.flat(), ...jobTickets])] };
}
