/** Play in `gm qa inputs`: tries the controls of one case until they change the game, over as many rounds as it takes. */
import type { Page } from 'playwright';
import { pressCounts, PRESSES, type InputCase, type InputPlan } from '../src/qa/input-check';
import { pressAnswer, SCREEN_SHARE, StateSearch, type PressAnswer, type StateSample } from '../src/qa/play-state';
import { pressOn } from '../src/qa/press-on';
import { changedCells, type Grid } from '../src/qa/reach';
import { GameState } from './game-state';
import { controlSet, MOVES, setOnScreen, shownControls, type InputHand, type Try } from './input-hands';

const IDLE_MS = 2_500;
const STAY_MS = 1_000;
/** The same where a round lasts only seconds: a press has to fit into it. */
const BRIEF_IDLE_MS = 1_000;
const BRIEF_STAY_MS = 500;
const BRIEF_ROUND_MS = 15_000;
/** About as long as a press and the wait after it take. */
const HELD_MS = 900;
const CONTROLS_MS = 30_000;
/** How long the controls are tried: an opening scene may play first. */
const PLAY_MS = 90_000;
/** A slow or busy browser presses rarely: it gets this many presses all the same, within the longest time. */
const FAIR_PRESSES = 16;
const LONGEST_PLAY_MS = 4 * 60_000;
/** Time out of play (a round that ends, the next that starts) does not count against the time for presses, up to this. */
const MOST_AWAY_MS = LONGEST_PLAY_MS;
/** In brief rounds, so many waits are measured before a press can count, as a burst may come only now and then. */
const QUIET_LOOKS = 8;
/** How long a round that just started may play its opening scene before a wait or a press counts, at most a third of the last round. */
const SETTLE_MS = 6_000;
/** A picture that changes fewer cells than a press has to has settled. */
const SETTLED_CELLS = 8;
/** A control is held for two answers of the game, so that no press falls between two pictures. */
const SLOWEST_ANSWER_MS = 3_000;
/** How long a screen a tap opened may take to close after the closing tap. */
const CLOSE_MS = 3_000;
/** How long play may be gone before the round counts as over: a scene may come between. */
const ROUND_OVER_MS = 30_000;
/** In so many new rounds in a row the app's text box came right after a control: that control ends the round. */
const ENDING_ROUNDS = 3;
/** Rounds of a few seconds are compared over short windows, so one control has to count this often in a row. */
const BRIEF_HITS = 4;
/** So often the picture has to say that a button opened a screen, as something else may happen just then. */
const SCREENS = 2;
/** So many rounds may end in the middle of one look at the picture. */
const CUT_ROUNDS = 3;
/** How long after a look in a brief round play has to go on: a round that ends fades out, and that is not the game's answer. */
const ROUND_END_MS = 1_000;
/** State samples before a press in a brief round, and the time between them: two are the fewest that show what changes by itself. */
const BRIEF_SAMPLES = 3;
const BRIEF_SAMPLE_MS = 250;

/** The game did not do what a player needs; every other error is the host's. */
export class GameFault extends Error {}

/** What play needs of the player who started the game. */
type Started = {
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
  /** Keeps what the case is doing, for one that takes too long. */
  doing(what: string): void;
  /** Time out of play, in which nothing could be pressed: it does not count against the case. */
  away(ms: number): void;
};

export class InputPlay {
  readonly #state: GameState;
  /** Controls that opened another screen: they prove nothing and are not tried again. */
  readonly #left = new Set<string>();
  readonly #closed = new Set<string>();
  /** Controls after which the app's text box came, in how many new rounds in a row. */
  readonly #ended = new Map<string, number>();
  /** How often only the picture showed that a button opened a screen, and the buttons whose second press went on in play. */
  readonly #screens = new Map<string, number>();
  readonly #plays = new Set<string>();
  #pressed = 0;
  #roundAt = Date.now();
  /** The last round that ended without a press being the cause, once one did. */
  #life?: number;
  /** The most that waiting changed in brief rounds, and how many waits that was. */
  #quiet = 0;
  #looks = 0;
  /** How long a press took, so that a wait to compare with takes as long. */
  #pressMs = HELD_MS;
  /** Time out of play so far. */
  #awayMs = 0;

  constructor(readonly player: Started) {
    this.#state = new GameState(player.page, player.item.id);
  }

