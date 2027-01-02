import { afterEach, beforeEach, vi } from 'vitest';
import { InputPlay } from '../app-capture/input-play.js';
import { GameFault, LONGEST_PLAY_MS } from '../app-capture/play-terms.js';

/** A seeded random number in [0, 1). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CELLS = 600;

export type Game = {
  /** Cells one burst of the game's own motion changes, at most. */
  burst: number;
  /** Mean time between bursts; the gaps are uneven. */
  gapMs: number;
  roundMs: number;
  /** How long the next round takes to start. */
  restartMs: number;
  /** Cells the live control changes for good with each press, each time to another picture; 0 for dead controls. */
  answer: number;
  /** How long the rounds after the first last: the way back into play may press the controls, as it fights. */
  laterRoundMs?: number;
  /** How long one picture takes to capture: a slow host takes long. */
  frameMs?: number;
  /** How long the hand looks for a button before it presses: a slow host takes long. */
  findMs?: number;
  /** The app's text box ends each round, as for a name; with `stick`, a press of the stick ends it at once. */
  textBox?: 'round' | 'stick';
  /** So many of the game's own cards open a round under the controls of play, where the way into play missed them (1 round
      in 5); only "b", a button of that way, turns one, and that changes much of the picture. */
  cards?: number;
  /** Cells the end of a round changes in its last 800 ms, as a fade. */
  endFade?: number;
  /** The game reports its state: the live control moves `x`, and `hp` falls by itself. */
  state?: boolean;
  /**
   * The game reports its hero's place too: the stick moves him, does nothing, or he drifts right by himself. A hero who
   * stands still dies. `turns`: he turns to where he is pushed, and never leaves his spot. `held`: so in the first round,
   * as in a talk, and he follows after it.
   * `thrown`: nothing moves him but a blow in the second round. `caught`: his first step of each round ends in a talk. `climbs`: he stands where only the way up is free.
   */
  hero?: 'follows' | 'dead' | 'drifts' | 'turns' | 'held' | 'climbs' | 'thrown' | 'caught';
  browser?: 'webkit';
  /** A piece falls instead, and a new one starts in the middle every few seconds: "a" holds it to the wall, "b" turns it. */
  pieces?: boolean;
  /** The first piece of every round lands then. */
  landsAt?: number;
  /** So many more fields of the state (a pad's game), each of which changes by itself in this share of 1.5 s. */
  noise?: { fields: number; share: number };
  /** How often a control of a pad can be pressed, by its name. */
  uses?: Record<string, number>;
  /** The stick moves the piece one column, but for the last part of its fall. */
  steers?: boolean;
  /** A turn-based game: only "move.left" and "move.right" answer, one square each, so many to a side. */
  squares?: number;
  /** So many cells a step of it changes from the seventh on. */
  later?: number;
  /** How long the app takes to give the game's state, and how much longer its whole recording takes per second of play. */
  stateMs?: number;
  recordingMs?: number;
  /** The look in which this round ends, counted from 0, takes 15 s longer: the machine is busy. */
  slowEnd?: number;
  /** So many random numbers more per new round: another stream of the same game. */
  shift?: number;
};

export let clock = 0;
export const startClock = (): void => void (clock = 0);

/** A game in a virtual clock: its picture moves by itself in bursts, and its rounds end. */
function fakeWorld(seed: number, game: Game) {
  const rand = random(seed);
  const grid = Array.from({ length: CELLS }, () => Math.floor(rand() * 256));
  let nextBurst = 0;
  const w = {
    roundEnd: clock + game.roundMs,
    cards: game.cards ?? 0,
    faded: false,
    lands: 8_000,
    rounds: 0,
    pushes: 0,
  };
  const hero = { x: 0, y: 0, facing: 1 };
  const state = { x: 0, hp: 100, ...(game.hero ? { hero } : {}) };
  const piece = { id: 0, column: 2, turn: 0, row: 0 };
  const scramble = (cells: number) => {
    for (let i = 0; i < cells; i += 1) grid[Math.floor(rand() * CELLS)] = Math.floor(rand() * 256);
  };
  /* Mostly short gaps, now and then a long one: the motion comes in uneven bursts. */
  const gap = () => (rand() < 0.7 ? rand() * game.gapMs : game.gapMs + rand() * game.gapMs * 3);
  const advance = (to: number) => {
    while (nextBurst <= to) {
      /* A card stands still; play moves, and its state lives. */
      if (!w.cards) scramble(Math.floor(rand() * game.burst));
      if (!w.cards && rand() < 0.5) state.hp -= 1;
      nextBurst += gap();
    }
    if (game.hero === 'drifts') hero.x += to - clock;
    piece.row += to - clock;
    /* A piece that lands takes no press for a moment; then the next one starts. */
    if (game.pieces && piece.row >= w.lands + 600) {
      Object.assign(piece, { id: piece.id + 1, column: 2, turn: 0, row: 0 });
      w.lands = 7_000 + rand() * 2_000;
    }
    clock = to;
    if (game.endFade && !w.faded && clock >= w.roundEnd - 800) {
      w.faded = true;
      scramble(game.endFade);
    }
  };
  const firstPiece = (landsAt: number) => {
    Object.assign(piece, { id: 0, column: 2, turn: 0, row: 0 });
    w.lands = landsAt;
  };
  return { w, rand, grid, state, hero, piece, scramble, advance, firstPiece };
}

