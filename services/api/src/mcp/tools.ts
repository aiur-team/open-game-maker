import { CATALOG_KINDS } from '@ogm/asset-cards';
import { z } from 'zod';

export const at = (value: string | number) => encodeURIComponent(value);
export const game = (id: string) => `/api/v1/games/${at(id)}`;
const asset = (id: string) => `/api/catalog/assets/${at(id)}`;

export const Game = z
  .string()
  .regex(/^[\w-]{1,100}$/u)
  .describe('The id of a game, from whoami or list_games');
export const Ticket = z
  .union([z.number().int().min(1), z.string().regex(/^[1-9]\d{0,9}$/u)])
  .describe('The `ticket` of an entry in list_open_tickets or list_closed_tickets, not its `number`');
/** What an address can carry: no half of a character, and not `.` or `..`, which encoding leaves as they are. */
export const Word = z
  .string()
  .max(500)
  .refine((value) => !/^\.*$|\p{Cs}/u.test(value), 'Not a valid value');
const Asset = Word.describe('The id of an asset, from search_assets');

const ofGame = z.strictObject({ game: Game });
const ofAsset = z.strictObject({ asset: Asset });
const nothing = z.strictObject({});

/** What to read first, and what in the answer speaks against the change: the words that the client gets instead. */
export type Check = { path: string; refuse: (answer: unknown) => string | undefined };
/** What a tool that changes something adds: how it asks, and the hints that MCP has for it. */
export type Change = {
  /** POST, unless it says otherwise. */
  method?: 'PATCH';
  /** The body, made of the arguments that `input` let through. */
  body: (args: never) => object | undefined;
  /** A look at what the change would do, when that depends on more than the arguments. */
  first?: (args: never) => Check | undefined;
  /** It can replace or end something, rather than only add. */
  destructive: boolean;
  /** The same call again changes nothing more. */
  idempotent: boolean;
};
export type Tool = {
  description: string;
  input: z.ZodObject;
  /** The address in the app's API that answers, for arguments that `input` let through. */
  path: (args: never) => string;
  /** The answer is a picture, not JSON. */
  picture?: true;
  /** Left out, the tool is a GET and changes nothing. */
  change?: Change;
};

const tool = <S extends z.ZodObject>(
  description: string,
  input: S,
  path: (args: z.output<S>) => string,
  more: Pick<Tool, 'picture'> = {},
): Tool => ({ description, input, path, ...more });

/**
 * The tools of the MCP server that read (#4787); changes.ts has the others. Each is one GET of a route that
 * agent-table.ts opens to agents, so that route alone decides what the caller sees.
 */
