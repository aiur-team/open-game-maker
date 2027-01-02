import { describe, expect, it } from 'vitest';

import type { OneLeadsGame, Session, SharedStepsGame } from '../src/index.js';
import type { Lab, LabPlayer } from '../src/testkit/lab.js';
import {
  lanternPath,
  lanternPathManifest,
  type MakeLab,
  memoryLab,
  oneLeadsChecks,
  paperBoats,
  paperBoatsManifest,
  sessionChecks,
  sharedStepsChecks,
  SharedStepsRunner,
} from '../src/testkit/index.js';
import { fill, startMatch } from '../src/testkit/check.js';

type Checks = ReturnType<typeof sessionChecks>;

async function failures(checks: Checks): Promise<string[]> {
  const failed: string[] = [];
  for (const { name, run } of checks) await run().catch(() => failed.push(name));
  return failed;
}

/** The room in memory with something changed at every device. */
const withSession =
  (change: (session: Session) => void): MakeLab =>
  (manifest, options) => {
    const lab = memoryLab(manifest, options);
    return {
      run: (ms) => lab.run(ms),
      onFrame: (frame, player) => lab.onFrame(frame, player),
      restart: () => lab.restart(),
      async join(name, joinOptions) {
        const answer = await lab.join(name, joinOptions);
        if (!answer.ok) return answer;
        change(answer.player.session);
        return answer;
      },
    };
  };

/* A kit that nothing fails proves nothing: each fault has to turn its own check red. */
describe('the checks notice', () => {
  const lantern = (change: (game: SharedStepsGame, bot: number) => Partial<SharedStepsGame>) =>
    failures(
      sharedStepsChecks(
        {
          manifest: lanternPathManifest,
          game: (bot) => {
            const game = lanternPath(bot);
            return { ...game, ...change(game, bot) };
          },
        },
        memoryLab,
      ),
    );

  it('a step that depends on the device', async () => {
    const failed = await lantern((game, bot) => ({
      step(step, inputs) {
        const other =
          step === 200 && bot === 2 ? new Map([...inputs].map(([seat]) => [seat, Uint8Array.of(1)])) : inputs;
        game.step(step, other);
      },
    }));
    expect(failed).toContain('plays the same match on every device over a bad line');
  });

  it('a copy that forgets something', async () => {
    const failed = await lantern((game) => ({
      load(copy) {
        const state = JSON.parse(new TextDecoder().decode(copy)) as { random: number };
        game.load(new TextEncoder().encode(JSON.stringify({ ...state, random: 7 })));
      },
    }));
    expect(failed).toContain('goes on the same way from a saved copy');
    expect(failed).not.toContain('plays the same match on every device over a bad line');
  });

  const boats = (change: (game: OneLeadsGame) => Partial<OneLeadsGame>) =>
    failures(
      oneLeadsChecks(
        {
          manifest: paperBoatsManifest,
          game: (bot) => {
            const game = paperBoats(bot);
            return { game, ...wrap(game), ...change(game) };
          },
          facts: ({ game }) => JSON.stringify(game.pond),
        },
        memoryLab,
      ),
    );

  it('a new leader who starts from nothing', async () => {
    const failed = await boats((game) => ({ takeOver: () => game.takeOver?.(null) }));
    expect(failed).toEqual(['takes a match over exactly as the snapshot has it']);
  });

  it('a snapshot that is never shown', async () => {
    const failed = await boats(() => ({ show: () => undefined }));
    expect(failed).toContain('shows everybody the match of the leader over a bad line');
  });

  it('a room that loses messages', async () => {
    const lossy = withSession((session) => {
      const send = session.send.bind(session);
      let count = 0;
      session.send = (...message) => ((count += 1) % 50 === 0 ? { ok: true } : send(...message));
    });
    expect(await failures(sessionChecks(lossy))).toContain(
      'delivers every reliable message once and in order on a bad line',
    );
  });

  it('a room that stays open although the leader refuses newcomers', async () => {
    const open = withSession((session) => (session.refuseNewcomers = () => undefined));
    expect(await failures(sessionChecks(open))).toEqual([
      'lets nobody new in while the leader refuses newcomers, but everybody back',
    ]);
  });

  it('a shim that takes a player who is here for one whose game has loaded', async () => {
    const early = withSession((session) => session.on('start', () => session.gameOpened()));
    expect(await failures(sessionChecks(early))).toEqual([
      'says whose game takes messages: not before it has loaded, and not after a break until it has again',
    ]);
  });
});

