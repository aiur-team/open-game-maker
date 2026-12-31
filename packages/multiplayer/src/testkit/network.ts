/** How good the line between one device and the room is, each way. */
export interface LinkQuality {
  readonly delayMs: number;
  /** Up to this much more, different for each message. */
  readonly jitterMs: number;
  readonly lossPct: number;
}

export const GOOD_LINK: LinkQuality = { delayMs: 10, jitterMs: 0, lossPct: 0 };
/** 80 ms there and back, 20 ms jitter and 2 % loss: the measured goal of #4142. */
export const BAD_LINK: LinkQuality = { delayMs: 40, jitterMs: 20, lossPct: 2 };

/** Numbers from 0 to 1 that are the same in every run (mulberry32). */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Timer {
  readonly at: number;
  readonly order: number;
  readonly run: () => void;
}

/** Time that moves only when it is told to, so a run of many minutes takes a moment and is the same every time. */
export class VirtualClock {
  nowMs = 0;
  private order = 0;
  private timers: Timer[] = [];

  /** Returns the function that cancels it. */
  after(ms: number, run: () => void): () => void {
    const timer = { at: this.nowMs + Math.max(0, ms), order: (this.order += 1), run };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((other) => other !== timer);
    };
  }

  runTo(untilMs: number): void {
    for (;;) {
      let next: Timer | undefined;
      for (const timer of this.timers) {
        if (timer.at > untilMs) continue;
        if (!next || timer.at < next.at || (timer.at === next.at && timer.order < next.order)) next = timer;
      }
      if (!next) break;
      this.timers.splice(this.timers.indexOf(next), 1);
      this.nowMs = Math.max(this.nowMs, next.at);
      next.run();
    }
    this.nowMs = Math.max(this.nowMs, untilMs);
  }
}

/** One direction of one connection. */
export class Line {
  private lastReliableAt = 0;
  private open = true;

  constructor(
    private readonly clock: VirtualClock,
    private readonly quality: LinkQuality,
    private readonly random: () => number,
  ) {}

  /** What is on its way is lost with the connection. */
  close(): void {
    this.open = false;
  }

  /** Arrives for certain. A lost message is sent again, and everything behind it waits. */
  reliable(arrive: () => void): void {
    let delay = this.delay();
    while (this.isLost()) delay += 2 * this.quality.delayMs + this.delay();
    this.lastReliableAt = Math.max(this.lastReliableAt, this.clock.nowMs + delay);
    this.arriveAt(this.lastReliableAt, arrive);
  }

  /** May be lost, and may overtake another one. */
  loose(arrive: () => void): void {
    const delay = this.delay();
    if (!this.isLost()) this.arriveAt(this.clock.nowMs + delay, arrive);
  }

  private arriveAt(at: number, arrive: () => void): void {
    this.clock.after(at - this.clock.nowMs, () => {
      if (this.open) arrive();
    });
  }

  private delay(): number {
    return this.quality.delayMs + this.random() * this.quality.jitterMs;
  }

  private isLost(): boolean {
    return this.random() * 100 < this.quality.lossPct;
  }
}
