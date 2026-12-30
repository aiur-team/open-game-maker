import { expect, it } from 'vitest';

import { InputMerger } from './merger.js';

it('keeps a controller direction tapped between samples for one sample, and follows a held stick', () => {
  const mapping = { keyboard: {}, touch: 'tap' as const, gamepad: {}, pointerLock: false };
  const merger = new InputMerger({ localPlayerIndex: 0, mapping });
  const move = (x: number) =>
    merger.acceptHostFrame({ playerIndex: 0, tick: 0, source: 'gamepad', actions: { move: { x, y: 0 } } });
  const sampled = () => merger.sample(1)[0]?.actions.move;
  move(1);
  move(0);
  expect(sampled()).toEqual({ x: 1, y: 0 });
  expect(sampled()).toEqual({ x: 0, y: 0 });
  move(0.3);
  move(0.6);
  expect(sampled()).toEqual({ x: 0.6, y: 0 });
  move(0.9);
  move(0);
  expect(sampled()).toEqual({ x: 0, y: 0 });
});
