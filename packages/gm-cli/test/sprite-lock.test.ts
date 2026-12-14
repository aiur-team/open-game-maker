import { expect, it } from 'vitest';
import { withSpriteLock } from '../src/sprite/lock.js';
import { tempDir } from './helpers.js';

it('serializes rights validation and publication across competing renders', async () => {
  const game = tempDir();
  const order: string[] = [];
  let release!: () => void;
  let acquired!: () => void;
  const entered = new Promise<void>((resolve) => {
    acquired = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = withSpriteLock(game, async () => {
    order.push('first-start');
    acquired();
    await gate;
    order.push('first-end');
  });
  await entered;
  const second = withSpriteLock(game, async () => {
    order.push('second');
  });
  release();
  await Promise.all([first, second]);
  expect(order).toEqual(['first-start', 'first-end', 'second']);
}, 60000);
