import type { Page } from 'playwright';
import { heroPlace, playerPlace, reportsHero, StickFollow } from '../src/qa/stick-follow';
import { StickSteers } from '../src/qa/stick-steers';
import type { GameState } from './game-state';
import { MOVES, type InputHand, type Try } from './input-hands';
import { NothingMoved } from './play-terms';

/** So many pushes in a row the hero has to follow. */
const FOLLOWED = 10;
/** So many pushes over so many lives, of which he followed at most half to one side, say that the stick is dead. */
const DEAD_PUSHES = 16;
const DEAD_LIVES = 4;
/** So many fresh rounds in a row in which he stays on one spot whichever way he is pushed say so too: no wall or talk does. */
const STILL_ROUNDS = 3;
/** In all of them he may jump this often: one who is knocked out as he stands there comes back somewhere else. */
const JUMPS = 1;
/** Lives, and pushes in one, after which the stick is left to the other proofs. */
const MOST_LIVES = 12;
const PUSHES = 17;
/** The quick pushes get this long; a host too slow for a pick and a proof in it leaves the time to the other proofs. */
const STEER_MS = 45_000;
const STEER_PUSHES = 40;
/** So many pushes may find no play or no state. */
const MOST_LOST = 4;
/** How long a push lasts: some lives have time for no more than a few. */
const PUSH_MS = 250;
/** Uneven pauses, so that nothing that goes back and forth by itself keeps step with the stick. */
const PAUSES_MS = [0, 120, 40, 90, 10, 70, 150];

/** What the stick needs of a play. */
export type StickPlay = {
  page: Page;
  state: GameState;
  hand: InputHand;
  inPlay(): Promise<boolean>;
  /** Goes on as a player does, until the hero is there; false when he does not come. */
  nextLife(alive: () => Promise<boolean>): Promise<boolean>;
  /** Starts the round afresh, also one that still goes on. */
  fresh(): Promise<void>;
  /** Waits until play goes on, or starts the next round. */
  inRound(): Promise<void>;
  over(): boolean;
  /** Time since `from` that the other proofs do not lose. */
  away(from: number): void;
  /** Whether rounds end after seconds. */
  brief(): boolean;
};

/** The way right and the way left of the first stick, d-pad or pair of keys. */
function stick(tries: readonly Try[]): [Try, Try] | undefined {
  for (const right of tries) {
    const name = right.name.replace(/right/iu, (way) => (way === 'Right' ? 'Left' : 'left'));
    const left =
      name !== right.name && tries.find((one) => one.name === name || one.name.split(' (')[0] === name.split(' (')[0]);
    if (left) return [right, left];
  }
  return undefined;
}

/** So many pushes show whether anything goes with the stick: the first ones may end at a wall. */
const OPENING_PUSHES = 2 * FOLLOWED + 4;

/**
 * For a game without a title: whether the place of its hero or player in its state goes right and left with the stick.
 * A small hero on a plain map changes too little of the picture to tell his game from a menu. No other number counts:
 * a menu's cursor may glide with the stick too.
 */
export async function stickMovesState(
  page: Pick<Page, 'waitForTimeout'>,
  hand: Pick<InputHand, 'tries'>,
  state: Pick<GameState, 'ask'>,
): Promise<boolean> {
  const pair = stick(hand.tries(PUSH_MS));
  let now = pair && (await state.ask());
  if (!pair || !now) return false;
  const follow = new StickFollow(FOLLOWED, playerPlace);
  follow.from(now.state);
  for (let push = 0; push < OPENING_PUSHES && !follow.followed; push += 1) {
    await page.waitForTimeout(PAUSES_MS[push % PAUSES_MS.length]!);
    const way = follow.next;
    const control = pair[way > 0 ? 0 : 1];
    await control.ready?.();
    if (!(await control.press()) || !(now = await state.ask())) return false;
    follow.push(way, now.state);
  }
  return follow.followed !== undefined;
}

/** Whether one push of any other move takes him from his spot, as in a passage that only leads up. */
async function movesOtherwise(play: StickPlay, pair: readonly Try[], follow: StickFollow, from: unknown) {
  const spot = JSON.stringify([...follow.placesIn(from)]);
  for (const control of play.hand.tries(PUSH_MS)) {
    if (!MOVES.test(control.name) || pair.some(({ name }) => name === control.name)) continue;
    await control.ready?.();
    if (!(await control.press())) continue;
    const places = follow.placesIn((await play.state.ask())?.state);
    if (JSON.stringify([...places]) !== spot) return true;
  }
  return false;
}

