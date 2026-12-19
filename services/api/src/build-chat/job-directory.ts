import type { JobKind, JobState } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';

import type { ChatJob, ChatJobDirectory } from '../app/registry.js';
import { daemonRowForGame, daemonRowForRepo } from '../jobs/daemons.js';
import { isWorkBacked } from '../jobs/repo.js';

const ACTIVE_CHAT_STATES: JobState[] = ['filed', 'running', 'paused_budget'];

type ChatJobRow = {
  jobId: string;
  gameId: string;
  ownerId: string;
  kind: JobKind;
  state: JobState;
  daemonSlug: string | null;
  issueNumber: number | null;
  repo: string | null;
};

function toChatJob(row: ChatJobRow): ChatJob {
  return {
    jobId: row.jobId,
    gameId: row.gameId,
    ownerId: row.ownerId,
    kind: row.kind,
    state: row.state,
    aiur:
      row.daemonSlug === null || row.issueNumber === null
        ? null
        : { daemonSlug: row.daemonSlug, ticket: String(row.issueNumber) },
  };
}

export function createChatJobDirectory(db: Db): ChatJobDirectory {
  // The daemon a job talks to is its game's daemon (`daemonRowForGame`): its own row, or the registered daemon its
  // repository shares, never another game's in the same repository.
  const selection = {
    jobId: schema.jobs.id,
    gameId: schema.jobs.gameId,
    ownerId: schema.jobs.creatorId,
    kind: schema.jobs.kind,
    state: schema.jobs.state,
    issueNumber: schema.jobs.aiurIssueNumber,
    repo: schema.jobs.aiurRepo,
  };

  const withDaemon = (row: Omit<ChatJobRow, 'daemonSlug'>): ChatJobRow => ({
    ...row,
    daemonSlug: daemonRowForGame(db, row.gameId)?.slug ?? null,
  });

  return {
    async get(jobId) {
      const row = db.select(selection).from(schema.jobs).where(eq(schema.jobs.id, jobId)).get();
      if (row) {
        const job = toChatJob(withDaemon(row));
        return row.repo &&
          row.issueNumber !== null &&
          isWorkBacked(db, { aiurRepo: row.repo, aiurIssueNumber: row.issueNumber })
          ? { ...job, work: { repo: row.repo, issue: row.issueNumber } }
          : job;
      }
      if (!jobId.startsWith('draft:')) return null;
      const draft = db
        .select()
        .from(schema.gameDrafts)
        .where(eq(schema.gameDrafts.id, jobId.slice('draft:'.length)))
        .get();
      if (!draft || draft.status === 'abandoned') return null;
      // A draft has no ticket since #3435 (the API answers it); only an older draft still talks to its aiur ticket.
      const daemon = draft.ticketRepo && draft.ticketNumber !== null ? daemonRowForRepo(db, draft.ticketRepo) : null;
      return {
        jobId,
        gameId: draft.id,
        ownerId: draft.creatorId,
        kind: 'scope',
        state: 'running',
        aiur: daemon ? { daemonSlug: daemon.slug, ticket: String(draft.ticketNumber) } : null,
      };
    },
    async active() {
      const regular = db
        .select(selection)
        .from(schema.jobs)
        .where(and(inArray(schema.jobs.state, ACTIVE_CHAT_STATES), isNotNull(schema.jobs.aiurIssueNumber)))
        .orderBy(asc(schema.jobs.createdAt), asc(schema.jobs.id))
        .all()
        .map(withDaemon)
        .filter((row) => row.daemonSlug !== null)
        .map(toChatJob);
      const drafts = db
        .select()
        .from(schema.gameDrafts)
        .where(and(inArray(schema.gameDrafts.status, ['open', 'agreed']), isNotNull(schema.gameDrafts.ticketNumber)))
        .orderBy(asc(schema.gameDrafts.createdAt), asc(schema.gameDrafts.id))
        .all()
        .flatMap((draft): ChatJob[] =>
          draft.ticketNumber === null
            ? []
            : [
                {
                  jobId: `draft:${draft.id}`,
                  gameId: draft.id,
                  ownerId: draft.creatorId,
                  kind: 'scope',
                  state: 'running',
                  aiur:
                    draft.ticketRepo && daemonRowForRepo(db, draft.ticketRepo)
                      ? { daemonSlug: daemonRowForRepo(db, draft.ticketRepo)!.slug, ticket: String(draft.ticketNumber) }
                      : null,
                },
              ],
        );
      return [...regular, ...drafts];
    },
  };
}
