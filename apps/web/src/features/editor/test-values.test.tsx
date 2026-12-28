import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useArena } from './arena';
import type { GameFrameController } from './frame';

afterEach(cleanup);

const toggle = (id: string, label: string) => ({ id, label, widget: { kind: 'toggle' }, default: false });
const both = [toggle('test.safe', "Can't die"), toggle('test.still', 'Enemies still')];

/** The arena over a build that takes these test values. */
function arena({ test = both, supported = ['arena', 'test'] } = {}) {
  const sent: unknown[] = [];
  const frame = {
    supports: (name: string) => supported.includes(name),
    state: () => ({ manifest: { editor: { test } } }),
    editorArena: ({ phase, layout, ...more }: { phase: string; layout: { id: string }[] }) => {
      sent.push([phase, layout.map(({ id }) => id), ...Object.values(more)]);
      return `arena-${sent.length}`;
    },
    setTest: (values: unknown) => sent.push(['test', values]) > 0,
    setMode: (mode: string) => sent.push(['mode', mode]),
  } as unknown as GameFrameController;
  const setPlaying = vi.fn();
  const { result, rerender } = renderHook(({ game }) => useArena(frame, game, setPlaying), {
    initialProps: { game: 'one' },
  });
  return {
    setPlaying,
    sent,
    arena: () => result.current,
    run: (change: (controls: ReturnType<typeof useArena>) => void) => act(() => change(result.current)),
    openGame: (game: string) => rerender({ game }),
    /** What reached the game since the last time. */
    news: () => sent.splice(0),
  };
}
const things = (...ids: string[]) =>
  ids.map((id) => ({ id, enemy: 'scout', position: [1, 0, 1] as [number, number, number] }));
const off = { 'test.safe': false, 'test.still': false };

it('sends the complete set with every fight, try after try', () => {
  const { arena: now, run, news } = arena();
  run((controls) => controls.tests.set('test.still', true));
  expect(news(), 'the arena is closed, so nothing would end this in the person’s own run').toEqual([]);
  run((controls) => controls.edit(() => things('a')));
  for (let round = 0; round < 3; round += 1) {
    news();
    run((controls) => controls.play());
    expect(news()).toEqual([
      ['play', ['a'], { ...off, 'test.still': true }],
      ['mode', 'play'],
    ]);
    run((controls) => controls.reset());
    expect(now().tests.values).toEqual({ ...off, 'test.still': true });
  }
  run((controls) => controls.test(things('card')));
  expect(news()).toContainEqual(['play', ['card'], { ...off, 'test.still': true }]);
});

it('switches during the fight without starting it over', () => {
  const { run, news } = arena();
  run((controls) => controls.edit(() => things('a')));
  run((controls) => controls.play());
  news();
  run((controls) => controls.tests.set('test.safe', true));
  expect(news()).toEqual([['test', { ...off, 'test.safe': true }]]);
});

it('does not follow into another game', () => {
  const { arena: now, run, openGame } = arena();
  run((controls) => controls.tests.set('test.safe', true));
  openGame('two');
  expect(now().tests.values).toEqual(off);
});

it('sends nothing of it to a build that does not take it', () => {
  const { arena: now, run, news } = arena({ supported: ['arena'] });
  expect(now().tests.declared).toEqual([]);
  run((controls) => controls.edit(() => things('a')));
  news();
  run((controls) => controls.play());
  expect(news()[0]).toEqual(['play', ['a']]);
});

it('clears the arena while editing as one change to its layout', () => {
  const { arena: now, run, news } = arena();
  run((controls) => controls.edit(() => things('a', 'b', 'c')));
  const heard = vi.fn();
  run((controls) => controls.watch(heard));
  news();
  run((controls) => controls.clear());
  expect(news()).toEqual([['edit', []]]);
  expect(now().layout).toEqual([]);
  expect(heard).toHaveBeenCalledExactlyOnceWith([], things('a', 'b', 'c'));
});

it('starts the fight again from its setup, as Reset and Play', () => {
  const { arena: now, run, news } = arena();
  run((controls) => controls.edit(() => things('a', 'b')));
  run((controls) => controls.again());
  expect(now().playing, 'only a fight that runs').toBe(false);
  run((controls) => controls.play());
  run((controls) => controls.tests.set('test.safe', true));
  run((controls) => controls.clear());
  news();
  run((controls) => controls.again());
  expect(news()).toEqual([
    ['mode', 'edit'],
    ['reset', ['a', 'b']],
    ['play', ['a', 'b'], { ...off, 'test.safe': true }],
    ['mode', 'play'],
  ]);
  expect(now()).toMatchObject({ playing: true, layout: things('a', 'b') });
});

it('leaves the fight for the run of the game, still playing', () => {
  const { arena: now, run, news, setPlaying } = arena();
  run((controls) => controls.edit(() => things('a')));
  run((controls) => controls.play());
  news();
  run((controls) => controls.leave());
  expect(news().at(-1)).toEqual(['close', ['a']]);
  expect(now()).toMatchObject({ active: false, playing: false });
  expect(setPlaying).toHaveBeenLastCalledWith(true);
});

it('clears the fight while playing, and Reset brings the setup back', () => {
  const { arena: now, run, news } = arena();
  run((controls) => controls.edit(() => things('a', 'b', 'c')));
  run((controls) => controls.play());
  news();
  run((controls) => controls.clear());
  expect(news()).toEqual([
    ['mode', 'edit'],
    ['play', [], off],
    ['mode', 'play'],
  ]);
  expect(now()).toMatchObject({ playing: true, layout: things('a', 'b', 'c') });
  run((controls) => controls.reset());
  expect(news()).toEqual([
    ['mode', 'edit'],
    ['reset', ['a', 'b', 'c']],
  ]);
});
