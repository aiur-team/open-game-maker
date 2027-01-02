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
import { CARD_INBOX, inboxHidden } from '../commands/dismissals.js';
import { reviewProblem } from '../reviews/review-answer.js';
import { answerKey, answerText, cardCommand, cardOptions, type Card } from './card.js';
import { cardMedia, cardsDir, readCards } from './scan.js';

export type CardCommand = GameCommand & { source: 'core'; daemon: 'core'; repo: string };

type CardState = 'open' | 'answered' | 'dismissed';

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

/** The recent cards on disk for this instance's repositories, each with what the creator already did with it. */
async function diskCards(deps: AppDeps, dir: string): Promise<{ card: Card; state: CardState }[]> {
  const known = knownRepos(deps);
  const events = createWorkEventLog(deps.db);
  const stateOf = (card: Card): CardState =>
    inboxHidden(deps.db, CARD_INBOX, card.id, 1)
      ? 'dismissed'
      : events.find(refOf(card), 'message.posted', answerKey(card.id))
        ? 'answered'
        : 'open';
  return (await readCards(dir))
    .filter((card) => known.has(card.file.repo.toLowerCase()))
    .map((card) => ({ card, state: stateOf(card) }));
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
 * The relay's review cards (`card.json` rounds and worker questions) as core Commands, so the
 * Tasks and Reviews screens show them without aiur (#3441): recent, not yet answered or dismissed in the app, on an open ticket.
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
    const waiting = (await diskCards(deps, dir)).filter(({ state }) => state === 'open').map(({ card }) => card);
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
        const command = cardCommand(card, (await cardMedia(deps, dir, card, sign)).shown, deps.config.appOrigin);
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
 * its answer, `dismissed` once the creator declined to answer. Undefined for anything else (an aiur Command, or a card whose ticket closed), and when the cards cannot
 * be read, so aiur's own answers never depend on the cards folder.
 */
export async function findCard(deps: AppDeps, id: string): Promise<{ card: Card; state: CardState } | undefined> {
  const dir = cardsDir();
  if (!dir || !deps.registry.workRunner) return undefined;
  try {
    const match = (await diskCards(deps, dir)).find(({ card }) => card.id === id);
    if (!match) return undefined;
    if (match.state !== 'open') return match;
    return (await openOf(deps, [match.card])).cards.length ? match : undefined;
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
 * repeated send (a double tap, a lost reply) never posts twice, and another answer after the first is refused: several
 * people may answer (#4915), and only the first one counts.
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
  const text = answerText(card, body.option_id, body.review);
  const key = answerKey(card.id);
  const counted = () => createWorkEventLog(deps.db).find(refOf(card), 'message.posted', key)?.detail.text;
  if (counted() === undefined) await tell(deps, card, text, key);
  // Read again: the runner keeps the first of two answers that came at the same moment.
  const kept = counted();
  if (typeof kept === 'string' && kept !== text) throw new HttpError(409, 'command_answer_conflict');
  return c.json({ delivered: true });
}

async function tell(deps: AppDeps, card: Card, text: string, key: string): Promise<void> {
  try {
    await deps.registry.workRunner!.message(refOf(card), text, key);
  } catch (error) {
    deps.log({ event: 'review_card_delivery_failed', card: card.id, error: (error as Error).name });
    throw new HttpError(503, 'daemon_unavailable');
  }
}

/** The app found an option without its picture: tell the worker once, unless the copy is only still running. */
export async function askForCardMedia(deps: AppDeps, card: Card): Promise<void> {
  const { failed } = await cardMedia(deps, cardsDir()!, card, async (hash) => hash);
  if (!failed) throw new HttpError(409, 'media_present');
  await tell(
    deps,
    card,
    `Review card "${card.file.title}" (${card.folder}) names a picture or clip that cannot be read. Stage it again with every file in its folder.`,
    `review-media-${card.id}`,
  );
}
