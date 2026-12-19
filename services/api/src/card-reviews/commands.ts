import { createWorkEventLog } from '@ogm/builder';
import type { BlobHash } from '@ogm/blob-store';
import { CommandAnswerBody, type GameCommand, type WorkRef } from '@ogm/contracts';
import type { Context } from 'hono';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { reviewMediaUrl } from '../blobs/review-url.js';
import { reviewProblem } from '../reviews/review-answer.js';
import { answerKey, answerText, cardCommand, cardOptions, type Card } from './card.js';
import { cardMedia, cardsDir, readCards } from './scan.js';

export type CardCommand = GameCommand & { source: 'core'; daemon: 'core'; repo: string };

const refOf = (card: Card): WorkRef => ({ repo: card.file.repo, issue: card.file.ticket });

// Cards still waiting on the creator: not yet answered from the app, on a ticket that is still open.
async function openCards(deps: AppDeps, dir: string): Promise<{ cards: Card[]; incomplete: boolean }> {
  const runner = deps.registry.workRunner;
  if (!runner) return { cards: [], incomplete: true };
  const events = createWorkEventLog(deps.db);
  const unanswered = (await readCards(dir)).filter(
    (card) => !events.find(refOf(card), 'message.posted', answerKey(card.id)),
  );
  let incomplete = false;
  const states = new Map<string, Promise<boolean>>();
  const open = (card: Card) => {
    const key = `${card.file.repo.toLowerCase()}#${card.file.ticket}`;
    let state = states.get(key);
    if (!state) {
      state = runner.read(refOf(card)).then(
        (facts) => facts.state !== 'closed',
        () => {
          incomplete = true;
          return false;
        },
      );
      states.set(key, state);
    }
    return state;
  };
  const flags = await Promise.all(unanswered.map(open));
  return { cards: unanswered.filter((_, index) => flags[index]), incomplete };
}

/**
 * The relay's review cards (`card.json` rounds and worker questions) as core Commands for the instance owner, so the
 * Tasks and Reviews screens show them without aiur (#3441). Empty when `OGM_REVIEW_CARDS_DIR` is unset.
 */
export async function listCardCommands(
  deps: AppDeps,
  origin?: string,
): Promise<{ commands: CardCommand[]; incomplete: boolean }> {
  const dir = cardsDir();
  if (!dir) return { commands: [], incomplete: false };
  let found: { cards: Card[]; incomplete: boolean };
  try {
    found = await openCards(deps, dir);
  } catch (error) {
    deps.log({ event: 'review_cards_unavailable', error: (error as Error).name });
    return { commands: [], incomplete: true };
  }
  const sign = (hash: string) => reviewMediaUrl(deps, 'core', hash as BlobHash, origin);
  const commands = await Promise.all(
    found.cards.map(async (card) => {
      const command = cardCommand(card, await cardMedia(deps, dir, card, sign), deps.config.appOrigin);
      return command
        ? { ...command, source: 'core' as const, daemon: 'core' as const, repo: card.file.repo.toLowerCase() }
        : null;
    }),
  );
  return { commands: commands.filter((command) => command !== null), incomplete: found.incomplete };
}

const Answer = CommandAnswerBody.extend({
  version: z.number().int().positive(),
  change_request: z.boolean().optional(),
});

/**
 * Deliver the creator's answer to a card's ticket through the work runner: the words stay in OGM behind an opaque
 * `ogm-msg` key and `gm work ingest` resumes the ticket's worker with them. One answer per card: a repeat returns the
 * first delivery's receipt and posts nothing.
 */
export async function findOpenCard(deps: AppDeps, id: string): Promise<Card | undefined> {
  const dir = cardsDir();
  if (!dir || !deps.registry.workRunner) return undefined;
  return (await openCards(deps, dir)).cards.find((item) => item.id === id);
}

export async function answerCard(c: Context<ApiBindings>, card: Card): Promise<Response> {
  const deps = c.get('deps');
  const runner = deps.registry.workRunner!;
  const body = await parseBody(c, Answer);
  if (body.advance) throw new HttpError(400, 'command_advance_unsupported');
  if (body.version !== 1) throw new HttpError(404, 'command_not_found');
  const options = cardOptions(card.file);
  if (!options.some((option) => option.id === body.option_id)) throw new HttpError(400, 'command_option_invalid');
  if (body.review) {
    const problem = reviewProblem(options, body.review);
    if (problem) throw new HttpError(400, 'command_review_invalid', problem);
  }
  try {
    await runner.message(refOf(card), answerText(card, body.option_id, body.review), answerKey(card.id));
  } catch (error) {
    deps.log({ event: 'review_card_delivery_failed', card: card.id, error: (error as Error).name });
    throw new HttpError(503, 'daemon_unavailable');
  }
  return c.json({ delivered: true });
}
