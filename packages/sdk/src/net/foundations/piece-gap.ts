/**
 * When a per-seat match catches up (#3881). A game says when nothing the local player steers is moving, between two
 * pieces. Running faster and shortening the input delay then wait for such a gap, so a falling piece never speeds up,
 * and a gap stretches a little while another seat is clearly behind, so the wait for it comes there and not in the
 * middle of a fall. Only when ticks run changes, never what is in them.
 *
 * A game that never names a gap plays as before. So does one that names none for a long time, or a debt too big to
 * wait for one: catching up must never wait without end.
 */
export const MOST_DEBT_TICKS = 60;
export const MOST_WITHOUT_GAP_MS = 10_000;
/** A seat this many ticks behind is worth a longer gap; this close again, it is level. */
export const STRETCH_FROM_TICKS = 9;
const LEVEL_TICKS = 2;
/** The most one gap is stretched. It also holds the other boards on this screen, so it stays short. */
export const MOST_STRETCH_MS = 300;

export class PieceGap {
  private between = false;
  private gapMs: number | undefined;
  private stretchFromMs: number | undefined;
  private stretchDone = false;

  set(between: boolean, nowMs: number): void {
    if (between && !this.between) {
      this.stretchFromMs = undefined;
      this.stretchDone = false;
    }
    // Only a gap counts as one: a game that says "moving" on every tick has still named no gap.
    if (between || this.between || this.gapMs === undefined) this.gapMs = nowMs;
    this.between = between;
  }

  /** Whether catching up may run now, `debtTicks` being how far this seat is behind the others. */
  free(nowMs: number, debtTicks: number): boolean {
    if (this.between) this.gapMs = nowMs;
    if (this.gapMs === undefined || this.between) return true;
    return debtTicks > MOST_DEBT_TICKS || nowMs - this.gapMs > MOST_WITHOUT_GAP_MS;
  }

  /** Whether to hold the next tick, `aheadTicks` being how far the slowest other seat is behind this one. */
  holds(nowMs: number, aheadTicks: number): boolean {
    if (!this.between || this.stretchDone) return false;
    if (this.stretchFromMs === undefined) {
      if (aheadTicks < STRETCH_FROM_TICKS) return false;
      this.stretchFromMs = nowMs;
    }
    if (aheadTicks > LEVEL_TICKS && nowMs - this.stretchFromMs < MOST_STRETCH_MS) return true;
    this.stretchDone = true;
    return false;
  }
}
