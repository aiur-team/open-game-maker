/** The terms of play in `gm qa inputs`: its times, its faults, and what it needs of the player who started the game. */
import type { Page } from 'playwright';
import type { InputCase, InputPlan } from '../src/qa/input-check';
import { SCREEN_SHARE } from '../src/qa/play-state';
import { changedCells, type Grid } from '../src/qa/reach';
import { setOnScreen, shownControls, type InputHand, type Try } from './input-hands';

export const IDLE_MS = 2_500;
export const STAY_MS = 1_000;
/** Rounds of a few seconds: a press has to fit into one, so every look is shorter there. */
export const BRIEF = {
  /** Shorter than this is brief. */
  roundMs: 15_000,
  idleMs: 1_000,
  stayMs: 500,
  /** State samples before a press, and the time between them: two are the fewest that show what changes by itself. */
  samples: 3,
  sampleMs: 250,
};
/** About as long as a press and the wait after it take. */
export const HELD_MS = 900;
export const CONTROLS_MS = 30_000;
/** How long the controls are tried: an opening scene may play first. */
export const PLAY_MS = 90_000;
/** A slow or busy browser presses rarely: it gets this many presses all the same, within the longest time. */
export const FAIR_PRESSES = 16;
export const LONGEST_PLAY_MS = 4 * 60_000;
/** Time out of play (a round that ends, the next that starts) does not count against the time for presses, up to this. */
const MOST_AWAY_MS = LONGEST_PLAY_MS;
/** In brief rounds, so many waits are measured before a press can count, as a burst may come only now and then. */
export const QUIET_LOOKS = 8;
/** How long a round that just started may play its opening scene before a wait or a press counts, at most a third of the last round. */
export const SETTLE_MS = 6_000;
/** A picture that changes fewer cells than a press has to has settled. */
export const SETTLED_CELLS = 8;
/** A control is held for two answers of the game, so that no press falls between two pictures. */
export const SLOWEST_ANSWER_MS = 3_000;
/** How long a screen a tap opened may take to close after the closing tap. */
export const CLOSE_MS = 3_000;
/** How long the card between two rounds may take: play that comes back by itself was not left by the control pressed last. */
export const NEXT_ROUND_MS = 8_000;
/** How long play may be gone before the round counts as over: a scene may come between. */
export const ROUND_OVER_MS = 30_000;
/** In so many new rounds in a row the app's text box came right after a control: that control ends the round. */
export const ENDING_ROUNDS = 3;
/** So often the picture has to say that a button opened a screen, as something else may happen just then. */
export const SCREENS = 2;
/** So many rounds may end in the middle of one look at the picture. */
export const CUT_ROUNDS = 3;
/** How long after a look in a brief round play has to go on: a round that ends fades out, and that is not the game's answer. */
export const ROUND_END_MS = 1_000;
/** State samples before a press in a brief round, and the time between them: two are the fewest that show what changes by itself. */
export const SAMPLE_MS = 500;

/** The game did not do what a player needs; every other error is the host's. */
export class GameFault extends Error {}
/** No press changed the game. A good game gets this now and then by chance, so it counts once a second play says so too. */
export class NothingMoved extends GameFault {}

/** What play needs of the player who started the game. */
export type Started = {
  item: InputCase;
  plan: InputPlan;
  page: Page;
  hand: InputHand;
  titleSet: string;
  watch(ms: number): Promise<Grid[]>;
  inPlay(): Promise<boolean>;
  /** Whether the button that starts the game is on the screen again. */
  titleBack(): Promise<boolean>;
  /** Starts the game once more, up to its first moment of play. */
  again(): Promise<void>;
  /** Closes the app's box and presses the rest of the way into play until `there`; false when that takes too long. */
  goOn(there: () => Promise<boolean>): Promise<boolean>;
  /** Keeps what the case is doing, for one that takes too long. */
  doing(what: string): void;
  /** Time out of play, in which nothing could be pressed: it does not count against the case. */
  away(ms: number): void;
};

/** The time in play: a round that ends and the next that starts do not count, up to a limit. */
export class PlayClock {
  /** Time out of play so far. */
  awayMs = 0;
  #startedAt = Date.now();

  constructor(readonly tell: (ms: number) => void) {}

  start(): void {
    this.#startedAt = Date.now();
  }

  /** Out of play from then until now, which it gives back. */
  away(from: number): number {
    const ms = Date.now() - from;
    this.awayMs += ms;
    this.tell(ms);
    return from + ms;
  }

  get playedMs(): number {
    return Date.now() - this.#startedAt - Math.min(this.awayMs, MOST_AWAY_MS);
  }
}

/** Names the controls that nothing has proven. */
export function unproven(tries: readonly Try[]): string {
  const names = [...new Set(tries.map(({ name }) => name))];
  return names.length ? `; not proven: ${names.join(', ')}` : '';
}

/** How many presses a play managed. */
export class Tally {
  pressed = 0;
  /** Presses the game's state judged at a usual pace. */
  judged = 0;
  #answers = 0;

  get tried(): boolean {
    return this.pressed + this.judged > 0;
  }

  judge(answered: boolean): void {
    this.judged += 1;
    if (answered) this.#answers += 1;
  }

