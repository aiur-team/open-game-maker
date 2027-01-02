import type { MultiplayerManifest } from '../manifest.js';
import { type Check, must, same, statusOf } from './check.js';
import type { Lab, LabOptions, LabPlayer } from './lab.js';
import { BAD_LINK, type LinkQuality } from './network.js';

/** A weak mobile network: slower and less steady than `BAD_LINK`. */
const MOBILE_LINK: LinkQuality = { delayMs: 90, jitterMs: 40, lossPct: 4 };
/** The goals of #4142. */
const AWAY_MS = 20_000;
const BACK_WITHIN_MS = 5_000;
const RESTARTED_WITHIN_MS = 10_000;
/** By then a room knows that a phone sleeps. */
const NOTICED_MS = 5_000;

export interface RunningMatch {
  readonly lab: Lab;
  readonly players: readonly LabPlayer[];
  /** Throws unless every device plays on now, within `ms`, and all of them have the same match. */
  mustPlayOn(ms: number): Promise<void>;
}

/** What a phone in a pocket, another network and a restarted server must not break, for both ways to play. */
export function networkChecks(
  { holdSeatSeconds, play }: MultiplayerManifest,
  begin: (options: LabOptions) => Promise<RunningMatch>,
): Check[] {
  /** Returns the function that tells whether everybody is still where they were. */
  const remember = (players: readonly LabPlayer[]) => {
    const before = players.map(({ session }) => [session.mySeat, session.match?.id]);
    return () => {
      for (const { name, session } of players) same(statusOf(session, session.mySeat), 'here', `the seat of ${name}`);
      same(
        players.map(({ session }) => [session.mySeat, session.match?.id]),
        before,
        'seats and matches',
      );
    };
  };
  /* Where a match ends with its leader, only another player can be away for long. */
  const movers = play.way === 'one-leads' && play.whenLeaderLeaves === 'end-match' ? [1] : [0, 1];
  return [
    {
      name: 'takes a phone that slept back into its seat within 5 seconds',
      async run() {
        for (const sleeper of movers) {
          const { lab, players, mustPlayOn } = await begin({ link: BAD_LINK });
          await lab.run(3_000);
          const mustBeWhereTheyWere = remember(players);
          const other = players[1 - sleeper]!.session;
          players[sleeper]!.sleep();
          const asleepMs = Math.min(AWAY_MS, holdSeatSeconds * 1_000);
          await lab.run(asleepMs);
          const seen = statusOf(other, players[sleeper]!.session.mySeat);
          if (asleepMs >= NOTICED_MS) same(seen, 'away', 'the seat of a phone that sleeps');
          players[sleeper]!.wake();
          await lab.run(BACK_WITHIN_MS - 1_000);
          mustBeWhereTheyWere();
          await mustPlayOn(1_000);
        }
      },
    },
    {
      name: 'catches up after a phone slept for a moment',
      async run() {
        for (const sleeper of movers) {
          const { lab, players, mustPlayOn } = await begin({ link: BAD_LINK });
          await lab.run(3_000);
          const mustBeWhereTheyWere = remember(players);
          players[sleeper]!.sleep();
          await lab.run(1_000);
          players[sleeper]!.wake();
          await lab.run(2_000);
          mustBeWhereTheyWere();
          await mustPlayOn(1_000);
        }
      },
    },
    {
      name: 'goes on when a player changes from wifi to mobile data',
      async run() {
        for (const mover of movers) {
          const { lab, players, mustPlayOn } = await begin({ link: BAD_LINK });
          await lab.run(3_000);
          const mustBeWhereTheyWere = remember(players);
          players[mover]!.cut();
          await lab.run(1_500);
          players[mover]!.restore(MOBILE_LINK);
          await lab.run(BACK_WITHIN_MS - 1_000);
          mustBeWhereTheyWere();
          await mustPlayOn(1_000);
        }
      },
    },
    {
      name: 'plays on or says that the match is over within 10 seconds when the server restarts',
      async run() {
        const { lab, players, mustPlayOn } = await begin({ link: BAD_LINK });
        await lab.run(3_000);
        const mustBeWhereTheyWere = remember(players);
        const told = new Set<string>();
        for (const { name, session } of players) {
          session.on('end', () => told.add(name));
          session.on('closed', () => told.add(name));
        }
        await lab.restart();
        await lab.run(RESTARTED_WITHIN_MS - 1_000);
        if (told.size === 0) {
          mustBeWhereTheyWere();
          return mustPlayOn(1_000);
        }
        for (const { name, session } of players) must(told.has(name) && !session.match, `${name} was told nothing`);
      },
    },
  ];
}
