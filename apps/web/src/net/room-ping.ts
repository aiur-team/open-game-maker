import type { Phase } from '@ogm/contracts/browser';

import type { RoomStoreApi } from './room-store';

/** This many pings in a row without a word from the room, and the line has gone quiet (#3881). */
const QUIET_AFTER_PINGS = 2;

/** Asks the room for an answer at a steady pace, and says when it stays away although the connection is open. */
export class RoomPing {
  private timer?: ReturnType<typeof setTimeout>;
  private stopPhase?: () => void;
  /** Counted in pings, not in time: a page that slept wakes up with one late timer, not with a dead line. */
  private unanswered = 0;

  constructor(
    private readonly store: RoomStoreApi,
    private readonly interval: (phase?: Phase) => number,
    private readonly ping: () => void,
  ) {}

  start(): void {
    if (this.timer !== undefined) return;
    this.ping();
    this.schedule();
    this.stopPhase = this.store.subscribe((next, previous) => {
      if (next.phase !== previous.phase) this.schedule();
    });
  }

  stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.stopPhase?.();
    this.stopPhase = undefined;
  }

  /** Anything from the room shows that the line works. */
  heard(): void {
    this.unanswered = 0;
    if (this.store.getState().quiet) this.store.setState({ quiet: undefined });
  }

  /**
   * A chained timeout rather than an interval, so the cadence follows the phase: the transport estimator needs samples
   * at 1 Hz while a match runs, and the room's own `ping` bucket (10/s) is far above four seats at that rate.
   */
  private schedule(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      // Without a connection the page says so itself, and no answer can come.
      if (this.store.getState().status !== 'connected') this.unanswered = 0;
      else if (this.unanswered >= QUIET_AFTER_PINGS) this.store.setState({ quiet: true });
      this.unanswered += 1;
      this.ping();
      this.schedule();
    }, this.interval(this.store.getState().phase));
  }
}
