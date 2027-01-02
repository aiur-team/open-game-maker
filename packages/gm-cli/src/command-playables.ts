import { OptionPlayable } from '@ogm/contracts';

import { readCredential } from './account/store.js';
import { whoIs } from './account/sign-in.js';
import { UsageError, type GmContext } from './command.js';
import { strings } from './ledger/provenance.js';
import { AmbiguousGameError, gameDir, hasRootGame } from './outbox.js';

export const GAME_FLAG = {
  game: { type: 'string', help: "slug of the game --playable plays; needed outside a game's own repository" },
} as const;

function inGame(cwd: string, root: string): boolean {
  try {
    return hasRootGame(root) || gameDir(cwd, root) !== root;
  } catch (error) {
    /* Two folders may be the game, so this is a game's repository. */
    if (error instanceof AmbiguousGameError) return true;
    throw error;
  }
}

/**
 * The game that `--game` names (#5035). A request from a game's own job or repository plays that game. Any other
 * belongs to no game, so it has to say which. Where gm is signed in, a game that person does not have is refused here.
 */
export async function playedGame(
  ctx: GmContext,
  flags: Record<string, unknown>,
  root: string,
  jobId: string | null,
): Promise<string | undefined> {
  const game = typeof flags.game === 'string' ? flags.game.trim() : '';
  const plays = strings(flags, 'playable').length > 0;
  if (game && !plays) throw new UsageError('--game needs --playable', 'add --playable <id>=<scenario query>');
  if (!plays) return undefined;
  if (jobId !== null || inGame(ctx.cwd, root)) {
    if (game) throw new UsageError('this request plays its own game', 'leave out --game');
    return undefined;
  }
  if (!game) {
    throw new UsageError("--playable needs --game outside a game's own repository", 'pass --game <slug>');
  }
  const credential = readCredential(ctx);
  if (!credential) {
    ctx.err(`gm is not signed in, so nobody checked that the game "${game}" exists; if not, its choices have no Play`);
    return game;
  }
  const { games } = await whoIs(credential);
  if (!games.some(({ slug }) => slug === game))
    throw new UsageError(
      `there is no game "${game}" at ${credential.app}`,
      'gm whoami lists the games and their slugs',
    );
  return game;
}

type Pair = (raw: string, flag: string) => [string, string];

/** `--playable <id>=<scenario>` with its optional `--seconds` and `--lead-in` per option, and one branch and game for all. */
export function playablePairs(
  flags: Record<string, unknown>,
  ids: readonly string[],
  pair: Pair,
  game?: string,
): Map<string, OptionPlayable> {
  const known = (raw: string, flag: string): [string, string] => {
    const [id, value] = pair(raw, flag);
    if (!ids.includes(id)) throw new UsageError(`${flag} option "${id}" does not exist`, 'use an id from --option');
    return [id, value];
  };
  const scenarios = new Map(strings(flags, 'playable').map((raw) => known(raw, 'playable')));
  if (scenarios.size !== strings(flags, 'playable').length)
    throw new UsageError('an option has more than one --playable', 'pass one --playable per option');
  const seconds = new Map(strings(flags, 'seconds').map((raw) => known(raw, 'seconds')));
  const leadIns = new Map(strings(flags, 'lead-in').map((raw) => known(raw, 'lead-in')));
  for (const id of [...seconds.keys(), ...leadIns.keys()]) {
    if (!scenarios.has(id))
      throw new UsageError(`option "${id}" has no --playable`, `add --playable ${id}=<scenario query>`);
  }
  const branch = typeof flags.branch === 'string' ? flags.branch.trim() : undefined;
  const playables = new Map<string, OptionPlayable>();
  for (const [id, scenario] of scenarios) {
    const parsed = OptionPlayable.safeParse({
      scenario,
      ...(seconds.has(id) ? { seconds: Number(seconds.get(id)) } : {}),
      ...(leadIns.has(id) ? { lead_in: leadIns.get(id) } : {}),
      ...(branch ? { branch } : {}),
      ...(game ? { game } : {}),
    });
    if (!parsed.success)
      throw new UsageError(
        `playable "${id}" is invalid: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
        'gm help command request',
      );
    playables.set(id, parsed.data);
  }
  return playables;
}
