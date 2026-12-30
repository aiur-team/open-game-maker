import type { CommandReview } from '@ogm/contracts';
import { isAppOwned } from './app-owned.js';

import type { ChatJob } from '../app/registry.js';
import type { AppDeps } from '../app/types.js';
import { getChatRuntime } from '../build-chat/routes.js';
import { reviewMessage } from '../reviews/review-answer.js';
import { standingOption, updateCommand, type ChatRow, type StoredCommand } from '../build-chat/store.js';

// What a changed answer writes on the chat row beside aiur's own. A review without a like leaves no option standing, so it
// takes an earlier change away and its review says what the creator turned down.
export function correctionPatch(
  command: StoredCommand,
  optionId: string | undefined,
  review?: CommandReview,
): Partial<StoredCommand> {
  return {
    corrected_option_id: optionId,
    ...(optionId === undefined ? { review } : {}),
    corrections: (command.corrections ?? 0) + 1,
    answer_origin: 'player',
  };
}

// A creator who changes a saved answer (#597) on a Command whose job is not a design conversation. aiur keeps the
// answer it was given, because an answered decision cannot be re-answered, so the job's own ticket hears the change in
// one message and the chat row records the answer that now stands beside aiur's. A later change compares against it.
export async function correctAnswer(
  deps: AppDeps,
  job: ChatJob,
  row: ChatRow,
  command: StoredCommand,
  optionId: string | undefined,
  review?: CommandReview,
): Promise<boolean> {
  const runner = job.work ? deps.registry.workRunner : null;
  const client = runner || !job.aiur ? null : await deps.registry.aiurClientFor?.(job.aiur.daemonSlug);
  if (!runner && !client) return false;
  const label = (id: string | undefined) =>
    id === undefined ? 'none of the options' : `"${command.options.find((option) => option.id === id)?.label ?? id}"`;
  const commandId = command.command_id ?? row.id;
  const said = optionId === undefined && review ? reviewMessage(command.options, review) : '';
  // Numbered, so changing back and forth sends each change once and a retry of the same change sends nothing new.
  const patch = correctionPatch(command, optionId, review);
  const text = `The creator changed their answer to "${command.question}": ${label(optionId)} now stands instead of ${label(standingOption(command))}. Follow the new answer.${said && `\n${said}`}`;
  const key = `ogm:correction:${commandId}:${command.version ?? 1}:${patch.corrections}`;
  // App-filed work hears the change on its ticket through the work runner (#3432); aiur work through its daemon.
  if (runner && job.work) await runner.message(job.work, text, key);
  else await client!.message(job.aiur!.ticket, text, key);
  updateCommand(deps.sqlite, row.id, patch);
  getChatRuntime(deps).hub.publish(job.jobId);
  return true;
}

// Whether a Command's answer can reach the job's worker. With aiur off, app-filed work has no daemon, so only a changed
// answer (which goes to the ticket through the work runner) is linked; a new answer needs aiur's Decision API (#3432).
export const linkedFor = (job: ChatJob, command: StoredCommand) =>
  isAppOwned(command) || job.aiur !== null || (job.work !== undefined && command.status === 'answered');
