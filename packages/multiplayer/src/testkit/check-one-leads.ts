import type { MultiplayerManifest } from '../manifest.js';
import type { OneLeadsGame } from '../play.js';
import { type Check, fill, must, same, seated, startMatch } from './check.js';
import { networkChecks, type RunningMatch } from './check-network.js';
import type { Lab, LabOptions, LabPlayer, MakeLab } from './lab.js';
import { BAD_LINK } from './network.js';
import { OneLeadsRunner } from './run-one-leads.js';

export interface OneLeadsSubject<Game extends OneLeadsGame = OneLeadsGame> {
  readonly manifest: MultiplayerManifest;
  /** A new game whose `input` plays by itself, differently for each `bot`. */
  game(bot: number): Game;
  /** The match in words, as this device has it from the leader: without what `predict` adds, and exact at `amount` 1. */
  facts(game: Game): string;
}

interface Device<Game extends OneLeadsGame> {
  readonly player: LabPlayer;
  readonly game: Game;
  readonly runner: OneLeadsRunner;
}

function device<Game extends OneLeadsGame>(
  lab: Lab,
  subject: OneLeadsSubject<Game>,
  player: LabPlayer,
  bot: number,
): Device<Game> {
  const game = subject.game(bot);
  const runner = new OneLeadsRunner(player.session, game, subject.manifest);
  lab.onFrame(() => runner.frame(), player);
  return { player, game, runner };
}

type Agree<Game extends OneLeadsGame> = (lab: Lab, devices: readonly Device<Game>[]) => Promise<void>;

function playsOn<Game extends OneLeadsGame>(
  subject: OneLeadsSubject<Game>,
  { lab, devices }: { lab: Lab; devices: readonly Device<Game>[] },
  mustAgree: Agree<Game>,
): RunningMatch {
  return {
    lab,
    players: devices.map(({ player }) => player),
    async mustPlayOn(ms) {
      const before = devices.map(({ game }) => subject.facts(game));
      await lab.run(ms);
      devices.forEach(({ player, game }, index) =>
        must(subject.facts(game) !== before[index], `${player.name} stands still`),
      );
      await mustAgree(lab, devices);
    },
  };
}

/** What a one-leads game has to do, on a room that passes `sessionChecks`. */
export function oneLeadsChecks<Game extends OneLeadsGame>(subject: OneLeadsSubject<Game>, makeLab: MakeLab): Check[] {
  const { play, holdSeatSeconds, lateJoin, seats } = subject.manifest;
  if (play.way !== 'one-leads') throw new Error('The manifest does not say one-leads');
  const begin = async (count: number, options?: LabOptions) => {
    const lab = makeLab(subject.manifest, options);
    const devices = (await fill(lab, count)).map((player, index) => device(lab, subject, player, index + 1));
    await startMatch(
      lab,
      devices.map(({ player }) => player),
    );
    return { lab, devices };
  };
  /** Stops the match and compares what everybody sees. */
  const mustAgree: Agree<Game> = async (lab, devices) => {
    const { session } = devices[0]!.player;
    session.requestPause();
    await lab.run(4_000);
    const leader = devices.find(({ runner }) => runner.leads);
    must(leader !== undefined, 'nobody leads');
    for (const { player, game } of devices) same(subject.facts(game), subject.facts(leader.game), player.name);
    session.requestResume();
    await lab.run(2_000);
  };
  const few = Math.max(2, seats.min);
  const leaderGoneMs = (play.leaderAwaySeconds + 1) * 1_000;

  const checks: Check[] = [
    ...networkChecks(subject.manifest, async (options) => playsOn(subject, await begin(few, options), mustAgree)),
    {
      name: 'shows everybody the match of the leader over a bad line',
      async run() {
        for (const seed of [1, 2, 3]) {
          const { lab, devices } = await begin(seats.max, { link: BAD_LINK, seed });
          const before = subject.facts(devices[1]!.game);
          await lab.run(10_000);
          must(subject.facts(devices[1]!.game) !== before, 'the match stands still');
          await mustAgree(lab, devices);
        }
      },
    },
    {
      name: 'keeps the match for a player who was away',
      async run() {
        const { lab, devices } = await begin(few, { link: BAD_LINK });
        await lab.run(2_000);
        devices[1]!.player.cut();
        await lab.run((holdSeatSeconds * 1_000) / 2);
        devices[1]!.player.restore();
        await lab.run(2_000);
        await mustAgree(lab, devices);
      },
    },
  ];
  if (lateJoin !== 'refuse' && seats.max > few) {
    checks.push({
      name: 'shows the match to somebody who comes later',
      async run() {
        const { lab, devices } = await begin(few, { link: BAD_LINK });
        await lab.run(3_000);
        const late = device(lab, subject, await seated(lab, 'late'), 77);
        await lab.run(3_000);
        await mustAgree(lab, [...devices, late]);
      },
    });
  }
  if (play.whenLeaderLeaves === 'end-match') return checks;
  return [
    ...checks,
    {
      name: 'takes a match over exactly as the snapshot has it',
      async run() {
        const { lab, devices } = await begin(few);
        await lab.run(5_000);
        const next = subject.game(99);
        const { match } = devices[0]!.player.session;
        next.begin(match!, { mySeat: 1, send: () => ({ ok: true }) });
        next.takeOver?.(devices[0]!.game.snapshot());
        same(subject.facts(next), subject.facts(devices[0]!.game), 'the match after takeOver');
      },
    },
    {
      name: 'goes on under a new leader from the last snapshot, and takes the old one back as a player',
      async run() {
        const { lab, devices } = await begin(Math.max(few, Math.min(3, seats.max)), { link: BAD_LINK });
        await lab.run(3_000);
        devices[0]!.player.cut();
        await lab.run(leaderGoneMs);
        must(devices[1]!.runner.leads, 'the next player does not lead');
        const before = subject.facts(devices[1]!.game);
        await lab.run(2_000);
        must(subject.facts(devices[1]!.game) !== before, 'the match stands still under the new leader');
        devices[0]!.player.restore();
        await lab.run(3_000);
        must(!devices[0]!.runner.leads, 'the old leader leads again');
        await mustAgree(lab, devices);
      },
    },
  ];
}
