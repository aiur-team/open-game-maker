import type { Client } from '@colyseus/core';
import type { RoomGrant } from '@ogm/contracts';

import type { GameRoomState, SeatState } from './state.js';

/** A missing player has this long to come back before the others may go on without him. */
export const VOTE_AFTER_MS = 10_000;
/** A voter who goes missing himself still counts for this long, so that a blip is no yes. */
export const VOTER_GRACE_MS = 5_000;

const userOf = (page: Client) => (page.auth as RoomGrant).sub;

/**
 * The vote about players who are missing from a running match. Everybody who is there ticks his own box, and once all
 * have, the match goes on without the missing ones. Only the room's clock and the room's ticks count.
 */
export class AwayVote {
  private readonly ticks = new Set<string>();
  /** Whose page has answered a vote in this room. */
  private readonly known = new Set<string>();
  private missing: readonly string[] = [];
  private told = '';
  private hasNewPage = false;

  /** `holds`: the missing players, and since when. */
  constructor(
    private readonly state: GameRoomState,
    private readonly holds: ReadonlyMap<string, number>,
    private readonly pages: () => readonly Client[],
  ) {}

  private get isOpen(): boolean {
    const { epoch, startAt, phase } = this.state;
    return epoch !== '' && phase === 'playing' && Date.now() >= startAt && this.holds.size > 0;
  }

  private seats(wanted: (seat: SeatState) => boolean): SeatState[] {
    return [...this.state.seats].filter((seat) => seat.userId !== '' && !seat.forfeited && wanted(seat));
  }

  private votesFrom({ userId }: SeatState): number {
    return Math.max(this.holds.get(userId)!, this.state.startAt) + VOTE_AFTER_MS;
  }

  /** A page of an older app does not know the vote. It never says so, and then nobody waits for its tick. */
  private get voters(): SeatState[] {
    const canVote = new Set(this.pages().flatMap((page) => (page.userData?.votes ? [userOf(page)] : [])));
    return this.seats((seat) => seat.connected && !this.holds.has(seat.userId) && canVote.has(seat.userId));
  }

  /** Somebody can decide, so no time limit gives a missing player up. */
  get decides(): boolean {
    return this.isOpen && this.voters.length > 0;
  }

  /** Every page answers the first news of a vote with `yes: false`, which says that it knows the vote. */
  tick(page: Client, epoch: string, yes: boolean): void {
    page.userData = { ...page.userData, votes: true };
    const userId = userOf(page);
    this.known.add(userId);
    this.ticks.delete(userId);
    const from = this.seats((seat) => this.holds.has(seat.userId)).map((seat) => this.votesFrom(seat));
    const counts = this.decides && epoch === this.state.epoch && Date.now() >= Math.min(...from);
    if (yes && counts && this.voters.some((seat) => seat.userId === userId)) this.ticks.add(userId);
  }

  /** Whom the match goes on without now, and the news for the pages if there is any. */
  update(): { goOnWithout: SeatState[]; news?: object } {
    const away = this.isOpen ? this.seats((seat) => this.holds.has(seat.userId)) : [];
    // Somebody is back, or was given up: the ones who voted did not know that.
    if (this.missing.some((userId) => !away.some((seat) => seat.userId === userId))) this.ticks.clear();
    this.missing = away.map((seat) => seat.userId);
    const voters = away.length > 0 ? this.voters : [];
    const blinked = away.some(
      ({ userId }) => this.known.has(userId) && Date.now() - this.holds.get(userId)! < VOTER_GRACE_MS,
    );
    const goOn = !blinked && voters.length > 0 && voters.every((seat) => this.ticks.has(seat.userId));
    const goOnWithout = goOn ? away.filter((seat) => Date.now() >= this.votesFrom(seat)) : [];
    if (goOnWithout.length > 0) return { goOnWithout };
    const news = {
      epoch: this.state.epoch,
      away: away.map(({ userId, name }) => ({ userId, name })),
      voters: voters.map(({ userId, name }) => ({ userId, name, yes: this.ticks.has(userId) })),
      opensAt: away.length > 0 ? Math.min(...away.map((seat) => this.votesFrom(seat))) : 0,
    };
    const told = away.length > 0 ? JSON.stringify(news) : '';
    const isNews = told !== this.told || (this.hasNewPage && told !== '');
    this.hasNewPage = false;
    if (!isNews) return { goOnWithout };
    this.told = told;
    return { goOnWithout, news };
  }

  /** A page has come in that has heard nothing yet. */
  tellAgain(): void {
    this.hasNewPage = true;
  }
}
