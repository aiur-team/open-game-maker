import { expect, it } from 'vitest';

import { choiceLabel, choiceTone } from './decision-choice';

it("names a change request as its button does, and doesn't colour it as done", () => {
  for (const choice of ['Needs work', 'Picked Needs work', 'Needs changes']) {
    expect(choiceLabel(choice)).toBe('Needs changes');
    expect(choiceTone(choice)).toBe('wait');
  }
  expect(choiceTone('Picked Blue')).toBe('done');
});
