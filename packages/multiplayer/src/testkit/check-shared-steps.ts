import type { MultiplayerManifest } from '../manifest.js';
import type { SharedStepsGame } from '../play.js';
import { type Check, fill, must, same, seated, startMatch } from './check.js';
import { networkChecks } from './check-network.js';
import type { Lab, LabOptions, LabPlayer, MakeLab } from './lab.js';
import { BAD_LINK } from './network.js';
import { SharedStepsRunner } from './run-shared-steps.js';

export interface SharedStepsSubject {
  readonly manifest: MultiplayerManifest;
  /** A new game whose `input` plays by itself, differently for each `bot`. */
  game(bot: number): SharedStepsGame;
}

interface Device {
  readonly player: LabPlayer;
  readonly runner: SharedStepsRunner;
  /** The digest after each step. After a copy, a step counts as it was played last. */
  readonly digests: Map<number, number>;
}

type Begin = (count: number, options?: LabOptions) => Promise<{ lab: Lab; devices: Device[] }>;

function device(lab: Lab, subject: SharedStepsSubject, player: LabPlayer, bot: number): Device {
  const digests = new Map<number, number>();
  const stepped = (step: number, digest: number) => void digests.set(step, digest);
  const runner = new SharedStepsRunner(player.session, subject.game(bot), subject.manifest, stepped);
  lab.onFrame(() => runner.frame(), player);
  return { player, runner, digests };
}

/** Every device with the same digest after every step that both have played, and nobody left behind. */
function mustAgree(devices: readonly Device[], fromStep: number): void {
  const [first, ...others] = devices;
  must(first!.runner.step >= fromStep, `the match stands at step ${first!.runner.step}, before ${fromStep}`);
  for (const { player, runner, digests } of others) {
    const apart = Math.abs(runner.step - first!.runner.step);
    must(apart < 60, `${player.name} is ${apart} steps away from the first player`);
    for (const [step, digest] of digests) {
      const expected = first!.digests.get(step);
      must(expected === undefined || expected === digest, `${player.name} plays another match since step ${step}`);
    }
    must(runner.repairs === 0, `${player.name} needed ${runner.repairs} repairs`);
  }
}

/** What a shared-steps game has to do, on a room that passes `sessionChecks`. */
export function sharedStepsChecks(subject: SharedStepsSubject, makeLab: MakeLab): Check[] {
  const begin: Begin = async (count, options) => {
    const lab = makeLab(subject.manifest, options);
    const devices = (await fill(lab, count)).map((player, index) => device(lab, subject, player, index + 1));
    await startMatch(
      lab,
      devices.map(({ player }) => player),
    );
    return { lab, devices };
  };
  const few = Math.max(2, subject.manifest.seats.min);
  const network = networkChecks(subject.manifest, async (options) => {
    const { lab, devices } = await begin(few, options);
    return {
      lab,
      players: devices.map(({ player }) => player),
      async mustPlayOn(ms) {
        const before = Math.max(...devices.map(({ runner }) => runner.step));
        await lab.run(ms);
        for (const { player, runner } of devices) must(runner.step > before, `${player.name} stands still`);
        mustAgree(devices, before);
      },
    };
  });
  return [
    ...playing(subject, begin, few),
    ...missing(subject, begin, few),
    ...watching(subject, begin, few),
    ...network,
  ];
}

