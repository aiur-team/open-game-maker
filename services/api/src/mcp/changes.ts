import { AgreedScope, GamePlan, ScopeChoices } from '@ogm/contracts';
import { z } from 'zod';

import { isCreatorEditRound } from '../review-rounds/promotion-store.js';
import { at, Game, game, Ticket, Word, type Change, type Check, type Tool } from './tools.js';

/** The names that the routes of both chats take. */
const Key = z
  .string()
  .regex(/^[A-Za-z0-9-]{1,100}$/u)
  .describe(
    'A new name of your own for this message, such as a UUID. If no answer came, the same name with the same text ' +
      'never sends it twice',
  );
const text = (longest: number) => z.string().max(longest).regex(/\S/u, 'Write something');

const change = <S extends z.ZodObject>(
  description: string,
  input: S,
  path: (args: z.output<S>) => string,
  body: (args: z.output<S>) => object | undefined,
  hints: Pick<Change, 'destructive' | 'idempotent' | 'method'>,
  first?: (args: z.output<S>) => Check | undefined,
): Tool => ({
  description: `${description} Ask the person you act for first.`,
  input,
  path,
  change: { ...hints, body, ...(first ? { first } : {}) },
});

const Rounds = z.object({ rounds: z.array(z.object({ id: z.string(), track: z.string(), ticket: z.string() })) });
/** Approving the review of an edit that a person asked for merges it and publishes it (promotion-store.ts). */
const publishing = (gameId: string, review: string): Check => ({
  path: `${game(gameId)}/review-rounds`,
  refuse: (answer) => {
    const round = Rounds.parse(answer).rounds.find(({ id }) => id === review);
    if (round && !isCreatorEditRound(round)) return undefined;
    const go = ' Ask the person. Only if they want that, call again with "publishes": true. Nothing was changed.';
    return round
      ? `Approving this review merges the change into the game and gives it to players: it publishes a new version.${go}`
      : `This review is not in list_reviews, so approving it may publish a new version to players.${go}`;
  },
});

/**
 * The tools that change something (#4787). Each is one request to a route that agent-table.ts opens to agents, with a
 * body made of the checked arguments alone; answer_review may read the review before it. Nothing here repeats a
 * request, deletes, or decides who has access.
 */
