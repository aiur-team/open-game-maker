import { createWorkEventLog } from '@ogm/builder';
import type { BlobHash } from '@ogm/blob-store';
import { CommandAnswerBody, type GameCommand, type WorkRef } from '@ogm/contracts';
import { schema } from '@ogm/db';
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
// A ticket read that GitHub has not answered by then leaves its cards out of this read, never stalls the page.
export const cardTiming = { readTimeoutMs: 5_000 };

// A card's repo is a worker's word: answers only ever go to this instance's own repositories.
export function knownRepos(deps: AppDeps): Set<string> {
  const { coreRepo, pcCoreRepo, instanceRepo } = deps.config;
  const repos = new Set(
    [coreRepo, pcCoreRepo, instanceRepo].flatMap((repo) => (repo ? [`${repo.owner}/${repo.name}`.toLowerCase()] : [])),
  );
  for (const game of deps.db
    .select({ owner: schema.games.githubOwner, name: schema.games.githubRepo })
    .from(schema.games)
    .all())
    if (game.owner && game.name) repos.add(`${game.owner}/${game.name}`.toLowerCase());
  return repos;
}

/** The recent cards on disk for this instance's repositories, each with whether the app already answered it. */
async function diskCards(deps: AppDeps, dir: string): Promise<{ card: Card; answered: boolean }[]> {
  const known = knownRepos(deps);
  const events = createWorkEventLog(deps.db);
  return (await readCards(dir))
    .filter((card) => known.has(card.file.repo.toLowerCase()))
    .map((card) => ({ card, answered: !!events.find(refOf(card), 'message.posted', answerKey(card.id)) }));
}

// Which of these cards' tickets are still open: one read per ticket, each bounded by `cardTiming`.
async function openOf(deps: AppDeps, cards: Card[]): Promise<{ cards: Card[]; incomplete: boolean }> {
  const runner = deps.registry.workRunner;
  if (!runner) return { cards: [], incomplete: true };
  let incomplete = false;
  const states = new Map<string, Promise<boolean>>();
  const open = (card: Card) => {
    const key = `${card.file.repo.toLowerCase()}#${card.file.ticket}`;
    let state = states.get(key);
    if (!state) {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('ticket read timed out')), cardTiming.readTimeoutMs);
      });
      state = Promise.race([runner.read(refOf(card)), late])
        .then(
          (facts) => facts.state !== 'closed',
          () => {
            incomplete = true;
            return false;
          },
        )
        .finally(() => clearTimeout(timer));
      states.set(key, state);
    }
    return state;
  };
  const flags = await Promise.all(cards.map(open));
  return { cards: cards.filter((_, index) => flags[index]), incomplete };
}

/**
 * The relay's review cards (`card.json` rounds and worker questions) as core Commands for the instance owner, so the
 * Tasks and Reviews screens show them without aiur (#3441): recent, not yet answered from the app, on an open ticket.
 * Empty when `OGM_REVIEW_CARDS_DIR` is unset. Never throws: anything unreadable is left out and marks the read
 * incomplete.
 */
export async function listCardCommands(
  deps: AppDeps,
  origin?: string,
): Promise<{ commands: CardCommand[]; incomplete: boolean }> {
  const dir = cardsDir();
  if (!dir) return { commands: [], incomplete: false };
  let found: { cards: Card[]; incomplete: boolean };
  try {
    const waiting = (await diskCards(deps, dir)).filter(({ answered }) => !answered).map(({ card }) => card);
    found = await openOf(deps, waiting);
  } catch (error) {
    deps.log({ event: 'review_cards_unavailable', error: (error as Error).name });
    return { commands: [], incomplete: true };
  }
  let incomplete = found.incomplete;
  const sign = (hash: string) => reviewMediaUrl(deps, 'core', hash as BlobHash, origin);
  const commands = await Promise.all(
    found.cards.map(async (card) => {
      try {
        const command = cardCommand(card, await cardMedia(deps, dir, card, sign), deps.config.appOrigin);
        return command
          ? { ...command, source: 'core' as const, daemon: 'core' as const, repo: card.file.repo.toLowerCase() }
          : null;
      } catch {
        incomplete = true;
        return null;
      }
    }),
  );
  return { commands: commands.filter((command) => command !== null), incomplete };
}

/**
 * The card a core answer names, if it is one: `open` while it waits on the creator, `answered` once the app delivered
 * its answer. Undefined for anything else (an aiur Command, or a card whose ticket closed), and when the cards cannot
 * be read, so aiur's own answers never depend on the cards folder.
 */
export async function findCard(
  deps: AppDeps,
  id: string,
): Promise<{ card: Card; state: 'open' | 'answered' } | undefined> {
  const dir = cardsDir();
  if (!dir || !deps.registry.workRunner) return undefined;
  try {
    const match = (await diskCards(deps, dir)).find(({ card }) => card.id === id);
    if (!match) return undefined;
    if (match.answered) return { card: match.card, state: 'answered' };
    return (await openOf(deps, [match.card])).cards.length ? { card: match.card, state: 'open' } : undefined;
  } catch (error) {
    deps.log({ event: 'review_cards_unavailable', error: (error as Error).name });
    return undefined;
  }
}

const Answer = CommandAnswerBody.extend({
  version: z.number().int().positive(),
  change_request: z.boolean().optional(),
});

/**
 * Deliver the creator's answer to an open card's ticket through the work runner: the words stay in OGM behind an
 * opaque `ogm-msg` key and `gm work ingest` resumes the ticket's worker with them. The key is the card's, so a
 * repeated send never posts twice.
 */
export async function answerCard(c: Context<ApiBindings>, card: Card): Promise<Response> {
  const deps = c.get('deps');
  const runner = deps.registry.workRunner;
  if (!runner) throw new HttpError(404, 'command_not_found');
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
