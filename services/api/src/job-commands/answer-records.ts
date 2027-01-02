import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import type { ChatJob } from '../app/registry.js';
import { getChatRow, type ChatRow, type StoredCommand } from '../build-chat/store.js';
import { jobTitle, tryRecordReview } from '../reviews/store.js';
import type { AnswerInput } from './answer.js';
import { commandRuntime } from './runtime.js';

export async function writeInbox(
  deps: AppDeps,
  job: ChatJob,
  command: StoredCommand,
  row: ChatRow,
  optionId: string | undefined,
  status: 'answered' | 'moot' = 'answered',
  answer?: string,
) {
  await commandRuntime(deps).inbox.write(job.jobId, {
    command_id: command.command_id ?? row.id,
    decision_id: command.decision_id,
    ...(optionId === undefined ? {} : { option_id: optionId }),
    ...(answer === undefined ? {} : { answer }),
    status,
    at: new Date().toISOString(),
  });
}

/** The ticket of a job that no daemon works on. */
function filedTicket(deps: AppDeps, jobId: string): string | null {
  const { jobs } = schema;
  const row = deps.db.select({ issue: jobs.aiurIssueNumber }).from(jobs).where(eq(jobs.id, jobId)).get();
  return row?.issue ? String(row.issue) : null;
}

/** The option's picture in the job's chat, which the ledger's entry leaves out but the task's picture needs. */
function pictureOf({ deps, job }: AnswerInput, mediaId: string | undefined) {
  const row = mediaId ? getChatRow(deps.sqlite, mediaId) : null;
  if (!row || row.jobId !== job.jobId || !row.mediaHash || row.width === null || row.height === null) return {};
  const at = (hash: string) => `/blobs/sha256/${hash.slice(7)}`;
  const poster = row.posterHash === null ? {} : { poster: at(row.posterHash) };
  return { media: { url: at(row.mediaHash), width: row.width, height: row.height, ...poster } };
}

// Retain review reasons in the game's feedback ledger without undoing an accepted answer.
export function recordReviewOf(input: AnswerInput, command: StoredCommand, optionId: string | undefined): void {
  const { review } = input;
  if (review === undefined) return;
  const { deps, job } = input;
  tryRecordReview(
    deps.db,
    {
      gameId: job.gameId,
      command: {
        job_id: job.jobId,
        ticket: job.aiur?.ticket ?? filedTicket(deps, job.jobId),
        title: jobTitle(deps.db, job.gameId, job.jobId),
        command_id: command.command_id ?? input.row.id,
        decision_id: command.decision_id,
        version: command.version ?? 1,
        question: command.question,
        options: command.options.map(({ id, label, media_id }) => ({ id, label, ...pictureOf(input, media_id) })),
        blocking: command.blocking ?? false,
        opened_at: input.row.at,
      },
      optionId,
      review,
    },
    deps.log,
  );
}