type Press = (atLeast?: number, before?: () => Promise<void>) => Promise<boolean>;

/** The ways the hero goes; `hold` is the time of the press. */
function heroMoves(
  { w, rand, hero, scramble }: ReturnType<typeof fakeWorld>,
  game: Game,
  hold: (...press: Parameters<Press>) => Promise<void>,
) {
  /* The way of a push is a little longer or shorter each time, as with a hero in a fight. */
  const walk = (by: number) => async (atLeast?: number, before?: () => Promise<void>) => {
    await hold(atLeast, before);
    if (clock >= w.roundEnd) return true;
    w.pushes += 1;
    if (game.hero === 'caught' ? w.pushes === 1 : game.hero === 'thrown' && w.rounds === 1 && w.pushes === 5)
      hero.x += 900;
    if (game.hero === 'follows' || (game.hero === 'held' && w.rounds)) hero.x += by * (20 + Math.floor(rand() * 10));
    else if (game.hero === 'turns' || game.hero === 'held') {
      hero.facing = by;
      scramble(150);
    }
    return true;
  };
  const climb = async (atLeast?: number, before?: () => Promise<void>) => {
    await hold(atLeast, before);
    if (clock < w.roundEnd) hero.y -= 20;
    return true;
  };
  return { walk, climb };
}

type Hold = (atLeast?: number, before?: () => Promise<void>) => Promise<void>;

/** The stick in a game of squares, and in one of falling pieces. */
function gridMoves({ w, piece, scramble }: ReturnType<typeof fakeWorld>, game: Game, hold: Hold) {
  let square = 0;
  let steps = 0;
  const step = (by: number) => async (atLeast?: number, before?: () => Promise<void>) => {
    await hold(atLeast, before);
    if (Math.abs(square + by) <= game.squares!) {
      square += by;
      steps += 1;
      scramble(game.later !== undefined && steps > 6 ? game.later : game.answer);
    }
    return true;
  };
  const shift = (by: number) => async (atLeast?: number, before?: () => Promise<void>) => {
    await hold(atLeast, before);
    if (game.steers && clock < w.roundEnd && piece.row < w.lands)
      piece.column = Math.min(5, Math.max(0, piece.column + by));
    return true;
  };
  return { step, shift };
}

/** The page it runs in, which gives the game's state. */
const fakePage = ({ piece, state }: ReturnType<typeof fakeWorld>, game: Game, wait: (ms: number) => Promise<void>) => ({
  waitForTimeout: wait,
  evaluate: async (ask: unknown) => {
    if (String(ask).includes('ControlSets')) return ['gameplay'];
    if (!game.state || !String(ask).includes('captureReplay')) return void (await wait(30));
    const recording = String(ask).includes('captureState') ? 0 : ((game.recordingMs ?? 0) * clock) / 1_000;
    await wait((game.stateMs ?? 30) + recording);
    return { tick: Math.floor(clock / 16), state: game.pieces ? { ...piece } : structuredClone(state) };
  },
});

