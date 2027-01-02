import type { Client } from '@colyseus/core';
import type { RoomGrant } from '@ogm/contracts';

import { resumed, tickAt } from './epoch.js';
import { isOpen, userOf } from './left-behind.js';
import type { GameRoomState } from './state.js';

/** A living page is heard at least once a second while a match runs, by its ping. */
const SILENT_MS = 2_000;
/** What was on its way when another page joined does not prove that this one still lives. */
const IN_FLIGHT_MS = 500;

type Seen = { joinedAt: number; heardAt: number; chosenAt: number };

/**
 * Which page of a player plays, when he has several in sight (#4008). Two pages on one seat would both send moves, and
 * then everybody plays what reached him first.
 *
 * It is the page that plays already, until he chooses another one: with Resume, Ready or the start, or by joining with a
 * paired device. A page that joins gets the seat from one that is silent since, because that is how a reconnect looks.
 * The others are `aside`: they stand still, and nobody waits for them or listens to them.
 */
export class PlayedPages {
  private readonly seen = new WeakMap<Client, Seen>();

  /** `pages`: those of the players who have a seat in the match. `stopped`: the sessions that stand at its common stop. */
  constructor(
    private readonly state: GameRoomState,
    private readonly pages: () => readonly Client[],
    private readonly stopped: Set<string>,
    private readonly sendMatch: (page: Client) => void,
  ) {}

  joined(page: Client): void {
    const now = Date.now();
    const isDevice = (page.auth as RoomGrant).deviceId !== undefined;
    this.seen.set(page, { joinedAt: now, heardAt: now, chosenAt: isDevice ? now : 0 });
  }

  heard(page: Client): void {
    this.of(page).heardAt = Date.now();
  }

  chosen(page: Client): void {
    this.of(page).chosenAt = Date.now();
  }

  /** Gives every seat to one page. `again` tells the ones that are aside already once more. True when a seat changed hands. */
  settle(again = false): boolean {
    let changed = false;
    for (const user of new Set(this.pages().map(userOf))) {
      const own = this.pages().filter((page) => userOf(page) === user && isOpen(page));
      const [played, ...others] = own.sort((left, right) => this.compare(left, right, own));
      if (played?.userData?.aside) {
        played.userData = { ...played.userData, aside: false };
        // He stays with this page, also when the other one is heard again.
        this.chosen(played);
        this.play(played);
        changed = true;
      }
      // One that he has left draws no frame, and comes back with a choice.
      for (const page of others.filter((other) => !other.userData?.away)) {
        const isNew = !page.userData?.aside;
        page.userData = { ...page.userData, aside: true };
        if (isNew || again) this.hold(page);
        changed ||= isNew;
      }
    }
    return changed;
  }

  /** The match is over, and no page is aside any more. */
  release(): void {
    for (const page of this.pages().filter(({ userData }) => userData?.aside)) {
      page.userData = { ...page.userData, aside: false };
      page.send('net.resume', resumed(this.state));
      page.send('match.resumed', {});
    }
  }

  /** It stands still, and the card of a pause offers his own Resume, which brings the match to it. */
  private hold(page: Client): void {
    const { epoch, startAt, matchPausedBy } = this.state;
    const { sub: by, name } = page.auth as RoomGrant;
    this.stopped.delete(page.sessionId);
    page.send('net.pause', { epoch, tick: tickAt(this.state, Date.now()), startAt });
    if (matchPausedBy === '') page.send('match.pause', { by, name });
  }

  private play(page: Client): void {
    const { matchPausedBy: by, matchPauseName: name } = this.state;
    page.send('net.resume', resumed(this.state));
    this.sendMatch(page);
    if (by === '') page.send('match.resumed', {});
    else page.send('match.pause', { by, name });
  }

  private of(page: Client): Seen {
    return this.seen.get(page) ?? { joinedAt: 0, heardAt: 0, chosenAt: 0 };
  }

  private compare(left: Client, right: Client, own: readonly Client[]): number {
    const a = this.of(left);
    const b = this.of(right);
    return (
      Number(left.userData?.away === true) - Number(right.userData?.away === true) ||
      Number(this.isSilent(a, own)) - Number(this.isSilent(b, own)) ||
      b.chosenAt - a.chosenAt ||
      a.joinedAt - b.joinedAt
    );
  }

  private isSilent(seen: Seen, own: readonly Client[]): boolean {
    const isLater = ({ joinedAt }: Seen) => joinedAt > seen.joinedAt && seen.heardAt < joinedAt + IN_FLIGHT_MS;
    return Date.now() - seen.heardAt > SILENT_MS && own.some((page) => isLater(this.of(page)));
  }
}