describe('the checks of a bad network notice', () => {
  it('a phone that never wakes, a connection that never comes back, and a server that says nothing after a restart', async () => {
    const withFault =
      (change: (players: readonly LabPlayer[]) => Partial<LabPlayer & Pick<Lab, 'restart'>>): MakeLab =>
      (manifest, options) => {
        const lab = memoryLab(manifest, options);
        const players: LabPlayer[] = [];
        return {
          run: (ms) => lab.run(ms),
          onFrame: (frame, player) => lab.onFrame(frame, player),
          restart: async () => (change(players).restart ?? (() => lab.restart()))(),
          async join(name, joinOptions) {
            const answer = await lab.join(name, joinOptions);
            if (answer.ok) players.push(Object.assign(answer.player, { ...answer.player, ...change(players) }));
            return answer;
          },
        };
      };
    const subject = { manifest: lanternPathManifest, game: lanternPath };
    const failed = async (change: Parameters<typeof withFault>[0]) =>
      (await failures(sharedStepsChecks(subject, withFault(change)))).join();
    expect(await failed(() => ({ wake: () => undefined }))).toMatch(/slept back into its seat.*slept for a moment/);
    expect(await failed(() => ({ restore: () => undefined }))).toContain('changes from wifi to mobile data');
    const silent = (players: readonly LabPlayer[]) => ({
      restart: async () => players.forEach((player) => player.cut()),
    });
    expect(await failed(silent)).toBe(
      'plays on or says that the match is over within 10 seconds when the server restarts',
    );
  });

  it('a server that puts another match in place of the old one and tells nobody', async () => {
    const replaced: MakeLab = (manifest, options) => {
      const lab = memoryLab(manifest, options);
      const players: LabPlayer[] = [];
      let silent = false;
      return {
        run: (ms) => lab.run(ms),
        onFrame: (frame, player) => lab.onFrame(frame, player),
        async restart() {
          silent = true;
          players[0]!.session.requestEnd();
          await lab.run(500);
          await startMatch(lab, players);
        },
        async join(name, joinOptions) {
          const answer = await lab.join(name, joinOptions);
          if (!answer.ok) return answer;
          const { session } = answer.player;
          const on = session.on.bind(session);
          session.on = (event, listener) =>
            on(event, (...heard) => (event === 'end' && silent ? undefined : listener(...heard)));
          players.push(answer.player);
          return answer;
        },
      };
    };
    const subject = { manifest: lanternPathManifest, game: lanternPath };
    expect(await failures(sharedStepsChecks(subject, replaced))).toEqual([
      'plays on or says that the match is over within 10 seconds when the server restarts',
    ]);
  });
});

function wrap(game: OneLeadsGame): OneLeadsGame {
  return {
    begin: (match, link) => game.begin(match, link),
    input: (step) => game.input(step),
    lead: (step, inputs) => game.lead(step, inputs),
    snapshot: () => game.snapshot(),
    show: (view) => game.show(view),
    predict: (latest, unseen) => game.predict?.(latest, unseen),
    takeOver: (latest) => game.takeOver?.(latest),
    message: (message) => game.message?.(message),
  };
}

it('repairs a device that went wrong with a copy of the leader', async () => {
  const lab = memoryLab(lanternPathManifest);
  const players = await fill(lab, 2);
  const games = [lanternPath(1), lanternPath(2)];
  const runners = players.map(({ session }, index) => {
    const runner = new SharedStepsRunner(session, games[index]!, lanternPathManifest);
    lab.onFrame(() => runner.frame());
    return runner;
  });
  await startMatch(lab, players);
  games[1]!.state.walkers[0]!.lit += 1;
  await lab.run(5_000);
  expect(runners.map(({ repairs }) => repairs)).toEqual([0, 1]);
  expect(games[1]!.state).toEqual(games[0]!.state);
  expect(runners[1]!.step).toBe(runners[0]!.step);
});
