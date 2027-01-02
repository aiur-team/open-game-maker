import type { ArenaPlacement } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { DEFAULT_DESIGN } from '../src/game.js';
import { musicToPlay } from '../src/music.js';
import { running } from './running.js';

const walker = (x: number, speed?: number, z = 0): ArenaPlacement => ({
  ...{ id: `walker-${x}`, enemy: 'walker', position: [x, 0, z] },
  ...(speed === undefined ? {} : { data: { speed } }),
});
const fights = async () => {
  const emit = vi.fn();
  const game = await running(emit);
  return {
    ...game,
    arena: (phase: 'edit' | 'play' | 'reset' | 'close', ...layout: ArenaPlacement[]) =>
      game.instance.editorArena!({ phase, layout }),
    walkers: () => game.controller.walkers().map(({ position }) => position.map((part) => Math.round(part * 10) / 10)),
    outcomes: () => emit.mock.calls.splice(0).map(([, { name, outcome }]) => outcome ?? name),
  };
};

it.each([
  [5, 1.27],
  [8, 3.26],
])('jumps at %i m/s about %f m high', async (speed, height) => {
  const { controller, instance, jump, wait } = await running();
  const design = { ...DEFAULT_DESIGN, globals: { ...DEFAULT_DESIGN.globals, 'player.jump': speed } };
  instance.applyDesign(design, []);
  jump();
  let top = 0;
  for (let tick = 0; tick < 120; tick += 1) {
    wait(1);
    top = Math.max(top, controller.state().players.player_0!.position[1] - 1);
  }
  expect(Math.abs(top - height)).toBeLessThan(0.1);
});

it('stands still in edit, walks in play, and stands where it was placed after Reset', async () => {
  const { arena, walkers, wait } = await fights();
  arena('edit', walker(4, 2, 3));
  wait(60);
  expect(walkers()).toEqual([[4, 0, 3]]);
  arena('play', walker(4, 2, 3));
  wait(60);
  expect(walkers()).toEqual([[2, 0, 3]]);
  arena('reset', walker(4, 2, 3));
  wait(60);
  expect(walkers()).toEqual([[4, 0, 3]]);
  arena('close');
  expect(walkers()).toEqual([]);
});

it('stays between the walls, and takes only a speed it can have', async () => {
  const { arena, walkers, wait } = await fights();
  arena('play', walker(5, 6, 3), walker(4, 500, 4));
  wait(60);
  expect(walkers()[1]).toEqual([2, 0, 4]);
  for (let second = 0; second < 8; second += 1) {
    wait(60);
    expect(Math.abs(walkers()[0]![0]!)).toBeLessThanOrEqual(6.1);
  }
});

it('stands still and hurts nobody with "Enemies still"', async () => {
  const { arena, instance, outcomes, walkers, wait } = await fights();
  instance.setTest!({ 'test.still': true });
  arena('play', walker(-3));
  wait(180);
  expect(walkers()).toEqual([[-3, 0, 0]]);
  expect(outcomes()).toEqual(['attempt_start']);
});

it('reports a lost try and starts the fight again, and a won one', async () => {
  const { arena, instance, jump, outcomes, walkers, wait } = await fights();
  arena('play', walker(1, 3));
  wait(80);
  expect(outcomes(), 'its touch lost the fight').toEqual(['attempt_start', 'fail', 'attempt_start']);

  /* It walks in under a player who jumped. */
  arena('play', walker(-1, 2));
  jump();
  wait(75);
  expect(walkers()).toEqual([]);
  expect(outcomes()).toEqual(['quit', 'attempt_start', 'complete']);
  expect(instance.serialize().data.players.player_0!.position[1]).toBeGreaterThan(1);
});

it('counts one try for each Play with something placed, and ends it once', async () => {
  const emit = vi.fn();
  const { instance } = await running(emit);
  const layout = [walker(4, 2, 3)];
  const tried = (...phases: ('edit' | 'play' | 'reset' | 'close')[]) => {
    for (const phase of phases) instance.editorArena!({ phase, layout });
    return emit.mock.calls.splice(0);
  };
  const start = ['analytics', { name: 'attempt_start', scope: 'arena' }];
  const quit = ['analytics', { name: 'attempt_end', scope: 'arena', outcome: 'quit' }];
  instance.editorArena!({ phase: 'play', layout: [] });
  expect(tried('edit', 'reset', 'close'), 'nothing placed, or not played').toEqual([]);
  expect(tried('edit', 'play', 'reset', 'reset', 'close')).toEqual([start, quit]);
  expect(tried('play', 'close', 'close')).toEqual([start, quit]);
  expect(tried('play', 'play', 'edit')).toEqual([start, quit, start, quit]);
});

it('plays the first pick the build carries, and nothing for an empty list', () => {
  const carries = (id: string) => id === 'b' || id === 'c';
  expect(musicToPlay([{ id: 'a' }, { id: 'b' }, { id: 'c' }], carries)).toBe('b');
  expect(musicToPlay([{ id: 'a' }], carries)).toBeNull();
  expect(musicToPlay([], carries)).toBeNull();
});
