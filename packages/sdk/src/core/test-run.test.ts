import type { ArenaPlacement, ArenaUpdate } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { testRun } from './test-run.js';

const cone = (id: string, x: number): ArenaPlacement => ({ id, enemy: 'cone', position: [x, 0, 0] });

/** A row of cones to drive through. */
function course() {
  const emit = vi.fn();
  const clear = vi.fn();
  let cones: ArenaPlacement[] = [];
  const run = testRun({ events: { emit } } as never, {
    setUp: (layout) => void (cones = layout),
    clear,
  });
  return {
    run,
    clear,
    cones: () => cones,
    send: (phase: ArenaUpdate['phase'], ...layout: ArenaPlacement[]) => run.editorArena({ phase, layout }),
    tries: () => emit.mock.calls.splice(0).map(([, { name, outcome }]) => outcome ?? name),
  };
}

it('counts no try for Play with nothing placed', () => {
  const { run, send, tries } = course();
  send('play');
  expect(run.running).toBe(false);
  run.end('fail');
  run.again();
  send('close');
  expect(tries()).toEqual([]);
});

it.each(['reset', 'close', 'edit'] as const)('ends a try as quit, once, on %s', (phase) => {
  const { run, send, tries } = course();
  send('play', cone('a', 1));
  expect(run.running).toBe(true);
  send(phase, cone('a', 1));
  expect(run.running).toBe(false);
  send(phase, cone('a', 1));
  run.end('fail');
  expect(tries()).toEqual(['attempt_start', 'quit']);
});

it('gives the layout as placed for a second try', () => {
  const { run, cones, send, tries } = course();
  send('play', cone('a', 1), cone('b', 2));
  cones()[0]!.position[0] = 50;
  cones().pop();
  run.end('fail');
  run.end('complete');
  expect(run.running).toBe(false);
  run.again();
  expect(cones()).toEqual([cone('a', 1), cone('b', 2)]);
  expect(run.running).toBe(true);
  expect(tries()).toEqual(['attempt_start', 'fail', 'attempt_start']);
  run.again();
  expect(tries(), 'the player starts over').toEqual(['quit', 'attempt_start']);
});

it('ignores a late again() once the creator stopped the test', () => {
  const { run, clear, cones, send, tries } = course();
  send('play', cone('a', 1));
  run.end('fail');
  send('reset', cone('a', 1));
  run.again();
  expect(run.running).toBe(false);
  send('close');
  expect(clear).toHaveBeenCalledOnce();
  const left = cones();
  run.again();
  expect(cones()).toBe(left);
  expect(tries()).toEqual(['attempt_start', 'fail']);
});

it('tests one attack of a puzzle: rows rise until the board is full', () => {
  const emit = vi.fn();
  let waiting: number[] = [];
  let height = 0;
  const run = testRun({ events: { emit } } as never, {
    setUp(layout) {
      height = 0;
      waiting = layout.map(({ data }) => (data as { rows: number }).rows);
    },
    start() {
      height += waiting.shift()!;
      if (height > 8) run.end('fail', 'attack.rise');
    },
    clear: () => void (waiting = []),
  });
  const attack = (rows: number) => ({ id: 'rise', enemy: 'rise', position: [0, 0, 0], data: { rows } });
  const play = (rows: number) => run.editorArena({ phase: 'play', layout: [attack(rows) as ArenaPlacement] });

  play(9);
  expect([height, run.running]).toEqual([9, false]);
  play(3);
  expect([height, run.running]).toEqual([3, true]);
  run.end('complete');
  expect(emit.mock.calls.map(([, event]) => event)).toEqual([
    { name: 'attempt_start', scope: 'arena' },
    { name: 'attempt_end', scope: 'arena', outcome: 'fail', marker: 'attack.rise' },
    { name: 'attempt_start', scope: 'arena' },
    { name: 'attempt_end', scope: 'arena', outcome: 'complete' },
  ]);
});
