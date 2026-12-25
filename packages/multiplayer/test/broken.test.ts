import { describe, expect, it } from 'vitest';

import type { OneLeadsGame, SharedStepsGame } from '../src/index.js';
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
    const lossy: MakeLab = (manifest, options) => {
      const lab = memoryLab(manifest, options);
      return {
        run: (ms) => lab.run(ms),
        onFrame: (frame) => lab.onFrame(frame),
        async join(name, joinOptions) {
          const answer = await lab.join(name, joinOptions);
          if (!answer.ok) return answer;
          const { session } = answer.player;
          const send = session.send.bind(session);
          let count = 0;
          session.send = (...message) => ((count += 1) % 50 === 0 ? { ok: true } : send(...message));
          return answer;
        },
      };
    };
    expect(await failures(sessionChecks(lossy))).toContain(
      'delivers every reliable message once and in order on a bad line',
    );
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
