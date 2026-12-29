import type { WorkRunner } from '@ogm/contracts';
import type { Db } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { CARD_INBOX, dismissInbox, inboxDismissals, settleInbox, undoInbox } from '../commands/dismissals.js';
import { dismissalDeadline } from '../review-rounds/dismissal-deadline.js';
import { answerKey, type Card } from './card.js';

const DISMISSED =
  'The creator dismissed this request without an answer. Take it as declining to choose: go on with your own recommendation, and do not ask it again.';

/** Takes a card off the creator's list. Its worker hears of it once the time to undo has passed. */
export function dismissCard(deps: AppDeps, card: Card): { id: string; remainingMs: number } {
  const record = dismissInbox(deps.db, CARD_INBOX, [{ id: card.id, version: 1, ticket: String(card.file.ticket) }], {
    repo: card.file.repo.toLowerCase(),
    daemon: 'core',
  });
  if (!record) throw new HttpError(409, 'command_dismissed');
  return { id: record.id, remainingMs: Math.max(0, dismissalDeadline(record.dismissedAt) - Date.now()) };
}

export const undoCardDismissal = (deps: AppDeps, id: string) => undoInbox(deps.db, CARD_INBOX, id);

/**
 * Tells each dismissed card's worker, once, that the creator declined to answer. A closed ticket has no worker left to
 * tell. The message uses the answer's key, so the uncarded-review audit counts the round as handled.
 */
export async function deliverCardDismissals(deps: {
  db: Db;
  runner: Pick<WorkRunner, 'read' | 'message'>;
  log: (entry: Record<string, unknown>) => void;
  now?: () => number;
}): Promise<void> {
  const now = deps.now ?? Date.now;
  for (const record of inboxDismissals(deps.db)) {
    if (record.source !== CARD_INBOX || record.deliveredAt || now() < dismissalDeadline(record.dismissedAt)) continue;
    try {
      for (const { id, ticket } of record.commands) {
        const ref = { repo: record.origin!.repo, issue: Number(ticket) };
        if ((await deps.runner.read(ref)).state !== 'closed')
          await deps.runner.message(ref, `${DISMISSED}\nReview card: ${id}`, answerKey(id));
      }
      settleInbox(deps.db, record, new Date(now()).toISOString());
    } catch (error) {
      deps.log({ event: 'review_card_dismissal_failed', id: record.id, error: (error as Error).name });
    }
  }
}
