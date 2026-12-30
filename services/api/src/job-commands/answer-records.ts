import type { AppDeps } from '../app/types.js';
import type { ChatJob } from '../app/registry.js';
import type { ChatRow, StoredCommand } from '../build-chat/store.js';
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
        ticket: job.aiur?.ticket ?? null,
        title: jobTitle(deps.db, job.gameId, job.jobId),
        command_id: command.command_id ?? input.row.id,
        decision_id: command.decision_id,
        version: command.version ?? 1,
        question: command.question,
        options: command.options.map(({ id, label }) => ({ id, label })),
        blocking: command.blocking ?? false,
        opened_at: input.row.at,
      },
      optionId,
      review,
    },
    deps.log,
  );
}