/** Somebody who plays it: its controls answer or not. */
export function fakePlayer(seed: number, game: Game) {
  const world = fakeWorld(seed, game);
  const { w, rand, grid, state, piece, scramble, advance, firstPiece } = world;
  const wait = async (ms: number) => advance(clock + ms);
  const inPlay = async () => clock < w.roundEnd;
  const hold = async (atLeast = 0, before?: () => Promise<void>) => {
    await wait(game.findMs ?? 0);
    await before?.();
    await wait(Math.max(atLeast, 200));
  };
  const press = async (atLeast?: number, before?: () => Promise<void>) => {
    await hold(atLeast, before);
    if (game.answer && !game.squares && clock < w.roundEnd && !w.cards) {
      for (let i = 0; i < game.answer; i += 1) grid[i] = (grid[i]! + 90) % 256;
      state.x += 1;
      if (piece.row < w.lands) piece.column = 0;
    }
    return true;
  };
  /* The button of the way into play: it turns the game's own cards, and does nothing in play. */
  const turn = async (atLeast?: number, before?: () => Promise<void>) => {
    await hold(atLeast, before);
    if (w.cards && clock < w.roundEnd) {
      w.cards -= 1;
      scramble(300);
    }
    if (game.answer && game.pieces && piece.row < w.lands) piece.turn = (piece.turn + 1) % 4;
    return true;
  };
  const { walk, climb } = heroMoves(world, game, hold);
  let box = false;
  const endsRound = async (atLeast?: number, before?: () => Promise<void>) => {
    await hold(atLeast, before);
    w.roundEnd = Math.min(w.roundEnd, clock);
    return true;
  };
  const { step, shift } = gridMoves(world, game, hold);
  const nothing = async (atLeast?: number, before?: () => Promise<void>) => (await hold(atLeast, before), true);
  const move = (by: number) =>
    game.squares
      ? step(by)
      : game.pieces
        ? shift(by)
        : game.hero
          ? walk(by)
          : game.textBox === 'stick'
            ? endsRound
            : nothing;
  const tries = () =>
    Object.entries({
      ...{ 'move.left': move(-1), 'move.right': move(1) },
      ...(game.hero === 'climbs' ? { 'move.up': climb } : {}),
      ...{ a: press, b: turn },
    }).map(([name, press]) => ({ name, press }));
  const textBox = async () => Boolean(game.textBox) && clock >= w.roundEnd && !box;
  return {
    world,
    hold,
    item: { id: 'touch-phone-chromium', way: 'touch', browser: game.browser ?? 'chromium', width: 390, height: 844 },
    plan: { then: ['host:b'], keys: [], pad: [] },
    page: fakePage(world, game, wait),
    hand: { tries, closers: () => [], textBox, uncover: async () => (box = await textBox()) },
    titleSet: 'gameplay',
    async watch(ms: number) {
      const grids: number[][] = [];
      const until = clock + ms;
      const late = w.rounds === game.slowEnd && clock < w.roundEnd;
      do {
        if (grids.length) await wait(150);
        await wait(game.frameMs ?? 40);
        grids.push([...grid]);
      } while (clock < until);
      if (late && clock >= w.roundEnd) await wait(15_000);
      return grids;
    },
    inPlay,
    titleBack: async () => !(await inPlay()),
    async again() {
      await wait(game.restartMs);
      box = false;
      for (let draw = 0; draw < (game.shift ?? 0); draw += 1) rand();
      [w.rounds, w.pushes] = [w.rounds + 1, 0];
      w.roundEnd = clock + (game.laterRoundMs ?? game.roundMs);
      if (game.landsAt) firstPiece(game.landsAt);
      [w.cards, w.faded, state.hp] = [game.cards && rand() < 0.2 ? game.cards : 0, false, 100];
    },
    async goOn(there: () => Promise<boolean>) {
      return (await there()) || (await this.again(), there());
    },
    doing: () => undefined,
    away: () => undefined,
  };
}

export async function verdict(seed: number, game: Game, longer = 1): Promise<string> {
  clock = 0;
  const play = new InputPlay(
    fakePlayer(seed, game) as unknown as ConstructorParameters<typeof InputPlay>[0],
    longer * LONGEST_PLAY_MS,
  );
  return play.play().then(
    (moved) => `pass: ${moved}`,
    (error: Error) => `${error instanceof GameFault ? 'fail' : 'inconclusive'}: ${error.message}`,
  );
}

/** As the check does: a part without a result is played once more by itself, with twice the time. */
export async function repeated(seed: number, game: Game): Promise<string> {
  const first = await verdict(seed, game);
  return first.startsWith('inconclusive') ? verdict(seed + 1_000, game, 2) : first;
}

/** Runs the play of each test in the virtual clock, quietly. */
export function inVirtualClock(): void {
  beforeEach(() => {
    clock = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.spyOn(Math, 'random').mockImplementation(random(1));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());
}