  async controlsShown(): Promise<string> {
    const { item, page, hand, plan, titleSet } = this.player;
    let shown: string[] = [];
    for (const end = Date.now() + CONTROLS_MS; Date.now() < end; await page.waitForTimeout(500)) {
      await this.#inRound();
      this.player.doing('looking for the on-screen controls');
      await hand.showControls();
      shown = await shownControls(page);
      const set = setOnScreen(plan, shown, titleSet);
      if (set) return set;
    }
    if (item.way === 'mouse' && !(await this.player.inPlay()))
      throw new Error('the click that shows the on-screen controls left play');
    throw new GameFault(
      shown.length
        ? `on-screen controls are missing: only ${shown.join(', ')} of the gameplay set`
        : 'no on-screen controls after the start',
    );
  }

  get #brief(): boolean {
    return this.#life !== undefined && this.#life < BRIEF_ROUND_MS;
  }

  /** Goes on in play. It may come back by itself, as after a scene; otherwise the round is over and the next one starts. */
  async #inRound(): Promise<void> {
    const { page } = this.player;
    if (await this.player.inPlay()) return;
    const from = Date.now();
    const lasted = from - this.#roundAt;
    /* The app's text box, as for a name, ends a round (see #roundEnded): play does not come back from it by itself. */
    const patience = (await this.player.hand.textBox()) ? 0 : this.#life === undefined ? ROUND_OVER_MS : CLOSE_MS;
    for (const end = Date.now() + patience; Date.now() < end; await page.waitForTimeout(250)) {
      if (await this.player.titleBack()) break;
      if (await this.player.inPlay()) return this.#away(from);
    }
    /* The last round, not the shortest: one that ended as nobody pressed says little about the rounds of a player. */
    this.#life = lasted;
    this.#away(from);
    await this.#again();
  }

  #away(from: number): void {
    const ms = Date.now() - from;
    this.#awayMs += ms;
    this.player.away(ms);
  }

  async #again(settles = true): Promise<void> {
    const from = Date.now();
    await this.player.again();
    /* The scene that opens a round is no waiting in play: measured as such, it would outweigh every press after. */
    const settle = settles ? Math.min(SETTLE_MS, (this.#life ?? SETTLE_MS * 3) / 3) : 0;
    /* Only looks that fit: in a round of a few seconds on a slow host, two whole looks would leave no time to press. */
    const look = this.#brief ? BRIEF_STAY_MS : STAY_MS;
    for (const end = Date.now() + settle; Date.now() + 2 * look <= end && (await this.player.inPlay());) {
      const first = await this.player.watch(look);
      if (changedCells(first, await this.player.watch(look)) < SETTLED_CELLS) break;
    }
    this.#away(from);
    this.#roundAt = Date.now();
  }

  /** Whether a round without a press ends too, about as soon as the one before did. */
  async #endsByItself(lasted: number): Promise<boolean> {
    await this.#again();
    while (Date.now() - this.#roundAt < Math.min(lasted * 1.5, PLAY_MS) + 2_000) {
      if (!(await this.player.inPlay())) {
        this.#life = Date.now() - this.#roundAt;
        return true;
      }
      await this.player.page.waitForTimeout(250);
    }
    return false;
  }

  /**
   * After a press: whether the game is out of play. A screen that the control opened is closed again, as a player would,
   * and the control proves nothing. A close the game draws on its canvas has no name the hand can find, so a screen it
   * cannot close is no proof either way, unless the round had just ended by itself.
   */
  async #leftPlay(name: string): Promise<boolean> {
    const { item, page, hand } = this.player;
    if (await this.player.inPlay()) {
      this.#ended.delete(name);
      return false;
    }
    if (await hand.textBox()) return this.#roundEnded(name);
    if (this.#brief) return true;
    const lasted = Date.now() - this.#roundAt;
    const set = await controlSet(page);
    console.error(`${item.id}: "${name}" opened the "${set}" screen`);
    const title = await this.player.titleBack();
    for (const close of title ? [] : hand.closers(name)) {
      if (!(await close())) continue;
      for (const end = Date.now() + CLOSE_MS; Date.now() < end; await page.waitForTimeout(250))
        if (await this.player.inPlay()) {
          /* Once may be a round that ended just then, and a confirmation that began the next one. */
          if (this.#closed.has(name)) this.#left.add(name);
          this.#closed.add(name);
          return true;
        }
    }
    if (this.#life !== undefined) return true;
    if (await this.#endsByItself(lasted)) return true;
    this.#left.add(name);
    /* A way out to the title is no dead end: the game was just started from there again. */
    if (title) return true;
    throw new Error(
      `a tap on "${name}" opened the "${set}" screen and no button of the app closes it; a close drawn by the game needs a person`,
    );
  }

  /** Whether the game's state can judge presses: always where rounds are long, where they are brief only if the game has one. */
  async #searches(): Promise<boolean> {
    return !this.#brief || this.#state.answered || !!(await this.#state.ask());
  }

  /** Whether play goes on after a look: in brief rounds also a moment later, so that a round's end is not taken for the game. */
  async #playsOn(): Promise<boolean> {
    if (!this.#brief) return true;
    await this.player.page.waitForTimeout(ROUND_END_MS);
    return this.player.inPlay();
  }

  /** Whether a button of the way into play changed much of a picture that stood still, as when it turns one of the game's cards. */
  #turnedCard({ name }: Try, idle: Grid[], after: Grid[]): boolean {
    const cells = idle[0]!.length;
    const stood = changedCells(idle.slice(0, 1), idle.slice(-1)) < SETTLED_CELLS;
    return stood && this.#onPath(name) && changedCells(idle, after) >= SCREEN_SHARE * cells;
  }

  /** Whether a control is one that the declared way from the title into play presses: the game's own cards take it. */
  #onPath(name: string): boolean {
    const { tap = [], then = [], keys = [], pad = [] } = this.player.plan;
    const actions = [...tap, ...then].flatMap((step) => (step.startsWith('host:') ? [step.slice(5)] : []));
    return (
      actions.some((action) => name === action || name.startsWith(`${action} (`)) ||
      keys.some((key) => name.endsWith(`(${key})`)) ||
      pad.includes(name)
    );
  }

  /** Whether this button may still turn out to open a screen. Walking never does, and may well end at a wall. */
  #unsure({ name, place }: Try): boolean {
    return !place && !MOVES.test(name) && !this.#plays.has(name);
  }

  /**
   * After a press that changed much of the picture: whether it proves nothing, as the button may have opened a screen on
   * which the game shows the controls of play, such as its pause menu. A highlight that moves there is no play. The
   * button is pressed once more to tell, and play goes on without that screen. Brief rounds leave no time for this
   * after every press: there `#inFreshRound` has the last word.
   */
  async #openedScreen(control: Try, idle: Grid[], first: Grid[]): Promise<boolean> {
    if (this.#brief || !this.#unsure(control) || changedCells(idle, first) < SCREEN_SHARE * idle[0]!.length)
      return false;
    const what = await this.#pressAgain(control, idle, first, STAY_MS);
    if (what === 'froze' || what === 'same') await this.#again();
    return what !== 'play';
  }

  /** What more presses of a button say. Undefined when the round ended meanwhile, which leaves it open. */
  async #pressAgain(control: Try, idle: Grid[], first: Grid[], stay: number) {
    const { player } = this;
    const button = {
      name: control.name,
      press: () => control.press(),
      wait: (ms: number) => player.page.waitForTimeout(ms),
      watch: (ms: number) => player.watch(ms),
      inPlay: () => player.inPlay(),
      pressMs: this.#pressMs,
    };
    const what = await pressOn(button, idle, first, stay);
    if (!what) return undefined;
    const { name } = control;
    if (what === 'play') this.#plays.add(name);
    else {
      console.error(`${this.player.item.id}: "${name}" opened a screen that shows the controls of play`);
      const times = (this.#screens.get(name) ?? 0) + 1;
      this.#screens.set(name, times);
      /* A button of the way into play may just have turned one of the game's own cards: it stays, and proves nothing. */
      if (times >= SCREENS && !this.#onPath(name)) this.#left.add(name);
    }
    return what;
  }

  /** In brief rounds: whether the control also changes a round in which nothing else was pressed that may open a screen. */
  async #inFreshRound(control: Try): Promise<boolean> {
    for (let round = 0; round < CUT_ROUNDS; round += 1) {
      await this.#again(false);
      await control.ready?.();
      const idle = await this.player.watch(BRIEF_STAY_MS);
      if (!(await control.press())) continue;
      await this.player.page.waitForTimeout(300);
      const first = await this.player.watch(0);
      if (!(await this.player.inPlay()) || !pressCounts(changedCells(idle, first), this.#quiet)) continue;
      if (this.#turnedCard(control, idle, first)) continue;
      const share = changedCells(idle, first) / idle[0]!.length;
      if (!this.#unsure(control) || share < SCREEN_SHARE) return true;
      const what = await this.#pressAgain(control, idle, first, 0);
      if (what) return what === 'play';
    }
    return false;
  }

  /**
   * The app's text box, as for a name, ends a round and is no screen the control opened: it is closed, and the control is
   * tried again in the next round. Only when it comes right after the same control round after round does that control
   * end the round.
   */
  async #roundEnded(name: string): Promise<true> {
    const ends = (this.#ended.get(name) ?? 0) + 1;
    this.#ended.set(name, ends);
    if (ends >= ENDING_ROUNDS)
      throw new GameFault(
        `"${name}" ends the round: the app's text box came right after it in ${ends} rounds in a row`,
      );
    await this.player.hand.uncover();
    return true;
  }

  /** What the game's state did before a press and with it. */
  async #pressSeen(control: Try): Promise<PressAnswer | undefined> {
    const { name, ready, press } = control;
    const { page } = this.player;
    if (this.#left.has(name) || !(await this.#searches())) return undefined;
    await this.#inRound();
    if (!(await this.#searches())) return undefined;
    this.player.doing(`trying "${name}" in play`);
    await ready?.();
    /* Brief rounds leave time for fewer samples, and they never look for a screen the press opened (see #openedScreen). */
    const unsure = !this.#brief && this.#unsure(control);
    const idle: StateSample[] = [];
    const pictures: Grid[] = [];
    for (let sample = 0; sample < (this.#brief ? BRIEF_SAMPLES : 4); sample += 1) {
      const now = await this.#state.ask();
      if (!now) return undefined;
      idle.push(now);
      if (unsure) pictures.push(...(await this.player.watch(500)));
      else await page.waitForTimeout(this.#brief ? BRIEF_SAMPLE_MS : 500);
    }
    if (!(await press(Math.min(this.#state.lag * 2, SLOWEST_ANSWER_MS)))) return undefined;
    await page.waitForTimeout(Math.max(300, Math.min(this.#state.lag, SLOWEST_ANSWER_MS)));
    const after = await this.#state.ask();
    /* A round that ended meanwhile changed the state, not the press. */
    if (!after || !(await this.player.inPlay())) return undefined;
    const answer = pressAnswer(idle, after);
    if (answer.answered.length && !(await this.#playsOn())) return undefined;
    if (unsure && (await this.#openedScreen(control, pictures, await this.player.watch(STAY_MS)))) return undefined;
    /* A button of the way into play that set a game going that stood still, as on one of its cards, proves nothing. */
    if (this.#onPath(name) && !answer.quiet.length) return { quiet: [], answered: [] };
    return answer;
  }

  /**
   * How much of the picture a press changes for good, or a wait of the same length without one. Undefined when nothing
   * was there to press or the round ended meanwhile.
   */
  async #trial(control?: Try): Promise<number | undefined> {
    const { page } = this.player;
    await this.#inRound();
    this.player.doing(control ? `trying "${control.name}" in play` : 'watching play without a press');
    await control?.ready?.();
    const idle = await this.player.watch(this.#brief ? BRIEF_IDLE_MS : IDLE_MS);
    const pressed = Date.now();
    if (control && !(await control.press())) return undefined;
    if (control) this.#pressMs = Date.now() - pressed + 300;
    await page.waitForTimeout(control ? 300 : this.#pressMs);
    const after = await this.player.watch(this.#brief ? BRIEF_STAY_MS : STAY_MS);
    if (!(await this.player.inPlay())) return undefined;
    const changed = changedCells(idle, after);
    if (control && this.#turnedCard(control, idle, after)) return undefined;
    /* A wait that would raise the bar has to be one in play: the fade of a round that ends is not the game's own motion. A
       press needs no such look, as one that counts is pressed again, and in a new round too (see #answersAgain). */
    if (!control && changed > this.#quiet && pressCounts(changed, 0) && !(await this.#playsOn())) return undefined;
    if (control && (await this.#openedScreen(control, idle, after))) return undefined;
    return changed;
  }

  async #wholeTrial(control?: Try): Promise<number | undefined> {
    for (let round = 0; round < CUT_ROUNDS; round += 1) {
      const changed = await this.#trial(control);
      if (changed !== undefined) return changed;
    }
    return undefined;
  }

  /** Whether a press that changed so much counts: waiting has to change less. */
  async #counts(changed: number): Promise<boolean> {
    if (!pressCounts(changed, 0)) return false;
    const waited = await this.#wholeTrial();
    if (waited === undefined) return false;
    if (!this.#brief) return pressCounts(changed, waited);
    this.#quiet = Math.max(this.#quiet, waited);
    for (this.#looks += 1; this.#looks < QUIET_LOOKS; this.#looks += 1) {
      const more = await this.#wholeTrial();
      if (more === undefined) return false;
      this.#quiet = Math.max(this.#quiet, more);
    }
    return pressCounts(changed, this.#quiet);
  }

  /** In rounds of a few seconds: the same control again and again, since two short looks agree by chance. */
  async #answersAgain(control: Try): Promise<boolean> {
    let hits = 1;
    for (let test = 1; hits < BRIEF_HITS && test === hits; test += 1) {
      const changed = await this.#wholeTrial(control);
      if (changed !== undefined && (await this.#counts(changed))) hits += 1;
    }
    return hits >= BRIEF_HITS;
  }

  /** The controls of this way of playing. None can be pressed out of play, where a menu or a result answers instead. */
  #tries(): Try[] {
    return this.player.hand.tries().map(({ name, place, ready, press }): Try => ({
      name,
      ...(place ? { place } : {}),
      ready: async () => {
        if (await this.player.inPlay()) await ready?.();
      },
      press: async (atLeast?: number) => {
        if (this.#left.has(name) || !(await this.player.inPlay()) || !(await press(atLeast))) return false;
        return !(await this.#leftPlay(name));
      },
    }));
  }

  /** Tries the controls until presses have changed the picture, for good and more than waiting does. */
  async play(): Promise<string> {
    const { item, page } = this.player;
    const tries = this.#tries();
    const counted: string[] = [];
    const search = new StateSearch<Try>();
    const started = Date.now();
    const over = () =>
      Date.now() - started - Math.min(this.#awayMs, MOST_AWAY_MS) >=
      (this.#pressed < FAIR_PRESSES ? LONGEST_PLAY_MS : PLAY_MS);
    while (!over()) {
      const before = this.#pressed;
      const moved = (await this.#searches())
        ? await search.sweep(tries, (control) => this.#pressSeen(control))
        : undefined;
      if (moved) return moved.map(({ name }) => name).join(' and ');
      /* A prompt asks for its button again, and may take no other: that one goes on before the rest. */
      const queue = [...tries];
      for (let control = queue.shift(); control; control = queue.shift()) {
        const changed = await this.#trial(control);
        if (changed !== undefined) {
          this.#pressed += 1;
          /* WebKit takes seconds for one picture here, too few to tell a press from a falling piece. Chromium does that
             for the same controls; here the tap that started the game and one answer to a control have to do. */
          if (item.browser === 'webkit' && pressCounts(changed, 0)) {
            if (!this.#brief || (await this.#inFreshRound(control))) return control.name;
            continue;
          }
          if (await this.#counts(changed)) {
            if (this.#brief && (await this.#answersAgain(control)) && (await this.#inFreshRound(control)))
              return control.name;
            if (!this.#brief) counted.push(control.name);
            if (!this.#brief && this.#plays.has(control.name)) queue.unshift(control);
          }
          if (counted.length === PRESSES) return [...new Set(counted)].join(' and ');
        }
        if (over()) break;
      }
      if (this.#pressed === before) await page.waitForTimeout(1_000);
    }
    /* A slow host presses too rarely to say that nothing works, and rounds can end too soon. Neither is the game's fault,
       and neither is a proof: once more. */
    if (this.#pressed < FAIR_PRESSES && (this.#pressed || this.#life !== undefined || this.#left.size))
      throw new Error(`the host managed only ${this.#pressed} presses`);
    if (this.#life === undefined && !(await this.player.inPlay())) throw new Error('the round was over first');
    const screens = [...this.#screens.keys()].map((name) => `; "${name}" only opened a screen`).join('');
    throw new GameFault(
      this.#pressed
        ? `${this.#pressed} presses changed nothing that would not change by itself${screens}`
        : 'no control could be pressed',
    );
  }
}
