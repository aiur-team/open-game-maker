/** Play in `gm qa inputs`: tries the controls of one case until they change the game, over as many rounds as it takes. */
import type { Look } from '../src/qa/each-control';
import { pressCounts } from '../src/qa/input-check';
import {
  JointProof,
  PICTURE_BAR,
  pressAnswer,
  SCREEN_SHARE,
  standsOut,
  StateSearch,
  type PressAnswer,
  type StateSample,
} from '../src/qa/play-state';
import { pressOn } from '../src/qa/press-on';
import { changedCells, type Grid } from '../src/qa/reach';
import { answersAgain, provesEach } from './each-play';
import { GameState } from './game-state';
import { controlSet, MOVES, type Try } from './input-hands';
import {
  IDLE_MS,
  STAY_MS,
  BRIEF,
  HELD_MS,
  PLAY_MS,
  FAIR_PRESSES,
  LONGEST_PLAY_MS,
  NEXT_ROUND_MS,
  backWithin,
  QUIET_LOOKS,
  SETTLE_MS,
  SLOWEST_ANSWER_MS,
  CLOSE_MS,
  ROUND_OVER_MS,
  ENDING_ROUNDS,
  SCREENS,
  CUT_ROUNDS,
  ROUND_END_MS,
  SAMPLE_MS,
  GameFault,
  Tally,
  type Started,
  unproven,
  settled,
  turnedCard,
  onPath,
  controlsShown,
  inTurn,
  noAnswer,
  PlayClock,
} from './play-terms';
import { stickMovesHero } from './stick-play';

export class InputPlay {
  readonly #state: GameState;
  /** Controls that opened another screen: they prove nothing and are not tried again. */
  readonly #left = new Set<string>();
  readonly #closed = new Set<string>();
  /** Controls after which the app's text box came, in how many new rounds in a row. */
  readonly #ended = new Map<string, number>();
  /** How often only the picture showed that a button opened a screen, and buttons whose second press went on in play. */
  readonly #screens = new Map<string, number>();
  readonly #plays = new Set<string>();
  /** How often a press that the state judged opened no screen. */
  readonly #clear = new Map<string, number>();
  readonly #tally = new Tally();
  #roundAt = Date.now();
  /** The last round that ended without a press being the cause, once one did. */
  #life?: number;
  /** The most that waiting changed in brief rounds, and how many waits that was. */
  #quiet = 0;
  #looks = 0;
  /** How long a press took, so that a wait to compare with takes as long. */
  #pressMs = HELD_MS;
  #heldMs = HELD_MS;
  readonly #clock: PlayClock;
  readonly #together = new JointProof();
  readonly #waits: Look[] = [];
  /** Whether the state changed by itself: then it alone judges. */
  #lives = false;

  /** `longestMs`: the longest the controls are tried. */
  constructor(
    readonly player: Started,
    readonly longestMs = LONGEST_PLAY_MS,
  ) {
    this.#state = new GameState(player.page, player.item.id);
    this.#clock = new PlayClock((ms) => player.away(ms));
  }

  controlsShown(): Promise<string> {
    return controlsShown(this.player, async () => {
      await this.#inRound();
      return this.#clock.awayMs;
    });
  }

