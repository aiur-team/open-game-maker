import type { ActionFrame } from '@ogm/contracts';

export const FIXED_DT = 1 / 60;
export const STEP_MS = 1000 / 60;

/** Online, a slow browser runs every tick of a long frame, up to this much: the other seats wait for its input. */
export const MAX_ONLINE_FRAME_MS = 500;

/** Stepping may take half as long as the last frame did, so catching up can never make the next frame ever longer. */
export function stepBudget(elapsedMs: number): () => boolean {
  const deadline = performance.now() + elapsedMs / 2;
  return () => performance.now() < deadline;
}

export type StepListener = (dt: number, frames: ActionFrame[]) => void;

export interface Clock {
  readonly dt: number;
  readonly tick: number;
  readonly paused: boolean;
  advance(ms: number): number;
  pause(): void;
  resume(): void;
}

export class FixedClock implements Clock {
  readonly dt = FIXED_DT;
  private accumulatorMs = 0;
  private currentTick = 0;
  private isPaused = false;
  private editHeld = false;
  private currentRate = 1;
  private readonly listeners = new Set<StepListener>();
  private readonly pendingFrames: ActionFrame[] = [];
  private readonly arrivals = new Set<() => void>();
  /** Asked before every step. A refusal holds the clock and drops the time, so a held clock never races to catch up. */
  stepGate: ((tick: number) => boolean) | undefined;
  /** Hears how much time a refusal dropped. */
  onHeld: ((ms: number) => void) | undefined;

  constructor(listener?: StepListener) {
    if (listener) this.listeners.add(listener);
  }

  get tick(): number {
    return this.currentTick;
  }

  get paused(): boolean {
    return this.isPaused || this.editHeld || this.currentRate === 0;
  }

  get isEditHeld(): boolean {
    return this.editHeld;
  }

  get isBasePaused(): boolean {
    return this.isPaused;
  }

  /** How far the clock is into the next fixed step, 0 to 1: draw at `previous + (current - previous) * alpha`. */
  get alpha(): number {
    return Math.min(1, Math.max(0, this.accumulatorMs / STEP_MS));
  }

  get elapsedMs(): number {
    return this.currentTick * STEP_MS + this.accumulatorMs;
  }

  /** `mayContinue` is asked after each step: false ends this call and drops the rest of its time. */
  advance(ms: number, mayContinue?: () => boolean): number {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('clock duration must be a non-negative finite number');
    if (this.paused) return 0;

    this.accumulatorMs += ms;
    let steps = 0;
    while (!this.paused && this.accumulatorMs >= STEP_MS - 1e-9) {
      const spent = steps > 0 && mayContinue?.() === false;
      if (spent || this.stepGate?.(this.currentTick + 1) === false) {
        const dropped = Math.max(0, this.accumulatorMs - STEP_MS);
        this.accumulatorMs -= dropped;
        if (!spent) this.onHeld?.(dropped);
        break;
      }
      this.accumulatorMs -= STEP_MS;
      this.currentTick += 1;
      steps += 1;
      const frames = this.pendingFrames.splice(0);
      for (const listener of this.listeners) listener(this.dt, frames);
      for (const arrive of this.arrivals) arrive();
    }
    if (this.paused) this.accumulatorMs = 0;
    return steps;
  }

  pause(): void {
    this.isPaused = true;
  }

  resume(): void {
    this.isPaused = false;
  }

  /** An edit hold must not release a separate lifecycle or network pause. */
  setEditHeld(held: boolean): void {
    this.editHeld = held;
  }

  /** How fast a test runs: 1, 0.5, 0.25, or 0 to stand still. The live loop paces by it; `advance` takes time as given. */
  get rate(): number {
    return this.currentRate;
  }

  /** Beside a pause and the edit hold, and never instead of one: neither is released by it. */
  setRate(rate: number): void {
    this.currentRate = rate;
  }

  /** Runs exactly this many steps while the clock stands still at rate 0. A pause or an edit hold keeps it still. */
  stepHeld(steps: number): number {
    if (this.currentRate !== 0 || this.isPaused || this.editHeld) return 0;
    this.currentRate = 1;
    try {
      return this.advance(steps * STEP_MS);
    } finally {
      this.currentRate = 0;
    }
  }

  inject(frame: ActionFrame): void {
    this.pendingFrames.push(frame);
  }

  discardInput(): void {
    this.pendingFrames.length = 0;
  }

  onStep(listener: StepListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Calls back after the step or reset that brings the clock to `tick` or past it, until cancelled. */
  onReach(tick: number, callback: () => void): () => void {
    const arrive = () => {
      if (this.currentTick >= tick) callback();
    };
    this.arrivals.add(arrive);
    return () => this.arrivals.delete(arrive);
  }

  reset(tick: number, accumulatorMs = 0): void {
    if (!Number.isInteger(tick) || tick < 0) throw new RangeError('clock tick must be a non-negative integer');
    if (!Number.isFinite(accumulatorMs) || accumulatorMs < 0 || accumulatorMs >= STEP_MS) {
      throw new RangeError('clock accumulator must be within one fixed step');
    }
    this.currentTick = tick;
    this.accumulatorMs = accumulatorMs;
    this.pendingFrames.length = 0;
    for (const arrive of this.arrivals) arrive();
  }
}
