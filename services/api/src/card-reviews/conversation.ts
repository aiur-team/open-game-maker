import { createWorkEventLog } from '@ogm/builder';
import type { WorkRef } from '@ogm/contracts';
import type { Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { knownRepos } from './commands.js';
import { cardsDir, readCards } from './scan.js';

const Message = z.object({ text: z.string().trim().min(1).max(10000), id: z.string().regex(/^[a-zA-Z0-9-]{1,100}$/) });

/**
 * The ticket behind a review card on disk, for a core ticket number the Reviews screen opens. The browser sends only
 * the number, so a number with cards in two known repos is left to the existing handler rather than guessed: a guess
 * would show one ticket's words under another and send the creator's message to the wrong issue.
 */
export async function cardTicket(deps: AppDeps, ticket: string): Promise<WorkRef | undefined> {
  const dir = cardsDir();
  if (!dir || !/^[1-9]\d{0,18}$/u.test(ticket)) return undefined;
  const known = knownRepos(deps);
  const repos = new Map(
    (await readCards(dir).catch(() => []))
      .filter((card) => String(card.file.ticket) === ticket && known.has(card.file.repo.toLowerCase()))
      .map((card) => [card.file.repo.toLowerCase(), card.file.repo]),
  );
  return repos.size === 1 ? { repo: [...repos.values()][0]!, issue: Number(ticket) } : undefined;
}

/**
 * A card ticket's conversation while aiur is off (#3441): the creator's words the work runner delivered. The worker's
 * replies live on GitHub, which this does not read, so worker updates are marked unavailable.
 */
export function cardConversation(deps: AppDeps, ref: WorkRef) {
  const messages = createWorkEventLog(deps.db)
    .list(ref, 'message.posted')
    .map(({ detail }) => ({ text: String(detail.text ?? ''), actor: 'creator' as const }));
  return { messages, workerUnavailable: true };
}

/** A creator message to a card ticket's worker through the work runner; the browser's message id keys the write. */
export async function postCardMessage(c: Context<ApiBindings>, ref: WorkRef): Promise<Response> {
  const deps = c.get('deps');
  const runner = deps.registry.workRunner;
  if (!runner) throw new HttpError(503, 'daemon_unavailable');
  const body = await parseBody(c, Message);
  const key = `chat-${body.id}`;
  // The runner keeps the first text for a key; other words under a used id would be dropped while reporting sent.
  const sent = createWorkEventLog(deps.db).find(ref, 'message.posted', key);
  if (sent && String(sent.detail.text ?? '') !== body.text) throw new HttpError(409, 'message_id_conflict');
  try {
    await runner.message(ref, body.text, key);
  } catch (error) {
    deps.log({ event: 'review_card_message_failed', ticket: ref.issue, error: (error as Error).name });
    throw new HttpError(503, 'daemon_unavailable');
  }
  return c.json({ status: 'sent' });
}
