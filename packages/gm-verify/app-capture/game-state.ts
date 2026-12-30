import type { Page } from 'playwright';
import type { StateSample } from '../src/qa/play-state';
import { heardCount } from './input-hands';

/** An empty answer that took this long was a timeout, not a game that has no state yet. */
const SILENT_MS = 5_000;

/** The game's own state as the app's replay has it, asked in play, with how long the game takes to answer. */
export class GameState {
  constructor(
    readonly page: Page,
    readonly id: string,
  ) {}

  /** How long the game takes to answer now: a second for one picture, on a busy host. */
  lag = 0;
  /** Whether the game has reported a state at all: only then can its state judge presses where rounds are brief. */
  answered = false;
  /**
   * Each question a game lets time out costs the whole timeout. Two in a row (asked only in play, after the game is ready,
   * so not while it loads) mark it silent: it is not asked until it sends the app anything again.
   */
  #timeouts = 0;
  #silentAt?: number;

  /** Undefined when the game reports none. */
  async ask(): Promise<StateSample | undefined> {
    if (this.#silentAt !== undefined) {
      if ((await heardCount(this.page)) === this.#silentAt) return undefined;
      this.#silentAt = undefined;
      this.#timeouts = 0;
    }
    const asked = Date.now();
    const now = await this.#state();
    const took = Date.now() - asked;
    this.#timeouts = !now && took >= SILENT_MS ? this.#timeouts + 1 : 0;
    if (this.#timeouts >= 2) {
      this.#silentAt = await heardCount(this.page);
      console.error(
        `${this.id}: the game gave no state twice in ${Math.round(took / 1000)} s; asked again once it speaks`,
      );
    }
    this.lag = took;
    if (now) this.answered = true;
    return now;
  }

  #state(): Promise<StateSample | undefined> {
    return this.page.evaluate(async () => {
      type Replay = { keyframes?: { tick: number; state: unknown }[] } | undefined;
      const { game } =
        (window as unknown as { __ogmHost?: { game?: { captureReplay?(): Promise<Replay> } } }).__ogmHost ?? {};
      const frame = (await game?.captureReplay?.())?.keyframes?.at(-1);
      return frame && { tick: frame.tick, state: frame.state };
    });
  }
}