function playing(subject: SharedStepsSubject, begin: Begin, few: number): Check[] {
  const most = subject.manifest.seats.max;
  return [
    {
      name: 'plays the same match on every device over a bad line',
      async run() {
        for (const seed of [1, 2, 3]) {
          const { lab, devices } = await begin(most, { link: BAD_LINK, seed });
          await lab.run(30_000);
          mustAgree(devices, 1_500);
        }
      },
    },
    {
      name: 'goes on the same way from a saved copy',
      async run() {
        const { lab, devices } = await begin(few);
        await lab.run(5_000);
        const original = devices[0]!.runner.game;
        const copied = subject.game(99);
        const seats = devices[0]!.player.session.match!.seats;
        copied.begin(
          { id: 'copy', seed: 12_345, seats },
          { mySeat: null, send: () => ({ ok: false, why: 'no-seat' }) },
        );
        copied.load(original.save());
        same(copied.digest(), original.digest(), 'the digest of the copy');
        const from = devices[0]!.runner.step;
        for (let step = from + 1; step <= from + 600; step += 1) {
          const inputs = new Map(seats.map((seat) => [seat, devices[seat]!.runner.game.input(step)] as const));
          original.step(step, inputs);
          copied.step(step, inputs);
          same(copied.digest(), original.digest(), `the digest ${step - from} steps later`);
        }
      },
    },
    {
      name: 'has no step beyond a pause, and the same match after it',
      async run() {
        const { lab, devices } = await begin(few, { link: BAD_LINK });
        await lab.run(3_000);
        devices[1]!.player.session.requestPause();
        await lab.run(4_000);
        const { step } = devices[0]!.player.session.clock();
        for (const { player, runner } of devices) same(runner.step, step, `where ${player.name} stands`);
        devices[1]!.player.session.requestResume();
        await lab.run(5_000);
        mustAgree(devices, step + 60);
      },
    },
  ];
}

function missing(subject: SharedStepsSubject, begin: Begin, few: number): Check[] {
  const most = subject.manifest.seats.max;
  const holdMs = subject.manifest.holdSeatSeconds * 1_000;
  const checks: Check[] = [
    {
      name: 'waits for a player who is away, and is one match after the return',
      async run() {
        for (const missing of [0, 1]) {
          const { lab, devices } = await begin(few, { link: BAD_LINK });
          await lab.run(3_000);
          devices[missing]!.player.cut();
          await lab.run(holdMs / 2);
          const stood = devices[1 - missing]!.runner.step;
          devices[missing]!.player.restore();
          await lab.run(6_000);
          mustAgree(devices, stood + 60);
        }
      },
    },
    {
      name: 'is one match again when the player with the only copy is lost before giving it',
      async run() {
        for (let waited = 60; waited <= 160; waited += 10) {
          const { lab, devices } = await begin(few, { link: { delayMs: 40, jitterMs: 0, lossPct: 0 } });
          await lab.run(3_000);
          devices[1]!.player.cut();
          await lab.run(150);
          devices[1]!.player.restore();
          await lab.run(waited);
          devices[0]!.player.cut();
          await lab.run(1_000);
          const stood = devices[1]!.runner.step;
          devices[0]!.player.restore();
          await lab.run(6_000);
          mustAgree(devices, stood + 60);
        }
      },
    },
    {
      name: 'is one match again after everybody was away at once',
      async run() {
        for (const seed of [1, 2, 3, 4, 5, 6]) {
          const { lab, devices } = await begin(most, { link: BAD_LINK, seed });
          await lab.run(3_000);
          for (const { player } of devices) {
            player.cut();
            await lab.run(40);
          }
          await lab.run(2_000);
          const stood = devices[0]!.runner.step;
          for (const { player } of seed % 2 === 0 ? devices : [...devices].reverse()) {
            player.restore();
            await lab.run(seed * 20);
          }
          await lab.run(6_000);
          mustAgree(devices, stood + 60);
        }
      },
    },
  ];
  if (most < 3) return checks;
  checks.push({
    name: 'goes on without a player who left or did not come back',
    async run() {
      const { lab, devices } = await begin(3, { link: BAD_LINK });
      await lab.run(3_000);
      devices[0]!.player.cut();
      await lab.run(holdMs + 5_000);
      const stood = devices[1]!.runner.step;
      await lab.run(3_000);
      mustAgree(devices.slice(1), stood + 60);
      devices[2]!.player.session.leave();
      await lab.run(3_000);
      must(devices[1]!.runner.step > stood + 200, 'the last player stands still');
    },
  });
  return checks;
}

function watching(subject: SharedStepsSubject, begin: Begin, few: number): Check[] {
  if (subject.manifest.lateJoin !== 'watch') return [];
  return [
    {
      name: 'shows a watcher who comes later the same match',
      async run() {
        const { lab, devices } = await begin(few, { link: BAD_LINK });
        await lab.run(3_000);
        const watcher = device(lab, subject, await seated(lab, 'watcher'), 77);
        const joined = devices[0]!.runner.step;
        await lab.run(5_000);
        must(watcher.digests.size > 200, 'the watcher sees nothing');
        mustAgree([...devices, watcher], joined + 200);
      },
    },
  ];
}
