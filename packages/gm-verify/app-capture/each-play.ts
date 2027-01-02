/** The second half of play in `gm qa inputs`: every control the game declares has to change it by itself (#4896). */
import { AT_FIRST, EachControl, type Look, type Verdict } from '../src/qa/each-control';
import { blindSteps, pressCounts } from '../src/qa/input-check';
import { pressAnswer, SCREEN_SHARE, type StateSample } from '../src/qa/play-state';
import { SideEffects, stateLook } from '../src/qa/side-effects';
import { changedCells, type Grid } from '../src/qa/reach';
import type { GameState } from './game-state';
import { controlSet, MOVES, shownControls, type Try } from './input-hands';
import { actionOf, type Offered } from './offered-controls';
import { backWithin, BRIEF, CLOSE_MS, NothingMoved, type Started } from './play-terms';

/** The looks without a press that every round of presses has among them. */
const WAITS: readonly undefined[] = [undefined, undefined, undefined];
/** How long the picture has to stay changed after a press. */
const STAYS_MS = 500;
const AFTER_MS = 300;
/** A short jump is over by then, so the state is asked this soon after the release too. Not sooner: a game may note that a button is down. */
const SOON_MS = 100;
/** So many times in vain on a control that could never be pressed, and it counts as one that play does not offer. */
const AWAY = 5;
/** One that could be pressed before, as a button that cools down, gets more of them. */
const AWAY_AGAIN = 30;
/** A control that seems to change more than it may is tried so often, all its tries counted. */
const MOST_TRIES = 20;
/** The game has to answer for its state within this, or too much happens during each look. */
const PROMPT_MS = 1_000;
/** One way to a declared moment may end before it is there, as in a round that is over. */
const MOMENT_TRIES = 3;

/** What the first half of play shares with this one. */
export type EachGame = {
  player: Started;
  state: GameState;
  /** Waits until play goes on, or starts the next round. */
  inRound(): Promise<void>;
  /** Starts the round afresh. */
  again(): Promise<void>;
  /** Whether a press opened a screen over the game, which is closed again. */
  opened(control: Try, idle: Grid[], first: Grid[]): Promise<boolean>;
  brief(): boolean;
  /** Whether the last round may have been brief, its end noticed late. */
  maybeBrief(): boolean;
  over(): boolean;
  /** The proof that play moves at all, by any control: for what the proofs of single ones leave open. */
  plays(): Promise<string>;
};

/**
 * In brief rounds: presses one control again and again, among waits in an order left to chance. In turns, each press gets
 * the same part of a round and what the game does by itself there; four answers in a row passed dead controls like that
 * (#4813). `waits` are the looks without a press so far.
 */
