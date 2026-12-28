import { expect, it } from 'vitest';

import { InputLead } from './input-lead.js';

it('uses up a lead only with samples that repeat the last one, so no press is left out', () => {
  const lead = new InputLead();
  const taken = (repeats: boolean, steps: number) =>
    Array.from({ length: steps }, () => lead.samples(20, 4, () => repeats));

  expect(taken(false, 60)).not.toContain(0);
  expect(taken(true, 60)).toContain(0);
});