  get #brief(): boolean {
    return this.#life !== undefined && this.#life < BRIEF.roundMs;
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
      if (await this.player.inPlay()) return void this.#clock.away(from);
    }
    /* The last round, not the shortest: one that ended as nobody pressed says little about the rounds of a player. */
    this.#life = lasted;
    this.#clock.away(from);
    await this.#again();
  }

  async #again(settles = true): Promise<void> {
    const from = Date.now();
    await this.player.again();
    /* The scene that opens a round is no waiting in play: measured as such, it would outweigh every press after. */
    const settleMs = settles ? Math.min(SETTLE_MS, (this.#life ?? SETTLE_MS * 3) / 3) : 0;
    await settled(this.player, this.#brief ? BRIEF.stayMs : STAY_MS, Date.now() + settleMs);
    this.#clock.away(from);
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
    if (!(await this.player.titleBack()) && (await backWithin(this.player, NEXT_ROUND_MS))) return true;
    const set = await controlSet(page);
    console.error(`${item.id}: "${name}" opened the "${set}" screen`);
    const title = await this.player.titleBack();
    for (const close of title ? [] : hand.closers(name)) {
      if (!(await close()) || !(await backWithin(this.player, CLOSE_MS))) continue;
      /* Once may be a round that ended just then, and a confirmation that began the next one. */
      if (this.#closed.has(name)) this.#left.add(name);
      this.#closed.add(name);
      return true;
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
    if (this.#brief) await this.player.page.waitForTimeout(ROUND_END_MS);
    return !this.#brief || this.player.inPlay();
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
      if (times >= SCREENS && !onPath(this.player.plan, name)) this.#left.add(name);
    }
    return what;
  }

  /** In brief rounds: whether the control also changes a round in which nothing else was pressed that may open a screen. */
  async #inFreshRound(control: Try): Promise<boolean> {
    for (let round = 0; round < CUT_ROUNDS; round += 1) {
      await this.#again(false);
      await control.ready?.();
      const idle = await this.player.watch(BRIEF.stayMs);
      if (!(await control.press())) continue;
      await this.player.page.waitForTimeout(300);
      const first = await this.player.watch(0);
      if (!(await this.player.inPlay()) || !pressCounts(changedCells(idle, first), this.#quiet)) continue;
      if (turnedCard(this.player.plan, control.name, idle, first)) continue;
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
    const lasted = Date.now() - this.#roundAt;
    await this.player.hand.uncover();
    if (ends < ENDING_ROUNDS) return true;
    /* Where every round is over after seconds, the same button is the last one every time. */
    if (!(await this.#endsByItself(lasted)))
      throw new GameFault(
        `"${name}" ends the round: the app's text box came right after it in ${ends} rounds in a row`,
      );
    this.#ended.clear();
    return true;
  }

  /** What the game's state did before a press and with it, or in a look of the same length without one. */
  async #pressSeen(control?: Try): Promise<PressAnswer | undefined> {
    const { page } = this.player;
    if ((control && this.#left.has(control.name)) || !(await this.#searches())) return undefined;
    await this.#inRound();
    if (!(await this.#searches())) return undefined;
    this.player.doing(control ? `trying "${control.name}" in play` : 'watching play without a press');
    await control?.ready?.();
    /* Brief rounds leave time for fewer samples, and they never look for a screen the press opened (see #openedScreen). */
    const unsure = !this.#brief && control && this.#unsure(control) && (this.#clear.get(control.name) ?? 0) < SCREENS;
    const idle: StateSample[] = [];
    const pictures: Grid[] = [];
    /* Without a state there is nothing to press for. */
    if (!(await this.#state.ask())) return undefined;
    let pressed = 0;
    /* With the finger already above the button: a slow machine takes seconds to find it, and a piece lands meanwhile. */
    const watchFirst = async () => {
      const [samples, gapMs] = this.#brief ? [BRIEF.samples, BRIEF.sampleMs] : [4, SAMPLE_MS];
      const see = async (ms: number) => void pictures.push(...(await this.player.watch(ms)));
      idle.push(...(await this.#state.look(samples, gapMs, unsure ? see : undefined)));
      pressed = Date.now();
    };
    if (!control) await watchFirst();
    else if (!(await control.press(Math.min(this.#state.lag * 2, SLOWEST_ANSWER_MS), watchFirst))) return undefined;
    /* The game gave no state. */
    if (!idle.length) return undefined;
    if (control) this.#heldMs = Date.now() - pressed;
    else await page.waitForTimeout(this.#heldMs);
    await page.waitForTimeout(Math.max(300, Math.min(this.#state.lag, SLOWEST_ANSWER_MS)));
    const after = await this.#state.ask();
    /* A round that ended meanwhile changed the state, not the press. */
    if (!after || !(await this.player.inPlay())) return undefined;
    const answer = this.#state.onlyPlaced(control, pressAnswer(idle, after));
    if (answer.quiet.length) this.#lives = true;
    if (control && this.#state.lag < SAMPLE_MS / 2) this.#tally.judge(answer.answered.length > 0);
    if (answer.answered.length && !(await this.#playsOn())) return undefined;
    if (unsure) {
      if (await this.#openedScreen(control, pictures, await this.player.watch(STAY_MS))) return undefined;
      this.#clear.set(control.name, (this.#clear.get(control.name) ?? 0) + 1);
    }
    /* A button of the way into play that set a game going that stood still, as on one of its cards, proves nothing. */
    if (control && onPath(this.player.plan, control.name) && !answer.quiet.length) return { quiet: [], answered: [] };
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
    const idle = await this.player.watch(this.#brief ? BRIEF.idleMs : IDLE_MS);
    const pressed = Date.now();
    if (control && !(await control.press())) return undefined;
    if (control) this.#pressMs = Date.now() - pressed + 300;
    await page.waitForTimeout(control ? 300 : this.#pressMs);
    const after = await this.player.watch(this.#brief ? BRIEF.stayMs : STAY_MS);
    if (!(await this.player.inPlay())) return undefined;
    const changed = changedCells(idle, after);
    if (control && turnedCard(this.player.plan, control.name, idle, after)) return undefined;
    /* A wait that would raise the bar has to be one in play: the fade of a round that ends is not the game's own motion. A
       press needs no such look, as one that counts is pressed again, and in a new round too (see #answersAgain). */
    if (!control && changed > this.#quiet && pressCounts(changed, 0) && !(await this.#playsOn())) return undefined;
    if (control && (await this.#openedScreen(control, idle, after))) return undefined;
    if (control) this.#together.pressed(control.name, changed);
    else this.#together.waited(changed);
    if (!control) this.#waits.push({ fields: [], cells: changed, left: false });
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

  /** Whether presses of these controls, in turn, change more of the picture than waiting does, look after look. */
  #standsOut(...controls: Try[]): Promise<boolean | undefined> {
    let turn = 0;
    const look = async (press: boolean) => {
      const changed = await this.#trial(press ? controls[turn++ % controls.length] : undefined);
      if (press && changed !== undefined) this.#tally.pressed += 1;
      return changed;
    };
    return standsOut(look, PICTURE_BAR, () => this.#clock.playedMs >= this.longestMs);
  }

  /** In brief rounds: whether the same control answers again and again (see `answersAgain`). */
  #answersAgain(control: Try): Promise<boolean> {
    const trial = async (one?: Try) => {
      const changed = await this.#wholeTrial(one);
      if (!one) this.#quiet = Math.max(this.#quiet, changed ?? 0);
      return changed;
    };
    return answersAgain(control, this.#waits, trial, () => this.#clock.playedMs >= this.longestMs);
  }

  /** The controls of this way of playing. None can be pressed out of play, where a menu or a result answers instead. */
  #tries(): Try[] {
    return this.player.hand.tries().map(({ name, place, ready, press }): Try => ({
      name,
      ...(place ? { place } : {}),
      ready: async () => {
        if (await this.player.inPlay()) await ready?.();
      },
      press: async (atLeast, before) => {
        if (this.#left.has(name) || !(await this.player.inPlay()) || !(await press(atLeast, before))) return false;
        return !(await this.#leftPlay(name));
      },
    }));
  }

  /** Proves every control the game declares by itself. */
  each(): Promise<string> {
    this.#clock.start();
    return provesEach({
      ...{ plays: () => this.play(), inRound: () => this.#inRound() },
      ...{ player: this.player, state: this.#state, brief: () => this.#brief, again: () => this.#again() },
      opened: (control, idle, first) => this.#openedScreen(control, idle, first),
      over: () => this.#clock.playedMs >= this.longestMs,
    });
  }

  /** Tries the controls until presses have changed the picture, for good and more than waiting does. */
  async play(): Promise<string> {
    const { item, page } = this.player;
    const tries = this.#tries();
    const search = new StateSearch<Try>();
    this.#clock.start();
    /** Controls that seemed to answer. */
    const counted: Try[] = [];
    /* Some control seemed to answer: it gets the longest time to stand out. Or the time ran out while it was ahead. */
    let [suspected, ahead] = [false, false];
    const over = () =>
      this.#clock.playedMs >=
      (this.#tally.pressed < FAIR_PRESSES || suspected || this.#lives ? this.longestMs : PLAY_MS);
    const steered = await stickMovesHero({
      ...{ page, over, state: this.#state, hand: this.player.hand, inPlay: () => this.player.inPlay() },
      /* Without a fresh start of the game, which takes most of the time of a brief round. */
      nextLife: async (alive) => {
        const from = Date.now();
        if (!(await this.player.inPlay())) this.#life = from - this.#roundAt;
        const lives = await this.player.goOn(alive);
        this.#roundAt = this.#clock.away(from);
        return lives;
      },
      ...{ brief: () => this.#brief, fresh: () => this.#again() },
      ...{ inRound: () => this.#inRound(), away: (from) => this.#clock.away(from) },
    });
    if (steered) return steered;
    while (!over()) {
      const [before, judged] = [this.#tally.pressed, this.#tally.judged];
      const moved = (await this.#searches())
        ? await search.sweep(
            tries,
            (control) => this.#pressSeen(control),
            () => this.#clock.playedMs >= this.longestMs,
          )
        : undefined;
      if (moved) return moved.map(({ name }) => name).join(' and ');
      /* A state that lives says more than a picture, where a press and a falling piece look alike. A still one says nothing. */
      if (this.#lives) {
        if (this.#tally.judged === judged) await page.waitForTimeout(1_000);
        continue;
      }
      /* A prompt asks for its button again, and may take no other: that one goes on before the rest. */
      const queue = search.close ? [] : tries.filter((control) => !this.#state.placesMove(control));
      for (let control = queue.shift(); control; control = queue.shift()) {
        const changed = await this.#trial(control);
        if (changed !== undefined) {
          this.#tally.pressed += 1;
          /* WebKit takes seconds for one picture here, too few to tell a press from a falling piece. Chromium does that
             for the same controls; here the tap that started the game and one answer to a control have to do. */
          if (item.browser === 'webkit' && pressCounts(changed, 0)) {
            if (!this.#brief || (await this.#inFreshRound(control))) return control.name;
            continue;
          }
          if (await this.#counts(changed)) {
            suspected = true;
            if (this.#brief && (await this.#answersAgain(control)) && (await this.#inFreshRound(control)))
              return control.name;
            if (!this.#brief) {
              const answers = await inTurn(control, counted, (...pressed) => this.#standsOut(...pressed));
              if (typeof answers === 'string') return answers;
              ahead = answers === undefined;
            }
            if (!this.#brief && this.#plays.has(control.name)) queue.unshift(control);
          } else if (!this.#brief && changed > 0 && !pressCounts(changed, 0)) {
            /* Too little for one press to count, but it may for all of them together: a wait beside it tells. */
            await this.#wholeTrial();
          }
          const together = this.#brief ? undefined : this.#together.answers();
          if (together) return together;
        }
        if (over()) break;
      }
      if (this.#tally.pressed === before && !search.close) await page.waitForTimeout(1_000);
    }
    throw noAnswer({
      ...{ presses: this.#tally.presses, mostly: this.#tally.mostly },
      tried: this.#tally.tried || this.#state.answered || this.#life !== undefined || !!this.#left.size,
      ahead: ahead || !!search.ahead,
      lost: this.#life === undefined && !(await this.player.inPlay()),
      brief: this.#brief,
      stirs: !this.#lives && this.#together.stirs(),
      screens: [...this.#screens.keys()],
      notProven: unproven(this.player.hand.tries()),
    });
  }
}