export const tools: Readonly<Record<string, Tool>> = {
  whoami: tool(
    'Who you act for: their name and role, when this sign-in ends, and each of their games with what you may do there.',
    nothing,
    () => '/api/v1/me/agent',
  ),
  list_games: tool(
    'Every game this person can see, with its state, whether it is live, and its numbers of players. whoami is shorter.',
    nothing,
    () => '/api/v1/games',
  ),
  get_game: tool('One game: title, description, state, who sees it, and what you may do.', ofGame, (args) =>
    game(args.game),
  ),
  get_live_version: tool(
    'The version of a game that players get now, with its notes and its address.',
    ofGame,
    (args) => `${game(args.game)}/published`,
  ),
  list_versions: tool(
    'The published versions of a game, and which one players have. Needs the right to edit the game.',
    ofGame,
    (args) => `${game(args.game)}/releases`,
  ),
  list_builds: tool(
    'The builds of a game, published or not. Needs the right to edit the game.',
    ofGame,
    (args) => `${game(args.game)}/builds`,
  ),
  get_game_settings: tool(
    "A game's settings and placed things, as the editor shows them on the main branch. Can be long.",
    ofGame,
    (args) => `${game(args.game)}/branches/main/design`,
  ),
  preview_publish: tool(
    'What publishing a build would bring players: the new version and its notes, with the `rev` and `liveReleaseId` ' +
      'that publish_game needs. Changes nothing. Needs the right to publish the game. A build uploaded with gm answers ' +
      'not_tested here: it is published with `gm publish <slug> --build <id>`.',
    z.strictObject({ game: Game, build: Word.describe('The id of a build, from list_builds') }),
    (args) => `${game(args.game)}/publish-preview?buildId=${at(args.build)}`,
  ),
  preview_rollback: tool(
    'How many saved games would no longer load after going back to an older version; null when nobody can say. ' +
      'Changes nothing. Needs the right to publish the game.',
    z.strictObject({ game: Game, version: Word.describe('The `id` of a version in list_versions') }),
    (args) => `${game(args.game)}/rollback-preview?releaseId=${at(args.version)}`,
  ),
  list_open_tickets: tool(
    'The open tickets of all games this person may edit, with their state and progress. ' +
      'Use the `ticket` field of an entry, not `number`, with the other tools. `core` is the app itself, not a game.',
    nothing,
    () => '/api/v1/me/open-work',
  ),
  list_closed_tickets: tool(
    'The closed tickets of one game. Use the `ticket` field of an entry, not `number`, with the other tools; `core` is ' +
      'the app itself, not a game. Needs the right to edit the game.',
    ofGame,
    (args) => `${game(args.game)}/tickets/completed`,
  ),
  get_ticket: tool(
    'One ticket: its title, state and pull request and, for planned work, its scope and acceptance criteria. Needs the right to edit the game.',
    z.strictObject({ game: Game, ticket: Ticket }),
    (args) => `${game(args.game)}/tickets/${at(args.ticket)}/detail`,
  ),
  read_ticket_chat: tool(
    'The newest messages of a ticket. Needs the right to edit the game.',
    z.strictObject({
      game: Game,
      ticket: Ticket,
      before: Word.optional().describe('For older messages: `older` of the last answer'),
    }),
    (args) =>
      `${game(args.game)}/tickets/${at(args.ticket)}/conversation${args.before ? `?before=${at(args.before)}` : ''}`,
  ),
  read_game_chat: tool(
    "This person's own chat with the agent of a game, oldest first, 50 at a time. Needs the right to edit the game.",
    z.strictObject({
      game: Game,
      after: z.number().int().min(0).optional().describe('For newer messages: `nextAfter` of the last answer'),
    }),
    (args) =>
      `${game(args.game)}/conversation/messages?branch=main${args.after === undefined ? '' : `&after=${args.after}`}`,
  ),
  search_assets: tool(
    'Searches the asset library: models, sprites, sounds, fonts and more. For people who make games.',
    z.strictObject({
      words: z.string().min(1).max(200).describe('What to look for, such as "wooden chest"'),
      kind: z.enum(CATALOG_KINDS).optional(),
      limit: z.number().int().min(1).max(100).default(20),
      cursor: z.string().min(1).max(500).optional().describe('For the next page: `nextCursor` of the last answer'),
    }),
    ({ words, kind, limit, cursor }) => {
      const query = new URLSearchParams({ q: words, limit: String(limit), view: 'tile' });
      if (kind) query.set('kind', kind);
      if (cursor) query.set('cursor', cursor);
      return `/api/catalog/assets?${query}`;
    },
  ),
  get_asset: tool('One asset of the library: what it is, its pack and its licence.', ofAsset, (args) =>
    asset(args.asset),
  ),
  preview_asset: tool(
    'The preview picture of an asset. A sound has none.',
    ofAsset,
    (args) => `${asset(args.asset)}/media/thumb`,
    { picture: true },
  ),
  get_asset_files: tool(
    'The files of an asset with their addresses, and its entry for assets.lock.json. A file without an address may not ' +
      'leave the studio.',
    ofAsset,
    (args) => `${asset(args.asset)}/lock`,
  ),
  list_reviews: tool(
    'The reviews of one game that wait for an answer from a person. Needs the right to edit the game.',
    ofGame,
    (args) => `${game(args.game)}/review-rounds`,
  ),
  list_tasks: tool(
    'Everything in all games that waits for an answer. Only for those who run this app; others use list_reviews.',
    nothing,
    () => '/api/v1/me/tasks',
  ),
};
