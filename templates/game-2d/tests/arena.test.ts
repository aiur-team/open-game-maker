import type { ArenaPlacement, HostApi } from '@ogm/contracts';
import { beforeEach, expect, it, vi } from 'vitest';

import { defaultDesign, game, getGameContext } from '../src/game.js';
import { musicToPlay } from '../src/music.js';
import { applyInput, createSimulation, GROUND_Y, PLAYER_HEIGHT, stepSimulation } from '../src/state.js';

const emit = vi.fn();
const host = { events: { emit } } as unknown as HostApi;
const walker = (x: number, speed?: number, y = GROUND_Y): ArenaPlacement => ({
  ...{ id: `walker-${x}`, enemy: 'walker', position: [x, y, 0] },
  ...(speed === undefined ? {} : { data: { speed } }),
});
const mount = () => game.mount(host, structuredClone(defaultDesign));
/** Plays this many seconds. */
const play = (seconds: number, actions = {}) => {
  for (let tick = 0; tick < seconds * 60; tick += 1)
    getGameContext().advance(1 / 60, [{ playerIndex: 0, tick, source: 'keyboard', actions: { move: 0, ...actions } }]);
};
const walkers = () => getGameContext().arena.walkers.map(({ x, y }) => ({ x: Math.round(x), y }));
const outcomes = () => emit.mock.calls.map(([, { name, outcome }]) => outcome ?? name);

beforeEach(() => emit.mockClear());

it.each([
  [420, 98],
  [600, 200],
])('jumps at %i about %i px high', (speed, height) => {
  const design = { ...defaultDesign, globals: { ...defaultDesign.globals, 'player.jump': speed } };
  const state = createSimulation(design);
  applyInput(state, { playerIndex: 0, tick: 0, source: 'keyboard', actions: { jump: true } });
  let top = GROUND_Y;
  for (let tick = 0; tick < 120; tick += 1) {
    stepSimulation(state, design, 1 / 60);
    top = Math.min(top, state.players.get(0)!.pos.y);
  }
  expect(Math.abs(GROUND_Y - PLAYER_HEIGHT - top - height)).toBeLessThan(6);
});

it('stands still in edit, walks in play, and stands where it was placed after Reset', async () => {
  const instance = await mount();
  const layout = [walker(800, 60)];
  instance.editorArena!({ phase: 'edit', layout });
  play(1);
  expect(walkers()).toEqual([{ x: 800, y: GROUND_Y }]);
  instance.editorArena!({ phase: 'play', layout });
  play(1);
  expect(walkers()).toEqual([{ x: 740, y: GROUND_Y }]);
  expect(instance.worldToScreen!('walker-800')).toMatchObject({ x: expect.closeTo(740, 0) });
  instance.editorArena!({ phase: 'reset', layout });
  play(1);
  expect(walkers()).toEqual([{ x: 800, y: GROUND_Y }]);
  instance.editorArena!({ phase: 'close', layout });
  expect(walkers()).toEqual([]);
  expect(instance.pick!(800 / 640, (GROUND_Y - 4) / 480)).toEqual([]);
});

it('keeps to what it stands on, and takes only a speed it can have', async () => {
  const instance = await mount();
  /* Over the platform of the first level, which is 200 wide around 400. */
  instance.editorArena!({ phase: 'play', layout: [walker(400, 200, 300), walker(1200, 5_000)] });
  for (let second = 0; second < 5; second += 1) {
    play(1);
    const [onPlatform] = walkers();
    expect(onPlatform!.y).toBe(320);
    expect(Math.abs(onPlatform!.x - 400)).toBeLessThanOrEqual(86);
  }
  expect(walkers()[1]!.x).toBe(900);
});

it('stands still and hurts nobody with "Enemies still"', async () => {
  const instance = await mount();
  instance.setTest!({ 'test.still': true });
  instance.editorArena!({ phase: 'play', layout: [walker(96)] });
  play(3);
  expect(walkers()).toEqual([{ x: 96, y: GROUND_Y }]);
  expect(outcomes()).toEqual(['attempt_start']);
});

it('reports a lost try and starts the fight again, and a won one', async () => {
  const instance = await mount();
  instance.editorArena!({ phase: 'play', layout: [walker(340, 200)] });
  play(1.3);
  expect(outcomes(), 'its touch lost the fight').toEqual(['attempt_start', 'fail', 'attempt_start']);
  emit.mockClear();
  instance.editorArena!({ phase: 'play', layout: [walker(200, 20)] });
  getGameContext().state.players.get(0)!.pos = { x: 195, y: 300 };
  play(1);
  expect(walkers()).toEqual([]);
  expect(outcomes()).toEqual(['quit', 'attempt_start', 'complete']);
});

it('counts one try for each Play with something placed, and ends it once', async () => {
  const instance = await mount();
  const layout = [walker(800, 60)];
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

it('has room for a walker inside the level only', async () => {
  const instance = await mount();
  const at = (x: number, y: number) => instance.validatePlacement!('walker', { position: [x, y, 0] }).ok;
  expect([at(300, 200), at(300, GROUND_Y + 10), at(-20, 200), at(1300, 200), at(300, -5)]).toEqual([
    ...[true, true, false, false, false],
  ]);
});

it('plays the first pick the build carries, and nothing for an empty list', () => {
  const carries = (id: string) => id === 'b' || id === 'c';
  expect(musicToPlay([{ id: 'a' }, { id: 'b' }, { id: 'c' }], carries)).toBe('b');
  expect(musicToPlay([{ id: 'a' }], carries)).toBeNull();
  expect(musicToPlay([], carries)).toBeNull();
});
