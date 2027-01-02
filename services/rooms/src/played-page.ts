import type { Client } from '@colyseus/core';
import type { RoomGrant } from '@ogm/contracts';

import { resumed, tickAt } from './epoch.js';
import { isOpen, userOf } from './left-behind.js';
import type { GameRoomState } from './state.js';

const deviceOf = (page: Client) => (page.auth as RoomGrant).deviceId;

/** A living page is heard at least once a second while a match runs, by its ping. */
const SILENT_MS = 1_500;
/** What was on its way when another page joined does not prove that this one still lives. */
const IN_FLIGHT_MS = 100;

/** `chosenAt` is 0 while he has not chosen this page since it was put aside. */
type Seen = { joinedAt: number; heardAt: number; chosenAt: number };

/**
 * Which page of a player plays, when he has several in sight (#4008). Two pages on one seat would both send moves, and
 * then everybody plays what reached him first.
 *
 * It is the page that plays already, until he chooses another one: with Resume, Ready or the start, or with a paired
 * device that joins. The others are `aside`: they stand still, and nobody waits for them or listens to them.
 *
 * A page whose network has changed joins while the room still holds its dead connection, and looks like a second page.
 * So a page that joins plays at once, and stands aside only when the one before it is heard again.
 */
export class PlayedPages {
  private readonly seen = new WeakMap<Client, Seen>();
  /** The paired devices that were there when the match began, or came in since. One that connects again is no choice. */
  private devices = new Set<string | undefined>();

  /** `pages`: those of the players who have a seat in the match. `stopped`: the sessions that stand at its common stop. */
  constructor(
    private readonly state: GameRoomState,
    private readonly pages: () => readonly Client[],
    private readonly stopped: Set<string>,
    private readonly sendMatch: (page: Client) => void,
  ) {}

  /** A match begins, and this page has started it. */
  begin(page: Client): void {
    this.devices = new Set(this.pages().map(deviceOf));
    this.chosen(page);
  }

  /** Returns the time after which it is certain whether another page of his still lives. */
  joined(page: Client): number {
    const now = Date.now();
    const device = deviceOf(page);
    const isChoice = device !== undefined && !this.devices.has(device);
    this.devices.add(device);
    this.seen.set(page, { joinedAt: now, heardAt: now, chosenAt: isChoice ? now : 0 });
    return SILENT_MS;
  }

  /** True when this proves that the page lives beside a newer one that plays too. */
  heard(page: Client): boolean {
    const seen = this.of(page);
    const before = seen.heardAt;
    seen.heardAt = Date.now();
    if (page.userData?.aside) return false;
    return this.pages().some((other) => {
      const proofFrom = this.of(other).joinedAt + IN_FLIGHT_MS;
      return userOf(other) === userOf(page) && other !== page && before < proofFrom && seen.heardAt >= proofFrom;
    });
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
      if (played === undefined) continue;
      if (played.userData?.aside) {
        played.userData = { ...played.userData, aside: false };
        // He stays with this page, also when the other one is heard again.
        this.chosen(played);
        this.play(played);
        changed = true;
      }
      // One that he has left draws no frame, and comes back with a choice.
      for (const page of others.filter((other) => !other.userData?.away)) {
        const isNew = !page.userData?.aside;
        if (isNew && this.isOpenBetween(played, page)) continue;
        page.userData = { ...page.userData, aside: true };
        this.of(page).chosenAt = 0;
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
    const isIdle = (page: Client, { chosenAt }: Seen) => page.userData?.aside === true && chosenAt === 0;
    return (
      Number(left.userData?.away === true) - Number(right.userData?.away === true) ||
      Number(isIdle(left, a)) - Number(isIdle(right, b)) ||
      Number(this.isSilent(a, own)) - Number(this.isSilent(b, own)) ||
      b.chosenAt - a.chosenAt ||
      a.joinedAt - b.joinedAt
    );
  }

  /** Nothing has been heard of this page since a newer one that plays joined, for so long that it is gone. */
  private isSilent(seen: Seen, own: readonly Client[]): boolean {
    return own.some((page) => {
      const { joinedAt } = this.of(page);
      return !page.userData?.aside && this.isUnproven(seen, joinedAt) && Date.now() - joinedAt >= SILENT_MS;
    });
  }

  /** One of the two has just joined, and the other one may be its dead connection. */
  private isOpenBetween(played: Client, page: Client): boolean {
    const [older, newer] = [this.of(played), this.of(page)].sort((a, b) => a.joinedAt - b.joinedAt) as [Seen, Seen];
    const isChosen = Math.max(older.chosenAt, newer.chosenAt) >= newer.joinedAt;
    return !isChosen && this.isUnproven(older, newer.joinedAt) && Date.now() - newer.joinedAt < SILENT_MS;
  }

  private isUnproven(older: Seen, newerJoinedAt: number): boolean {
    return older.joinedAt < newerJoinedAt && older.heardAt < newerJoinedAt + IN_FLIGHT_MS;
  }
}
