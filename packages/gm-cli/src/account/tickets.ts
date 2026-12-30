import { CommandError, UsageError, type FlagSpec, type GmContext } from '../command.js';
import { errorOf, requireCredential, userRequest, type Answer } from './client.js';
import { plain, whoIs } from './sign-in.js';

export type OpenWork = {
  gameId: string;
  gameTitle: string;
  number: string;
  ticket: string | null;
  title: string;
  state: string;
  percent: number;
};

export const GAME_FLAG: FlagSpec = {
  game: { type: 'string', help: 'the game, by its short name; needed when two games have the number' },
};

/** What an answer of the app means for the agent, where its code alone does not say what to do. */
const SAYS: Record<string, string> = {
  ticket_taken: 'somebody else works on this ticket; gm work list shows the others',
  ticket_held: 'this ticket is on hold or blocked; pick another one',
  ticket_closed: 'this ticket is closed',
  ticket_not_claimed: 'you do not have this ticket (any more): gm work claim takes it',
  ticket_not_found: 'this game has no such ticket',
  claims_unavailable: 'this app hands out its tickets itself, so none can be claimed',
  not_found: 'the app at this address does not serve this; ask the person for the address of the studio',
  forbidden: 'your user may not do this; it needs the right to edit the game',
  source_busy: 'the app is handing out other sources; try again in a minute',
  source_too_large: 'the source of this game is too large to open from outside',
  source_unavailable: 'the app cannot reach the source of the game now; try again later',
  change_unavailable: 'the app cannot reach the source of the game now; try again later',
  change_not_found: 'this game has no such change',
  change_too_large: 'the change is too large for one; hand it in as several',
  pictures_incomplete: 'give every option a picture, or none',
};

/** The body of a good answer; any other is one sentence. */
export function good<T>(answer: Answer): T {
  if (answer.status >= 200 && answer.status < 300) return answer.body as T;
  const error = errorOf(answer);
  throw new CommandError(
    (error && Object.hasOwn(SAYS, error) && SAYS[error]) || `the app answered ${answer.status} ${plain(error ?? '')}`,
  );
}

/** Text of other people for a terminal, line by line. */
export const lines = (text: string) => text.split(/\r?\n/u).map(plain);

export const openWork = async (ctx: GmContext) =>
  good<{ work: OpenWork[]; stale: boolean }>(await userRequest(ctx, '/me/open-work'));

export async function gameId(ctx: GmContext, name: string): Promise<string> {
  const { games } = await whoIs(requireCredential(ctx));
  const found = games.find(({ id, slug }) => slug === name || id === name);
  if (!found) throw new UsageError(`you have no game ${plain(name)}`, 'gm whoami');
  return found.id;
}

/** `--game` again, for a command that this one tells the agent to run next. */
export const sameGame = (game: unknown) => (typeof game === 'string' ? ` --game ${game}` : '');

export type Ticket = { number: number; path: string };

/** The ticket that `gm <command> <number>` names, with the address of its routes. */
export async function ticketOf(ctx: GmContext, name: string, args: string[], game: unknown): Promise<Ticket> {
  const number = Number(args[0]?.replace(/^#/u, ''));
  if (args.length !== 1 || !Number.isSafeInteger(number) || number < 1)
    throw new UsageError(`gm ${name} takes the number of a ticket`, `gm help ${name}`);
  const id = typeof game === 'string' ? await gameId(ctx, game) : await onlyGame(ctx, name, number);
  return { number, path: `/games/${encodeURIComponent(id)}/tickets/${number}` };
}

async function onlyGame(ctx: GmContext, name: string, number: number): Promise<string> {
  const { work } = await openWork(ctx);
  const games = new Set(work.filter(({ ticket }) => ticket === String(number)).map((row) => row.gameId));
  games.delete('core');
  const [only, another] = games;
  if (!only) throw new UsageError(`no open ticket #${number} in your games`, `gm ${name} ${number} --game <game>`);
  if (another) throw new UsageError(`two games have a ticket #${number}`, `gm ${name} ${number} --game <game>`);
  return only;
}
