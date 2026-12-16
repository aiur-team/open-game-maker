import { expect, it } from 'vitest';
import { commandChoice } from './decision-choice';

it('names only the chosen option for one-pick and the selected set for many-pick', () => {
  const options = [
    { id: 'a', label: 'Blue' },
    { id: 'b', label: 'Gold' },
  ];
  expect(commandChoice({ options }, ['a', 'b'], 'a')).toBe('Picked Blue');
  expect(commandChoice({ options, pick: 'many' }, ['a', 'b'], 'a')).toBe('Picked Blue, Gold');
  expect(commandChoice({ options }, [], 'a')).toBeUndefined();
});