export const changes: Readonly<Record<string, Tool>> = {
  change_game: change(
    'Changes the title of a game, the maker named on its card, or its demo mark; give only what should change. ' +
      'Everyone who sees the game sees it at once. A new title also gives the game a new address, unless keepAddress ' +
      'is true. Read the present values with get_game. Nothing refuses a change that someone else made meanwhile.',
    z.strictObject({
      game: Game,
      title: z.string().trim().min(1).max(120).optional(),
      creatorName: z.string().trim().min(1).max(40).nullable().optional().describe("null for the owner's own name"),
      demo: z.boolean().optional().describe('Whether the game is marked as a demo'),
      keepAddress: z.boolean().optional(),
    }),
    (args) => game(args.game),
    (args) => ({
      title: args.title,
      creatorName: args.creatorName,
      demo: args.demo,
      preserveSlug: args.keepAddress,
    }),
    { method: 'PATCH', destructive: true, idempotent: true },
  ),
  write_game_chat: change(
    "Writes to the agent of a game, in this person's own chat, and gives its answer, which can take a minute. This is " +
      'how to ask for a change to the game: the agent may file a ticket, or start or stop work, which counts against ' +
      "this person's limits. The message stands there as this person's own. If no answer came, look in read_game_chat.",
    z.strictObject({ game: Game, text: text(16_000), key: Key }),
    (args) => `${game(args.game)}/conversation/messages?branch=main`,
    (args) => ({ requestId: args.key, message: args.text }),
    { destructive: true, idempotent: true },
  ),
  write_ticket_message: change(
    "Writes a message on a ticket, for whoever works on it. Everyone who may edit the game can read it, as this person's own.",
    z.strictObject({ game: Game, ticket: Ticket, text: text(10_000), key: Key }),
    (args) => `${game(args.game)}/tickets/${at(args.ticket)}/conversation`,
    (args) => ({ id: args.key, text: args.text }),
    { destructive: false, idempotent: true },
  ),
  answer_review: change(
    "Gives this person's own decision on a review from list_reviews; never decide it yourself. Whoever made the work " +
      'goes on from it, and it cannot be taken back. Approving an edit that was asked for in the app (its track is ' +
      '`creator-edit-` and its ticket) merges it and publishes it to all players, so that needs `publishes`: true. ' +
      'The app refuses a second answer. An approval with a note can count as needs_work, so leave the note out to ' +
      'approve as it is.',
    z
      .strictObject({
        game: Game,
        review: Word.describe('The `id` of an entry in list_reviews'),
        verdict: z.enum(['approved', 'needs_work']),
        note: z.string().max(3900).optional().describe('What should change, in the words of the person'),
        reReview: z
          .boolean()
          .optional()
          .describe('Only with needs_work: whether the person wants to see it again after the change'),
        publishes: z
          .boolean()
          .optional()
          .describe('True when the person knows that approving publishes to players, and wants it'),
      })
      .refine(({ verdict, reReview }) => verdict !== 'approved' || reReview !== true, {
        path: ['reReview'],
        message: 'The app would take this as needs_work: say that, or leave reReview out to approve',
      }),
    (args) => `${game(args.game)}/review-rounds/${at(args.review)}/answer`,
    (args) => ({ verdict: args.verdict, note: args.note, reReview: args.reReview }),
    { destructive: true, idempotent: true },
    (args) => (args.verdict === 'approved' && !args.publishes ? publishing(args.game, args.review) : undefined),
  ),
  submit_new_game_plan: change(
    'Hands in the agreed plan of a new game. The app refuses it when this person has no new games left this week. ' +
      'Nobody else sees it, and no game exists yet: go on with create_game. Each call hands in another plan; if no ' +
      'answer came, ask the person before you send it again.',
    z.strictObject({
      choices: ScopeChoices.omit({ fonts: true, assetPreferences: true }),
      plan: AgreedScope.omit({ session_id: true, revision: true }),
    }),
    () => '/api/v1/game-drafts',
    (args) => args,
    { destructive: false, idempotent: false },
  ),
  create_game: change(
    'Makes the game of a plan from submit_new_game_plan, with a private place for its code. Only its owner and those ' +
      'who run the app see it. The same plan never makes a second game. Go on with start_new_game.',
    z.strictObject({
      title: z.string().trim().min(1).max(120),
      draft: z.string().min(1).max(100).describe('`draftId` of the answer of submit_new_game_plan'),
      revision: z.number().int().positive().describe('The revision of the plan the person agreed to; the first is 1'),
    }),
    () => '/api/v1/games',
    (args) => ({
      title: args.title,
      repoVisibility: 'private',
      draftId: args.draft,
      draftRevision: args.revision,
    }),
    { destructive: false, idempotent: true },
  ),
  start_new_game: change(
    'Files the tickets of the plan of a new game, after create_game, or goes on where making the game stopped. It ' +
      "uses up one of this person's new games of the week. The " +
      "tickets of a plan from submit_new_game_plan are this person's: nobody from the studio starts one. A game that " +
      "was planned in the app itself is built by the studio, within this person's limits.",
    z.strictObject({ game: Game }),
    (args) => `${game(args.game)}/resume`,
    () => undefined,
    { destructive: false, idempotent: true },
  ),
  submit_plan: change(
    'Hands in a plan for more work on a game that exists. A step with an `issue` has its ticket already, so it has no ' +
      'title, skills or criteria of its own. The other steps become tickets that everyone who may edit the game ' +
      "sees; they are this person's, and nobody from the studio starts one. The same plan again changes nothing; a " +
      'changed one is another plan.',
    z.strictObject({ game: Game, plan: GamePlan }),
    (args) => `${game(args.game)}/plan`,
    (args) => args.plan,
    { destructive: false, idempotent: true },
  ),
  publish_game: change(
    'Publishes a build: players get it instead of the version they have now, with its notes. First call ' +
      'preview_publish, show the person what changes, and give the `rev` and `liveReleaseId` of that answer: the app ' +
      'refuses when either has moved on since. If the answer is `checking`, the app publishes by itself once its checks pass. A build ' +
      'uploaded with gm is not published here but with `gm publish <slug> --build <id>`.',
    z.strictObject({
      game: Game,
      build: z.string().min(1).max(200).describe('The id of a build, from list_builds'),
      rev: z.number().int().min(0).describe('`rev` of preview_publish'),
      liveReleaseId: z
        .string()
        .min(1)
        .max(200)
        .nullable()
        .describe('`liveReleaseId` of preview_publish, also when null'),
    }),
    (args) => `${game(args.game)}/publish`,
    (args) => ({ buildId: args.build, rev: args.rev, liveReleaseId: args.liveReleaseId }),
    { destructive: true, idempotent: true },
  ),
  roll_back_game: change(
    'Gives players an older version of a game again, as a new version. It also puts the code on main back to ' +
      'that version, so merged work that came later has to be brought back. First call preview_rollback, and tell the person ' +
      'how many saved games will not load in it. The app does not check whether another version went live meanwhile, so ' +
      'read get_live_version just before. Each call makes another version.',
    z.strictObject({ game: Game, version: Word.describe('The `id` of a version in list_versions') }),
    (args) => `${game(args.game)}/rollback`,
    (args) => ({ releaseId: args.version }),
    { destructive: true, idempotent: false },
  ),
};