/** In a game that reports a state but no hero: whether a number in it goes the way of quick pushes. Undefined says nothing. */
async function stickSteers(play: StickPlay, pair: readonly [Try, Try]): Promise<string | undefined> {
  const steers = new StickSteers();
  const now = async () => {
    const [playing, asked] = await Promise.all([play.inPlay(), play.state.ask()]);
    return playing ? asked?.state : undefined;
  };
  let pushes = 0;
  const from = Date.now();
  const slow = () => {
    const spent = Date.now() - from;
    return spent > STEER_MS || (pushes >= 3 && (spent / pushes) * STEER_PUSHES > STEER_MS);
  };
  let lost = 0;
  let before = await now();
  while (!steers.over && lost < MOST_LOST && !slow() && !play.over()) {
    const began = Date.now();
    await play.page.waitForTimeout(PAUSES_MS[pushes++ % PAUSES_MS.length]!);
    const control = pair[steers.way > 0 ? 0 : 1];
    await control.ready?.();
    const after = before !== undefined && (await control.press()) ? await now() : undefined;
    play.away(began);
    if (after === undefined) {
      lost += 1;
      await play.inRound();
      /* Rounds of seconds have no time for this. */
      if (play.brief()) return undefined;
      before = await now();
      continue;
    }
    steers.push(before, after);
    if (steers.proof) return `${pair.map(({ name }) => name).join(' and ')} (${steers.proof})`;
    before = after;
  }
  return undefined;
}

/**
 * Pushes the stick right and left in turn where the game reports where its hero stands, over as many short lives as it
 * takes. Gives the names once he follows, undefined where this can't tell, and throws where he does not.
 */
export async function stickMovesHero(play: StickPlay): Promise<string | undefined> {
  const pair = stick(play.hand.tries(PUSH_MS));
  if (!pair) return undefined;
  const follow = new StickFollow(FOLLOWED, heroPlace);
  const now = async () => {
    /* Both at once: in a slow browser each question costs a part of a short life. */
    const [playing, asked] = await Promise.all([play.inPlay(), play.state.ask()]);
    return playing && follow.placesIn(asked?.state).size ? asked!.state : undefined;
  };
  if (!reportsHero((await play.state.ask())?.state)) return stickSteers(play, pair);
  let lives = 0;
  let still = 0;
  let jumps = 0;
  while (lives < MOST_LIVES && !play.over()) {
    let state = await now();
    if (state === undefined && !(await play.nextLife(async () => (state = await now()) !== undefined)))
      return undefined;
    follow.from(state);
    lives += 1;
    for (let push = 0; push < PUSHES && !play.over(); push += 1) {
      await play.page.waitForTimeout(PAUSES_MS[push % PAUSES_MS.length]!);
      const way = follow.next;
      const control = pair[way > 0 ? 0 : 1];
      await control.ready?.();
      if (!(await control.press()) || (state = await now()) === undefined) break;
      follow.push(way, state);
      if (follow.followed) return pair.map(({ name }) => name).join(' and ');
    }
    if (state !== undefined && !play.brief()) {
      /* A hero who lives on and moves has shown all there is to see. One who did not may stand at a wall, or in a talk. */
      jumps += follow.moves;
      if (play.over() || jumps > JUMPS || (await movesOtherwise(play, pair, follow, state))) return undefined;
      still += 1;
      if (still >= STILL_ROUNDS)
        throw new NothingMoved(
          `the hero stayed on one spot whichever way he was pushed, in ${still} fresh rounds in a row`,
        );
      await play.fresh();
      continue;
    }
    still = jumps = 0;
    if (play.brief() && lives >= DEAD_LIVES && follow.pushes >= DEAD_PUSHES && follow.share <= 0.5)
      throw new NothingMoved(
        `the hero did not follow "${pair[0].name}" and "${pair[1].name}" in ${follow.pushes} pushes over ${lives} lives`,
      );
  }
  return undefined;
}
