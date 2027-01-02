import { expect, it } from 'vitest';

import { fill, startMatch } from '../src/testkit/check.js';
import {
  BAD_LINK,
  lanternPath,
  lanternPathManifest,
  memoryLab,
  OneLeadsRunner,
  paperBoats,
  paperBoatsManifest,
  SharedStepsRunner,
} from '../src/testkit/index.js';
import type { Lab, LabPlayer } from '../src/testkit/lab.js';
import { type LinkQuality, randomFrom } from '../src/testkit/network.js';

/** 200 is the goal of #4142: CI plays that many when this package changes. Fewer take a few seconds in every test run. */
// eslint-disable-next-line no-restricted-properties -- CI asks for more matches with it
const MATCHES = Number(process.env.OGM_LAB_MATCHES ?? 20);
const MOBILE_LINK: LinkQuality = { delayMs: 90, jitterMs: 40, lossPct: 4 };

/** What goes wrong for one player, and what ends it. */
const TROUBLES: readonly (readonly [(player: LabPlayer) => void, (player: LabPlayer) => void])[] = [
  [(player) => player.cut(), (player) => player.restore()],
  [(player) => player.cut(), (player) => player.restore(MOBILE_LINK)],
  [(player) => player.cut(), (player) => player.restore(BAD_LINK)],
  [(player) => player.sleep(), (player) => player.wake()],
];

/** Half a minute in which phones sleep and connections break and change, one or several at a time; then a quiet moment. */
async function trouble(lab: Lab, players: readonly LabPlayer[], seed: number): Promise<void> {
  const random = randomFrom(seed);
  const back = new Map<LabPlayer, { readonly until: number; readonly end: (player: LabPlayer) => void }>();
  for (let tenth = 0; tenth < 300; tenth += 1) {
    for (const player of players) {
      const trouble = back.get(player);
      if (!trouble && random() < 0.01) {
        const [begin, end] = TROUBLES[Math.floor(random() * TROUBLES.length)]!;
        begin(player);
        back.set(player, { until: tenth + 1 + Math.floor(random() * 60), end });
      } else if (trouble && tenth >= trouble.until) {
        trouble.end(player);
        back.delete(player);
      }
    }
    await lab.run(100);
  }
  for (const [player, { end }] of back) end(player);
  await lab.run(8_000);
}

it(`plays ${MATCHES} troubled matches of shared steps without one that splits or stands still`, async () => {
  for (let seed = 1; seed <= MATCHES; seed += 1) {
    const lab = memoryLab(lanternPathManifest, { link: BAD_LINK, seed });
    const players = await fill(lab, 2 + (seed % 3));
    const digests = players.map(() => new Map<number, number>());
    const runners = players.map(({ session }, index) => {
      const stepped = (step: number, digest: number) => void digests[index]!.set(step, digest);
      const runner = new SharedStepsRunner(session, lanternPath(seed * 10 + index), lanternPathManifest, stepped);
      lab.onFrame(() => runner.frame(), players[index]);
      return runner;
    });
    await startMatch(lab, players);
    await trouble(lab, players, seed);
    const before = runners.map(({ step }) => step);
    /* Two losses in a row on mobile data hold everybody up for about a second. */
    await lab.run(4_000);
    const what = `match ${seed}`;
    runners.forEach(({ step }, index) => expect(step, what).toBeGreaterThan(before[index]! + 90));
    const last = Math.min(...runners.map(({ step }) => step));
    expect(new Set(digests.map((each) => each.get(last))).size, what).toBe(1);
    expect(
      runners.map(({ repairs }) => repairs),
      what,
    ).toEqual(runners.map(() => 0));
  }
}, 300_000);

it(`plays ${MATCHES} troubled matches that one leads without one that splits or stands still`, async () => {
  for (let seed = 1; seed <= MATCHES; seed += 1) {
    const lab = memoryLab(paperBoatsManifest, { link: BAD_LINK, seed });
    const players = await fill(lab, 2 + (seed % 3));
    const games = players.map((_player, index) => paperBoats(seed * 10 + index));
    const runners = players.map(({ session }, index) => {
      const runner = new OneLeadsRunner(session, games[index]!, paperBoatsManifest);
      lab.onFrame(() => runner.frame(), players[index]);
      return runner;
    });
    await startMatch(lab, players);
    await trouble(lab, players, seed);
    const what = `match ${seed}`;
    const before = JSON.stringify(games[0]!.pond);
    await lab.run(2_000);
    expect(JSON.stringify(games[0]!.pond), what).not.toBe(before);
    expect(runners.filter(({ leads }) => leads).length, what).toBe(1);
    players[0]!.session.requestPause();
    await lab.run(4_000);
    expect(new Set(games.map(({ pond }) => JSON.stringify(pond))).size, what).toBe(1);
  }
}, 300_000);
