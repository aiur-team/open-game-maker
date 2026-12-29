import { createWorkEventLog } from '@ogm/builder';
import type { WorkRef } from '@ogm/contracts';
import type { Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { pageConversation, type ConversationEntry } from '../worker-progress/conversation-page.js';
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
 * One page of a card ticket's conversation while aiur is off (#3441): the creator's words the work runner delivered,
 * among the worker's own run history. The caller is the instance owner, who may read that history.
 */
export async function cardConversation(c: Context<ApiBindings>, ref: WorkRef) {
  const deps = c.get('deps');
  const sent = createWorkEventLog(deps.db)
    .list(ref, 'message.posted')
    .map(({ at, detail }): ConversationEntry & { review?: { decisionId: string; version: number } } => {
      const card = /^review-(dec_[0-9a-f]{16})$/u.exec(String(detail.key))?.[1];
      return {
        id: `sent:${String(detail.key)}`,
        at,
        text: String(detail.text ?? ''),
        actor: 'creator',
        ...(card ? { review: { decisionId: card, version: 1 } } : {}),
      };
    });
  const history = await deps.registry.workRunner?.history?.(ref).then(
    (entries) =>
      entries.map(({ id, at, kind, text }) => ({ id: `log:${id}`, at, text, ...(kind === 'step' ? { kind } : {}) })),
    () => undefined,
  );
  return {
    ...pageConversation([...sent, ...(history ?? [])], { before: c.req.query('before'), limit: c.req.query('limit') }),
    workerUnavailable: history === undefined,
  };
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
