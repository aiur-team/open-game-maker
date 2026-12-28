import type { RoomClientMessage, RoomServerMessage } from '@ogm/contracts/browser';

import type { RoomStore, RoomStoreApi } from './room-store';

/** What the room says about a match that stands still: who paused it, who is missing, and when it goes on. */
export class MatchPause {
  private timer?: ReturnType<typeof setTimeout>;
  private canVote = false;

  constructor(
    private readonly store: RoomStoreApi,
    private readonly now: () => number,
    private readonly send: (message: RoomClientMessage) => void,
  ) {}

  /** A new connection. The room tells every page that comes in who is missing, and nothing when nobody is. */
  connected(): void {
    this.canVote = false;
    this.store.setState({ matchAway: undefined });
  }

  /** True when the message was one of these. */
  receive(message: RoomServerMessage): boolean {
    switch (message.t) {
      case 'match.pause':
        this.cancel();
        this.store.setState({ matchPause: { by: message.by, name: message.name, resumeAt: 0 } });
        return true;
      case 'match.away': {
        const { epoch, away, voters, opensAt } = message;
        this.store.setState({ matchAway: away.length > 0 ? { epoch, away, voters, opensAt } : undefined });
        // Says that this page can vote. The room waits for the tick of no page that cannot.
        if (away.length > 0 && !this.canVote) this.send({ t: 'match.away.vote', epoch, yes: false });
        this.canVote ||= away.length > 0;
        return true;
      }
      case 'match.resume': {
        const current = this.store.getState().matchPause;
        if (current === undefined) return true;
        this.store.setState({ matchPause: { ...current, resumeAt: message.at } });
        this.schedule(message.at);
        return true;
      }
      case 'net.seats': {
        // A missing player's seat forfeits once the others voted to go on without him.
        const { matchPause, matchAway } = this.store.getState();
        const gone = matchAway?.away.filter(({ userId }) =>
          message.seats.some((seat) => seat.userId === userId && seat.forfeited),
        );
        if (matchPause && gone?.length)
          this.store.setState({ matchPause: { ...matchPause, without: gone.map(({ name }) => name) } });
        return false;
      }
      case 'match.resumed':
        this.cancel();
        this.store.setState({ matchPause: undefined });
        return true;
      default:
        return false;
    }
  }

  /** The pause the room's state names. The state knows no `without`: the vote's names stay for this same pause. */
  fromState(by: string, name: string, resumeAt: number): NonNullable<RoomStore['matchPause']> {
    const kept = this.store.getState().matchPause;
    return { by, name, resumeAt, ...(kept?.by === by && kept.without && { without: kept.without }) };
  }

  schedule(at: number): void {
    this.cancel();
    const delay = Math.max(0, at - (this.now() + (this.store.getState().serverOffsetMs ?? 0)));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.store.getState().matchPause?.resumeAt === at) this.store.setState({ matchPause: undefined });
    }, delay);
  }

  cancel(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