export async function answersAgain(
  control: Try,
  waits: readonly Look[],
  trial: (control?: Try) => Promise<number | undefined>,
  over: () => boolean,
): Promise<boolean> {
  const proof = new EachControl(waits);
  const verdict = () => proof.verdict(control.name, true, AT_FIRST);
  let most = Math.max(0, ...waits.map(({ cells }) => cells));
  while (!verdict() && !over())
    for (const one of shuffled([control, undefined])) {
      const changed = await trial(one);
      if (changed === undefined) continue;
      if (!one) most = Math.max(most, changed);
      proof.add(one?.name, { fields: [], cells: one && !pressCounts(changed, most) ? 0 : changed, left: false });
    }
  return verdict() === 'proven';
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ');

/** In an order left to chance, so that no press always gets the same part of a round of the game. */
export function shuffled<Item>(items: readonly Item[]): Item[] {
  const order = items.map((item) => ({ item, at: Math.random() }));
  return order.sort((a, b) => a.at - b.at).map(({ item }) => item);
}

class EachPlay {
  #heldMs = 700;
  /** How long the last control took to be found: a wait takes as long, or short rounds would end in presses more often. */
  #findMs = 0;
  /** Whether fields of the state change by themselves: then the state shows what happens in play. */
  #lives = false;
  #slow = 0;
  #looks = 0;
  /** Controls that led out of play or opened a screen over it: each of them works, but none shows that the game plays. */
  readonly #screens = new Set<string>();

  constructor(readonly game: EachGame) {}

  /** One press and what came after it, or a look of the same length without one. Undefined when nothing could be pressed. */
  async #look(control?: Offered): Promise<Look | undefined> {
    const { player, state } = this.game;
    const { page } = player;
    if (control) this.#tries.set(control.name, (this.#tries.get(control.name) ?? 0) + 1);
    /* A key or a button of the controller can be pressed anywhere. The app offers it only where its set is up. */
    if (control?.sets && !control.sets.includes(await controlSet(page))) return undefined;
    player.doing(control ? `proving "${control.name}"` : 'watching play without a press');
    const from = Date.now();
    const pictures: Grid[] = [];
    const idle: StateSample[] = [];
    let [pressed, inPlay] = [0, true];
    const watchFirst = async () => {
      if (control) this.#findMs = Date.now() - from;
      const see = async (ms: number) => void pictures.push(...(await player.watch(ms)));
      idle.push(...(await state.look(BRIEF.samples, BRIEF.sampleMs, see)));
      if (!pictures.length) await see(2 * BRIEF.sampleMs);
      inPlay = await player.inPlay();
      pressed = Date.now();
    };
    if (control) {
      await control.ready?.();
      if (!(await control.press(0, watchFirst))) return undefined;
    } else {
      await page.waitForTimeout(this.#findMs);
      await watchFirst();
    }
    /* The round was over before the press, which so says nothing. */
    if (!inPlay) return undefined;
    if (control) this.#heldMs = Date.now() - pressed;
    else await page.waitForTimeout(this.#heldMs);
    await page.waitForTimeout(SOON_MS);
    const soon = idle.length ? await state.ask() : undefined;
    await page.waitForTimeout(Math.max(0, AFTER_MS - SOON_MS - (soon ? state.lag : 0)));
    const after = idle.length ? await state.ask() : undefined;
    const pictured = await player.watch(STAYS_MS);
    const left = !(await player.inPlay());
    const answers = [soon, after].flatMap((one) => (one ? [state.onlyPlaced(control, pressAnswer(idle, one))] : []));
    if (answers.some(({ quiet }) => quiet.length)) this.#lives = true;
    /* What changes as play ends belongs to its end. */
    const sides = after && !left && Object.keys(player.plan.changes).length ? stateLook(idle, after) : undefined;
    if (sides) this.effects.add(control?.name, sides);
    this.#looks += 1;
    if (state.lag > PROMPT_MS) this.#slow += 1;
    /* A hero who turns where he stands changes the picture too: only his place counts where the game gives it. */
    const cells = state.placesMove(control) ? 0 : changedCells(pictures, pictured);
    if (control && left) await this.#comeBack(control);
    else if (control && !MOVES.test(control.name) && cells >= SCREEN_SHARE * pictures[0]!.length)
      if ((await this.game.opened(control, pictures, pictured)) || this.game.brief()) this.#screens.add(control.name);
    return { fields: [...new Set(answers.flatMap(({ answered }) => answered))], cells, left };
  }

  readonly effects = new SideEffects();
  readonly #tries = new Map<string, number>();

  /** What a control may change, as the game declares it. */
  #may({ name }: Try): string[] | undefined {
    return this.game.player.plan.changes[actionOf(name)];
  }

  /** Whether the control has to be pressed on, since it seems to change more than it may. */
  #suspected(control: Try): boolean {
    const may = this.#may(control);
    return !!may && (this.#tries.get(control.name) ?? 0) < MOST_TRIES && this.effects.suspects(control.name, may);
  }

  /** What the presses of these controls changed beside what they may. */
  beside(controls: readonly Try[]) {
    const came = { faults: [] as string[], said: [] as string[] };
    const unchecked = new Map<string, string[]>();
    const unknown = new Set<string>();
    for (const control of controls) {
      const may = this.#may(control);
      if (!may) continue;
      const fault = this.effects.fault(control.name, may);
      const doubt = this.effects.doubt(control.name, may);
      const why = this.effects.unchecked(control.name);
      if (fault) came.faults.push(fault);
      else if (doubt) came.said.push(doubt);
      if (!why) for (const name of this.effects.unknown(may)) unknown.add(name);
      if (!fault && why) unchecked.set(why, [...(unchecked.get(why) ?? []), control.name]);
    }
    for (const [why, names] of unchecked) came.said.push(`not checked what ${quoted(names)} may change: ${why}`);
    if (unknown.size)
      came.said.push(`inputs.changes: the game's state never had a value for ${[...unknown].join(', ')}`);
    return came;
  }

  /** Back into play from where a control led, as a player would go, or by a new round. */
  async #comeBack({ name }: Try): Promise<void> {
    this.#screens.add(name);
    const { player, brief, again } = this.game;
    if (!brief() && !(await player.titleBack()) && !(await player.hand.textBox()))
      for (const close of player.hand.closers(/\((.+)\)$/u.exec(name)?.[1] ?? name))
        if ((await close()) && (await backWithin(player, CLOSE_MS))) return;
    await again();
  }

  /** Why a control without an answer may still work. Undefined when it does nothing. */
  get doubt(): string | undefined {
    if (this.#slow * 2 > this.#looks && this.proof.busy) return 'the host is too slow to tell';
    /* The state shows what happens in play; where there is none, only a picture that stands still does. */
    if (this.#lives) return undefined;
    if (this.game.maybeBrief()) return 'its rounds are too short to tell';
    return this.proof.stirs ? 'its picture moves too much by itself to tell' : undefined;
  }

  /** Whether one of these showed that the game plays, and not only that it opens screens. */
  plays(proven: readonly string[]): boolean {
    return proven.some((name) => MOVES.test(name) || !this.#screens.has(name));
  }

  readonly proof = new EachControl();

  /** Whether the app draws a control that could not be pressed: it is off, or something lies over it. */
  async #drawn({ name }: Try): Promise<boolean> {
    const shown = await shownControls(this.game.player.page);
    return shown.some((one) => name === one || name.startsWith(`${one}.`));
  }

  /** Tries all of them in turn until each is proven, or the time is over. */
  async inTurn(controls: readonly Offered[]) {
    const [open, away] = [new Map(controls.map((one) => [one.name, one])), new Map<string, number>()];
    const pressedOnce = new Set<string>();
    const found = {
      proven: [] as string[],
      nothing: [] as string[],
      unclear: [] as string[],
      off: [] as string[],
      away: [] as string[],
    };
    const settle = (name: string, as: keyof typeof found) => {
      open.delete(name);
      found[as].push(name);
    };
    const suspected = () => controls.filter((one) => found.proven.includes(one.name) && this.#suspected(one));
    for (let more = suspected(); (open.size || more.length) && !this.game.over(); more = suspected()) {
      /* Whoever only goes one way soon stands at a wall: the other ways go on until the last of them is proven. */
      const moving = [...open.keys()].some((name) => MOVES.test(name));
      const pressed = controls.filter(
        (one) =>
          open.has(one.name) ||
          more.includes(one) ||
          (moving && found.proven.includes(one.name) && MOVES.test(one.name)),
      );
      for (const control of shuffled([...pressed, ...WAITS])) {
        if (this.game.over()) break;
        await this.game.inRound();
        const look = await this.#look(control);
        if (look) {
          this.proof.add(control?.name, look);
          if (control) pressedOnce.add(control.name);
        } else if (control && open.has(control.name) && (await this.game.player.inPlay())) {
          const times = (away.get(control.name) ?? 0) + 1;
          away.set(control.name, times);
          if (pressedOnce.has(control.name)) {
            if (times >= AWAY_AGAIN) settle(control.name, 'unclear');
          } else if (times >= AWAY) settle(control.name, (await this.#drawn(control)) ? 'off' : 'away');
        }
      }
      for (const name of [...open.keys()]) {
        const verdict = this.proof.verdict(name, this.game.brief());
        if (verdict) settle(name, verdict);
      }
    }
    const sorted = (names: string[]) => controls.map(({ name }) => name).filter((name) => names.includes(name));
    return {
      proven: sorted(found.proven),
      nothing: sorted(found.nothing),
      unclear: sorted(found.unclear),
      off: sorted(found.off),
      away: sorted(found.away),
      open: [...open.keys()],
    };
  }

  /** Proves a control at the moment its declaration leads to, each time in a fresh round. */
  async atMoment(
    control: Offered,
    way: readonly (readonly Offered[])[],
  ): Promise<'proven' | 'nothing' | 'unclear' | 'open' | 'away'> {
    let lost = 0;
    let pair: (Offered | undefined)[] = [];
    let verdict: Verdict;
    while (!this.game.over()) {
      if (lost >= MOMENT_TRIES) return verdict ?? 'away';
      await this.game.again();
      let there = true;
      for (const places of way) {
        /* On a controller, an action may have another place in each set. */
        const up = await controlSet(this.game.player.page);
        const step = places.find(({ sets }) => !sets || sets.includes(up));
        await step?.ready?.();
        there &&= !!step && (await step.press());
      }
      /* A brief round has time for one look: of two rounds, one has the press and one a wait. */
      if (!pair.length) pair = shuffled([control, undefined]);
      const looks = this.game.brief() ? [pair.pop()] : shuffled([...WAITS, control]);
      for (const one of looks) {
        there &&= await this.game.player.inPlay();
        const look = there ? await this.#look(one) : undefined;
        if (look) this.proof.add(one?.name, look);
        else there = false;
        if (look && one) lost = 0;
      }
      if (!there) {
        lost += 1;
        continue;
      }
      verdict ??= this.proof.verdict(control.name, this.game.brief());
      if (verdict && !(verdict === 'proven' && this.#suspected(control))) return verdict;
    }
    return verdict ?? 'open';
  }
}

/** Whether the way from the title into play presses this control: there it has done something already. */
function starts({ plan, item }: Started, name: string): boolean {
  if (item.way !== 'keyboard' && item.way !== 'controller') {
    const taps = [...(plan.tap ?? []), ...plan.then];
    return taps.includes(`host:${name}`);
  }
  const steps = [...blindSteps(plan, item.way), ...blindSteps({ ...plan, tap: plan.then }, item.way)];
  return steps.some((step) => name.endsWith(`(${step})`));
}

/** What the declarations of `inputs.doesNothing` come to: each control has to work at another moment. */
async function atOtherMoments(game: EachGame, offered: readonly Offered[]) {
  const { player } = game;
  const controls = offered.filter(({ untried }) => !untried);
  const came = {
    said: [] as string[],
    faults: [] as string[],
    open: [] as string[],
    doubt: undefined as string | undefined,
  };
  for (const control of controls) {
    const exception = player.plan.doesNothing[actionOf(control.name)];
    if (!exception) continue;
    const { when, then } = exception;
    const says = `"${control.name}" does nothing when ${when}`;
    if (!then) {
      /* The app draws a stick whole, so a way of it that a game has no use for cannot be left out like a button. */
      if (player.plan.actions[actionOf(control.name)] === 'button' && !starts(player, control.name))
        came.faults.push(`${says}, but no other moment proves it: say in "then" how to get to one`);
      else came.said.push(says);
      continue;
    }
    const steps = then.split('>').map((step) => step.trim().slice('host:'.length));
    const places = (step: string, among: readonly Offered[] = controls) =>
      among.filter(({ name }) => actionOf(name) === step);
    const missing = steps.filter((step) => !places(step).length);
    /* The way itself cannot be gone by this way of playing, which the reason says of the control on it too. */
    if (
      missing.length &&
      missing.every((step) => places(step.split('.')[0]!, offered).length || places(step, offered).length)
    ) {
      came.said.push(`not tried: ${control.name} (${then} cannot be gone here)`);
      continue;
    }
    if (missing.length) {
      came.faults.push(`${says}, and ${then} cannot be gone here: nothing presses ${quoted(missing)}`);
      continue;
    }
    const moment = new EachPlay(game);
    const verdict = await moment.atMoment(
      control,
      steps.map((step) => places(step)),
    );
    const proven = () => {
      const { faults, said } = moment.beside([control]);
      came.faults.push(...faults);
      came.said.push(...said);
    };
    /* Another set has it at another place: the one that is up from the start is proven as any control is. */
    if (verdict === 'away' && places(actionOf(control.name)).length > 1) {
      await game.again();
      if ((await moment.inTurn([control])).proven.length) {
        came.said.push(`${control.name} changed the game`);
        proven();
        continue;
      }
    }
    if (verdict === 'proven') {
      came.said.push(`${says}, and works after ${then}`);
      proven();
    } else if (verdict === 'nothing' && !moment.doubt) came.faults.push(`${says}, and nothing after ${then} either`);
    else {
      came.open.push(control.name);
      came.doubt ??= verdict === 'away' ? `${then} did not get there` : moment.doubt;
    }
  }
  return came;
}

/**
 * Proves every declared control by itself and says so. Throws where one does nothing and no declaration says when, or
 * where one is left open. A way of playing without a declared control, as a mouse in a game that takes it, and one in
 * WebKit, only has to show that the game plays: a picture takes seconds there, and Chromium has the same controls.
 */
export async function provesEach(game: EachGame): Promise<string> {
  const { player } = game;
  const offered = player.item.browser === 'webkit' ? [] : await player.hand.controls(player.titleSet);
  const controls = offered.filter(({ untried }) => !untried);
  const untried = offered.flatMap(({ name, untried: why }) => (why ? [`not tried: ${name} (${why})`] : []));
  if (!controls.length) return [`${await game.plays()} changed the game`, ...untried].join('; ');
  const play = new EachPlay(game);
  const found = await play.inTurn(controls.filter(({ name }) => !player.plan.doesNothing[actionOf(name)]));
  const dead = play.doubt ? [] : found.nothing;
  /* One that is never pressed, as it has no other moment, is said to be not checked. */
  const beside = play.beside(controls.filter(({ name }) => !player.plan.doesNothing[actionOf(name)]?.then));
  const other = await atOtherMoments(game, offered);
  const faults = [
    ...(dead.length ? [`${quoted(dead)} did nothing: make it work, or say when in inputs.doesNothing`] : []),
    ...(found.off.length ? [`${quoted(found.off)} cannot be pressed in play: off, or something lies over it`] : []),
    ...(found.away.length
      ? [`${quoted(found.away)} never came on the screen in play: say in inputs.doesNothing how to get to it`]
      : []),
    ...beside.faults,
    ...other.faults,
  ];
  if (faults.length) throw new NothingMoved(faults.join('; '));
  const open = [...(play.doubt ? found.nothing : []), ...found.unclear, ...found.open, ...other.open];
  const proven = found.proven.join(', ') || 'none';
  if (open.length) {
    const why =
      (other.open.length ? other.doubt : undefined) ??
      play.doubt ??
      'the time ran out, or it answers only now and then';
    throw new Error(`no result for ${quoted(open)}, a person has to look: ${why}; proven: ${proven}`);
  }
  return [
    `each control by itself changed the game: ${proven}`,
    ...beside.said,
    ...other.said,
    ...untried,
    ...(play.plays(found.proven) ? [] : [`${await game.plays()} changed the game`]),
  ].join('; ');
}
