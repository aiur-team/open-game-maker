import { expect, it } from 'vitest';

type Board = { cols: number; rows: number; cells: string; engine: unknown };
type Bot = {
  harmlessTarget(board: Board): { orientation: number; column: number } | null;
  pairsTarget(board: Board, goal?: number): { orientation: number; column: number } | null;
  settle(stacks: number[][]): { stacks: number[][]; chain: number };
  stacksOf(board: Board): number[][];
};
const bot = (await import(
  new URL('../../../skills/gm-qa/journeys/two-accounts/pairs-bot.mjs', import.meta.url).href
)) as Bot;

/** Rows as a player sees them, top first. The game's cells start at the bottom row, under two hidden ones. */
function board(rows: string[], pair: [number, number], next: [number, number], incoming: unknown[] = []): Board {
  const all = [...Array<string>(14 - rows.length).fill('000000'), ...rows];
  const engine = { pair: { pivot: { column: 2, row: 12 }, orientation: 0, colours: pair }, next, incoming };
  return { cols: 6, rows: 14, cells: all.toReversed().join(''), engine };
}

/** The chain that playing the bot's choice sets off. */
function chainOf(view: Board, colours: [number, number], goal?: number, target = bot.pairsTarget(view, goal)!): number {
  const child = target.column + [0, 1, 0, -1][target.orientation]!;
  const stacks = bot.stacksOf(view);
  const [pivot, other] = colours;
  if (target.orientation === 2) stacks[child]!.push(other);
  stacks[target.column]!.push(pivot);
  if (target.orientation !== 2) stacks[child]!.push(other);
  return bot.settle(stacks).chain;
}

it('pops groups of four with the garbage beside them, and follows the chain that the fall sets off', () => {
  /* The 1s pop with the 7 on their left. The 2s then meet and pop. */
  const stacks = [[7], [1, 1, 1, 1, 2], [2, 2, 2], [], [], [3]];
  expect(bot.settle(stacks)).toEqual({ stacks: [[], [], [], [], [], [3]], chain: 2 });
});

/* One more 1 pops the left column, which drops the 2 onto the other three. */
const loaded = ['200000', '100000', '100000', '122200'];

it('fires a chain that is long enough and keeps building when it is not', () => {
  expect(chainOf(board(loaded, [1, 3], [4, 4]), [1, 3], 2)).toBe(2);
  expect(chainOf(board(loaded, [1, 3], [4, 4]), [1, 3], 4)).toBe(0);
});

it('fires what it has when garbage is on its way or the board is nearly full', () => {
  const attack = [{ from: 1, strength: 12 }];
  expect(chainOf(board(loaded, [1, 3], [4, 4], attack), [1, 3], 4)).toBe(2);
  const tall = ['010000', '020000', '030000', '040000', '010000', '020000', '030000', '140000', '110000'];
  expect(chainOf(board(tall, [1, 3], [2, 4]), [1, 3])).toBeGreaterThan(0);
});

/* An answer cancels the attack, and then the online check waits for a landing that never comes. */
it('sets off no chain when the check needs an attack to land, even on a board where it would otherwise fire', () => {
  const tall = ['200000', '100000', '100000', '122200', '344556', '455663', '566334', '633445', '344556'];
  const view = board(tall, [1, 3], [4, 4], [{ from: 1, strength: 12 }]);
  expect(chainOf(view, [1, 3], 9)).toBeGreaterThan(1);
  expect(chainOf(view, [1, 3], undefined, bot.harmlessTarget(view)!)).toBeLessThan(2);
});

it('ignores a board that is not Blobs', () => {
  expect(bot.pairsTarget({ cols: 10, rows: 20, cells: 'bad', engine: {} })).toBeNull();
});
