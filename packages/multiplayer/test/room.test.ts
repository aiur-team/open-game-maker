import { describe, expect, it } from 'vitest';

import { manifestProblems, type MultiplayerManifest } from '../src/index.js';
import { fill, startMatch } from '../src/testkit/check.js';
import { BAD_LINK, memoryLab, OneLeadsRunner, paperBoats, paperBoatsManifest } from '../src/testkit/index.js';
import type { MemorySession } from '../src/testkit/memory-session.js';

describe('the room in memory', () => {
  it('checks size and rate itself, also for a device that does not', async () => {
    const lab = memoryLab(paperBoatsManifest);
    const players = await fill(lab, 2);
    await startMatch(lab, players);
    const sizes: number[] = [];
    players[1]!.session.on('message', ({ data }) => sizes.push(data.length));
    const sender = players[0]!.session as MemorySession;
    sender.sendUnchecked('buoy', new Uint8Array(17));
    sender.sendUnchecked('unknown', new Uint8Array(1));
    for (let count = 0; count < 200; count += 1) sender.sendUnchecked('buoy', new Uint8Array(16));
    await lab.run(1_000);
    /* 20 a second, and up to three seconds at once after a bad moment on the line. */
    expect(sizes).toEqual(Array.from({ length: 60 }, () => 16));
    sizes.length = 0;
    await lab.run(3_000);
    for (let count = 0; count < 200; count += 1) sender.sendUnchecked('buoy', new Uint8Array(16), 1);
    await lab.run(1_000);
    expect(sizes).toHaveLength(60);
  });

  it('lets nobody in whose network is still down', async () => {
    const begin = async () => {
      const lab = memoryLab(paperBoatsManifest);
      const players = await fill(lab, 2);
      await startMatch(lab, players);
      const heard: string[] = [];
      players[1]!.session.on('connection', ({ connected }) => heard.push(connected ? 'back' : 'lost'));
      players[1]!.session.on('closed', ({ why }) => heard.push(why));
      return { lab, player: players[1]!, heard };
    };
    const slept = await begin();
    slept.player.cut();
    slept.player.sleep();
    await slept.lab.run(500);
    slept.player.wake();
    await slept.lab.run(3_000);
    expect(slept.heard).toEqual(['lost']);

    const restarted = await begin();
    await restarted.lab.restart();
    await restarted.lab.run(500);
    restarted.player.cut();
    await restarted.lab.run(5_000);
    expect(restarted.heard).toEqual(['lost']);
    restarted.player.restore();
    await restarted.lab.run(500);
    expect(restarted.heard).toEqual(['lost', 'room-closed']);
  });

  it('does the same in every run', async () => {
    const play = async () => {
      const lab = memoryLab(paperBoatsManifest, { link: BAD_LINK, seed: 5 });
      const players = await fill(lab, 3);
      const games = players.map(({ session }, index) => {
        const game = paperBoats(index);
        const runner = new OneLeadsRunner(session, game, paperBoatsManifest);
        lab.onFrame(() => runner.frame());
        return game;
      });
      await startMatch(lab, players);
      await lab.run(5_000);
      return games.map(({ pond }) => pond);
    };
    expect(await play()).toEqual(await play());
  });

  it("moves a player's own boat ahead of what the leader said", async () => {
    const lab = memoryLab(paperBoatsManifest, { link: BAD_LINK });
    const players = await fill(lab, 2);
    const games = [paperBoats(1), paperBoats(2)];
    games.forEach((game, index) => {
      const runner = new OneLeadsRunner(players[index]!.session, game, paperBoatsManifest);
      lab.onFrame(() => runner.frame());
    });
    await startMatch(lab, players);
    await lab.run(1_000);
    const shown = games[1]!.pond.boats[1]!;
    const own = games[1]!.ownBoat!;
    const real = games[0]!.pond.boats[1]!;
    const apart = (left: typeof own, right: typeof own) => Math.hypot(left.x - right.x, left.y - right.y);
    expect(apart(shown, real)).toBeGreaterThan(1);
    expect(apart(own, shown)).toBeGreaterThan(apart(real, shown));
  });
});

it('uses the inputs of the others under a new leader', async () => {
  const lab = memoryLab(paperBoatsManifest, { link: BAD_LINK });
  const players = await fill(lab, 3);
  const games = [paperBoats(1), paperBoats(2), paperBoats(3)];
  games.forEach((game, index) => {
    const runner = new OneLeadsRunner(players[index]!.session, game, paperBoatsManifest);
    lab.onFrame(() => runner.frame());
  });
  await startMatch(lab, players);
  await lab.run(2_000);
  players[0]!.session.leave();
  await lab.run(1_000);
  const before = { ...games[1]!.pond.boats[2]! };
  await lab.run(1_000);
  const after = games[1]!.pond.boats[2]!;
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(5);
  expect(Object.keys(games[1]!.pond.boats)).toEqual(['1', '2']);
});

describe('manifestProblems', () => {
  it('allows only the step rate that the live room has', () => {
    const atRate = (stepsPerSecond: number): MultiplayerManifest => ({
      ...paperBoatsManifest,
      play: { ...paperBoatsManifest.play, stepsPerSecond },
    });
    expect(manifestProblems(atRate(60))).toEqual([]);
    expect(manifestProblems(atRate(30))).toEqual(['play.stepsPerSecond must be 60']);
    expect(manifestProblems(atRate(120))).toEqual(['play.stepsPerSecond must be 60']);
  });

  it('finds nothing wrong with a good one', () => {
    expect(manifestProblems(paperBoatsManifest)).toEqual([]);
  });

  it('says what is wrong', () => {
    const wrong: MultiplayerManifest = {
      version: 1,
      seats: { min: 3, max: 2 },
      play: { way: 'shared-steps', stepsPerSecond: 60, inputDelaySteps: 3 },
      lateJoin: 'play',
      holdSeatSeconds: 60,
      channels: { $input: { delivery: 'newest-wins', maxBytes: 0, perSecond: 1 } },
    };
    expect(manifestProblems(wrong)).toEqual([
      'seats.min must be a whole number from 1 to seats.max',
      "lateJoin 'play' needs the way 'one-leads'",
      "channel $input: names with $ are the module's",
      'channel $input: maxBytes must be a whole number from 1 to 65536',
    ]);
    expect(() => memoryLab(wrong)).toThrow('The manifest is not valid');
  });
});
