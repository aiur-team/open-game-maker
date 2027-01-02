import type { Page } from 'playwright';
import type { PressAnswer, StateSample } from '../src/qa/play-state';
import { heroPlace, numbersIn } from '../src/qa/stick-follow';
import { noteAnswer } from './case-facts';
import { heardCount, MOVES, type Try } from './input-hands';

/** An empty answer that took this long was a timeout, not a game that has no state yet. */
const SILENT_MS = 5_000;
/** So often a silent game is asked again once it speaks. One that speaks at every press would cost each look a timeout. */
const ASKED_AGAIN = 2;

/** The game's own state as the app has it, asked in play, with how long the game takes to answer. */
export class GameState {
  constructor(
    readonly page: Page,
    readonly id: string,
  ) {}

  /** How long the game takes to answer now: a second for one picture, on a busy host. */
  lag = 0;
  /** Whether the game has reported a state at all: only then can its state judge presses where rounds are brief. */
  answered = false;
  /** Whether it has said where its hero stands: then only that proves a control that moves him, and no picture does. */
  #placed = false;
  /**
   * Each question a game lets time out costs the whole timeout. Two in a row (asked only in play, after the game is ready,
   * so not while it loads) mark it silent: it is not asked until it sends the app anything again, and that a few times.
   */
  #timeouts = 0;
  #silentAt?: number;
  #silences = 0;

  /** Undefined when the game reports none. */
  async ask(): Promise<StateSample | undefined> {
    if (this.#silentAt !== undefined) {
      if (this.#silences > ASKED_AGAIN || (await heardCount(this.page)) === this.#silentAt) return undefined;
      this.#silentAt = undefined;
      this.#timeouts = 0;
    }
    const asked = Date.now();
    const now = await this.#state();
    const took = Date.now() - asked;
    this.#timeouts = !now && took >= SILENT_MS ? this.#timeouts + 1 : 0;
    if (this.#timeouts >= 2) {
      this.#silentAt = await heardCount(this.page);
      this.#silences += 1;
      const next = this.#silences > ASKED_AGAIN ? 'not asked any more' : 'asked again once it speaks';
      console.error(`${this.id}: the game gave no state twice in ${Math.round(took / 1000)} s; ${next}`);
    }
    this.lag = took;
    if (now) {
      [this.answered, this.#silences] = [true, 0];
      noteAnswer(this.page, now);
    }
    if (now && !this.#placed) this.#placed = [...numbersIn(now.state).keys()].some(heroPlace);
    return now;
  }

  /** Whether this control moves the hero and the game says where he stands. */
  placesMove(control?: Try): boolean {
    return this.#placed && !!control && !control.aims && MOVES.test(control.name);
  }

  /** What a press did, of which only his place counts for a control that moves him: he may turn and stay where he is. */
  onlyPlaced(control: Try | undefined, answer: PressAnswer): PressAnswer {
    if (!this.placesMove(control)) return answer;
    return { ...answer, answered: answer.answered.filter((path) => heroPlace(`.${path}`)) };
  }

  /** Samples `gapMs` apart; `between` spends the time between two. The last comes just before what follows. */
  async look(samples: number, gapMs: number, between = (ms: number): Promise<void> => this.page.waitForTimeout(ms)) {
    const seen: StateSample[] = [];
    for (let sample = 1; sample <= samples; sample += 1) {
      const now = await this.ask();
      if (!now) break;
      seen.push(now);
      /* A slow answer is part of the wait: in a longer look, more of the game changes by itself. */
      if (sample < samples) await between(Math.max(0, gapMs - this.lag));
    }
    return seen;
  }

  #state(): Promise<StateSample | undefined> {
    return this.page.evaluate(async () => {
      type Replay = { keyframes?: { tick: number; state: unknown }[] } | undefined;
      type Game = { captureState?(): Promise<StateSample | undefined>; captureReplay?(): Promise<Replay> };
      const { game } = (window as unknown as { __ogmHost?: { game?: Game } }).__ogmHost ?? {};
      /* An app from before captureState has the state only in its whole recording, which takes longer the longer it plays. */
      const frame = game?.captureState ? await game.captureState() : (await game?.captureReplay?.())?.keyframes?.at(-1);
      return frame && { tick: frame.tick, state: frame.state };
    });
  }
}
