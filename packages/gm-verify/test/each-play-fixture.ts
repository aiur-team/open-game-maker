import { InputPlay } from '../app-capture/input-play.js';
import { GameFault, LONGEST_PLAY_MS } from '../app-capture/play-terms.js';
import { clock, fakePlayer, startClock, type Game } from './input-play-fixture.js';

/**
 * What a control does: nothing, something at each press, only after `opens` was pressed in this round, or it leaves play.
 * `hops` is over 0.2 s after the release, as a short jump is. `cools` answers, and takes no press in a third of the time. `covered` is drawn and takes no press; `absent` is drawn on another screen.
 */
export type Does = 'nothing' | 'answers' | 'after' | 'leaves' | 'covered' | 'absent' | 'cools' | 'hops' | Moves;
/** What a control does to the piece that falls, in a game of `pieces`. */
export type Moves = (piece: Piece) => void;
export type Piece = ReturnType<typeof fakePlayer>['world']['piece'];
export type Pad = Record<string, Does>;

/** What else the hand offers: the sets that have a control, and why one cannot be tried. "opens" brings up `boat`. */
export type Extra = Record<string, { sets?: string[]; untried?: string }>;

/** Cells each answer changes: another part of the picture for each control. */
const ANSWER = 60;

/** The game of `input-play-fixture`, with controls that each do something else. "opens" makes the `after` ones answer. */
export function padPlayer(
  seed: number,
  game: Game,
  pad: Pad,
  doesNothing: object = {},
  extra: Extra = {},
  changes = {},
) {
  const player = fakePlayer(seed, game);
  const { grid, state, piece, w } = player.world;
  let openIn = -1;
  const names = Object.keys(pad);
  const uses = { ...game.uses };
  const noise = Array<number>(game.noise?.fields ?? 0).fill(0);
  let heard = 0;
  const press = (name: string) => async (atLeast?: number, before?: () => Promise<void>) => {
    if (pad[name] === 'covered' || pad[name] === 'absent') return false;
    if (pad[name] === 'cools' && clock % 9_000 < 3_000) return false;
    if (uses[name] !== undefined && (uses[name] -= 1) < 0) return false;
    await player.hold(atLeast, before);
    if (clock >= w.roundEnd) return true;
    if (name === 'opens') openIn = w.rounds;
    const does = pad[name]!;
    if (does === 'leaves') w.roundEnd = clock;
    if (does === 'hops') {
      const lands = clock + 200;
      Object.defineProperty(state, name, { get: () => clock < lands, enumerable: true, configurable: true });
    }
    if (typeof does === 'function') {
      if (piece.row >= w.lands) return true;
      does(piece);
    } else if (does !== 'answers' && does !== 'cools' && !(does === 'after' && openIn === w.rounds)) return true;
    const at = names.indexOf(name) * ANSWER;
    for (let cell = at; cell < at + ANSWER; cell += 1) grid[cell] = (grid[cell]! + 90) % 256;
    Object.assign(state, { [name]: (((state as Record<string, unknown>)[name] as number | undefined) ?? 0) + 1 });
    return true;
  };
  const tries = () => names.map((name) => ({ name, press: press(name), ...extra[name] }));
  /* Beside the piece, each one that landed fills a cell of the board, and health falls by itself. */
  const inGame = (sample: unknown) => {
    const board = Array.from({ length: 10 }, (_, cell) => Number(cell < piece.id % 10));
    if (sample && game.noise) {
      const still = (1 - game.noise.share) ** ((clock - heard) / 1_500);
      heard = clock;
      for (const field of noise.keys()) if (Math.random() > still) noise[field]! += 1;
      const fields = Object.fromEntries(noise.map((value, field) => [`f${field}`, value]));
      return { ...sample, state: { ...(sample as { state: object }).state, ...fields } };
    }
    return game.pieces && sample ? { ...sample, state: { piece: { ...piece }, board, hp: state.hp } } : sample;
  };
  const evaluate = async (...[run]: Parameters<typeof player.page.evaluate>) =>
    String(run).includes('__qaControlSets')
      ? [openIn === w.rounds ? 'boat' : 'gameplay']
      : inGame(await (player.page.evaluate as (run: unknown) => unknown)(run));
  const shown = names.filter((name) => pad[name] !== 'absent').map((name) => name.split('.')[0]!);
  const page = { ...player.page, evaluate, locator: () => ({ evaluateAll: async () => shown }) };
  const hand = { ...player.hand, tries, controls: async () => tries() };
  return {
    ...player,
    page,
    hand,
    plan: {
      ...player.plan,
      then: [],
      doesNothing,
      changes,
      actions: { move: 'stick', a: 'button', b: 'button', opens: 'button' },
    },
  };
}

/** What a whole case says: play first, then each control by itself. */
export async function padVerdict(
  seed: number,
  game: Game,
  pad: Pad,
  doesNothing = {},
  longer = 1,
  extra: Extra = {},
  changes = {},
): Promise<string> {
  startClock();
  const play = new InputPlay(
    padPlayer(seed, game, pad, doesNothing, extra, changes) as unknown as ConstructorParameters<typeof InputPlay>[0],
    longer * LONGEST_PLAY_MS,
  );
  return play.each().then(
    (said) => `pass: ${said}`,
    (error: Error) => `${error instanceof GameFault ? 'fail' : 'inconclusive'}: ${error.message}`,
  );
}

/** As the check does: a part without a result is played once more by itself, with twice the time. */
export async function padRepeated(seed: number, game: Game, pad: Pad, changes = {}): Promise<string> {
  const first = await padVerdict(seed, game, pad, {}, 1, {}, changes);
  return first.startsWith('inconclusive') ? padVerdict(seed + 1_000, game, pad, {}, 2, {}, changes) : first;
}