  /** Said when the state changed after half of the presses or more, though no control stood out: by them or by itself. */
  get mostly(): string | undefined {
    if (!this.judged || this.#answers * 2 < this.judged) return undefined;
    return `the game changed after ${this.#answers} of ${this.judged} presses, but not clearly more often than by itself`;
  }

  /** Where the state answered half of the presses, something works, though no control stood out: no fault, so they don't count. */
  get presses(): number {
    return this.pressed + (this.#answers * 2 < this.judged ? this.judged : 0);
  }
}

/** Whether a control is one that the declared way from the title into play presses: the game's own cards take it. */
export function onPath({ tap = [], then = [], keys = [], pad = [] }: InputPlan, name: string): boolean {
  const actions = [...tap, ...then].flatMap((step) => (step.startsWith('host:') ? [step.slice(5)] : []));
  return (
    actions.some((action) => name === action || name.startsWith(`${action} (`)) ||
    keys.some((key) => name.endsWith(`(${key})`)) ||
    pad.includes(name)
  );
}

/** Whether a button of the way into play changed much of a picture that stood still, as when it turns one of the game's cards. */
export function turnedCard(plan: InputPlan, name: string, idle: Grid[], after: Grid[]): boolean {
  const stood = changedCells(idle.slice(0, 1), idle.slice(-1)) < SETTLED_CELLS;
  return stood && onPath(plan, name) && changedCells(idle, after) >= SCREEN_SHARE * idle[0]!.length;
}

/** Whether play is back within this time. */
export async function backWithin(player: Pick<Started, 'page' | 'inPlay'>, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await player.page.waitForTimeout(250))
    if (await player.inPlay()) return true;
  return false;
}

/** Waits until the scene that opens a round stands still, or until `end`. Only looks that fit: in a round of a few seconds
 * on a slow host, two whole ones would leave no time to press. */
export async function settled(player: Started, look: number, end: number): Promise<void> {
  while (Date.now() + 2 * look <= end && (await player.inPlay())) {
    const first = await player.watch(look);
    if (changedCells(first, await player.watch(look)) < SETTLED_CELLS) return;
  }
}

/** The control set of play on the screen. `inRound` goes on in play and says how long the game was out of it so far. */
export async function controlsShown(player: Started, inRound: () => Promise<number>): Promise<string> {
  const { item, page, hand, plan, titleSet } = player;
  let shown: string[] | undefined;
  const from = Date.now();
  let away = 0;
  /* The time a round takes to start again is no time in which the controls could show. */
  while (Date.now() - from - away < CONTROLS_MS) {
    away = await inRound();
    player.doing('looking for the on-screen controls');
    await hand.showControls();
    const now = await shownControls(page);
    const set = setOnScreen(plan, now, titleSet);
    if (set) return set;
    /* A round that ended meanwhile shows the controls of its end. */
    if (await player.inPlay()) shown = now;
    await page.waitForTimeout(500);
  }
  if (item.way === 'mouse' && !(await player.inPlay()))
    throw new Error('the click that shows the on-screen controls left play');
  if (!shown) throw new Error('each round was over before its on-screen controls could be read');
  throw new GameFault(
    shown.length
      ? `on-screen controls are missing: only ${shown.join(', ')} of the gameplay set`
      : 'no on-screen controls after the start',
  );
}

/**
 * Whether a control that seemed to answer stands out, by itself or in turn with one that did so before: one press may
 * take the hero to a wall, and then only the way back moves him again. Gives the names, or what `standsOut` said last.
 */
export async function inTurn(
  control: Try,
  counted: Try[],
  standsOut: (...controls: Try[]) => Promise<boolean | undefined>,
): Promise<string | false | undefined> {
  const back = counted.find((one) => one !== control);
  if (!counted.includes(control)) counted.push(control);
  for (const pressed of back ? [[control], [back, control]] : [[control]]) {
    const answers = await standsOut(...pressed);
    if (answers) return pressed.map(({ name }) => name).join(' and ');
    if (answers === undefined) return undefined;
  }
  return false;
}

/** What a play in which no control stood out says. */
type Unanswered = {
  presses: number;
  /** What to say when the game answered most of them. */
  mostly?: string | undefined;
  /** Something could be pressed or judged at all. */
  tried: boolean;
  /** One control was ahead of looks without a press when the time ran out. */
  ahead: boolean;
  /** The one round was over first. */
  lost: boolean;
  brief: boolean;
  /** The picture changes too much by itself to tell. */
  stirs: boolean;
  screens: string[];
  notProven: string;
};

/**
 * A slow host presses too rarely to say that nothing works, and rounds can end too soon. Neither is the game's fault, and
 * neither is a proof: once more. Good games end with `brief` and `stirs` as well as dead ones, so a person has to look.
 */
export function noAnswer(play: Unanswered): Error {
  const { presses, notProven } = play;
  if (play.mostly && presses < FAIR_PRESSES) return new Error(`${play.mostly}${notProven}`);
  if (presses < FAIR_PRESSES && play.tried) return new Error(`the host managed only ${presses} presses${notProven}`);
  if (play.ahead) return new Error(`a control seemed to answer, but the time ran out${notProven}`);
  if (play.lost) return new Error('the round was over first');
  const look = 'no result, a person has to look: its';
  if (play.brief) return new Error(`${look} rounds are too short to tell${notProven}`);
  if (play.stirs) return new Error(`${look} picture moves too much by itself to tell${notProven}`);
  const screens = play.screens.map((name) => `; "${name}" only opened a screen`).join('');
  return new NothingMoved(
    presses
      ? `${presses} presses changed nothing that would not change by itself${screens}`
      : 'no control could be pressed',
  );
}
