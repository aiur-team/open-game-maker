import { describe, expect, it } from 'vitest';

import { loadCardModule } from './test-support.js';

type Assist = {
  record(scope: string, outcome: 'clear' | 'fail'): void;
  incomingScale(): number;
  pressureScale(): number;
};
const feel = { failsBeforeAssist: 2, assistStep: 0.1, maxAssist: 0.3, recoverPerClear: 0.1 };

async function assist(competitive = false): Promise<Assist> {
  const card = (await loadCardModule(import.meta.url)) as {
    AdaptiveAssist: new (tuning: typeof feel, competitive?: boolean) => Assist;
  };
  return new card.AdaptiveAssist(feel, competitive);
}

describe('adaptive assist card', () => {
  it('leaves a Player who fails once untouched', async () => {
    const help = await assist();
    help.record('wave-3', 'fail');
    expect(help.incomingScale()).toBe(1);
  });

  it('helps after repeated failures of one attempt but never past the ceiling', async () => {
    const help = await assist();
    for (let death = 0; death < 20; death += 1) help.record('wave-3', 'fail');
    expect(help.incomingScale()).toBeCloseTo(1 - feel.maxAssist);
    expect(help.pressureScale()).toBeGreaterThanOrEqual(1 - feel.maxAssist / 2);
  });

  it('withdraws help as the Player starts clearing', async () => {
    const help = await assist();
    for (let death = 0; death < 3; death += 1) help.record('wave-3', 'fail');
    const helped = help.incomingScale();
    help.record('wave-3', 'clear');
    expect(help.incomingScale()).toBeGreaterThan(helped);
  });

  it('never changes a competitive match', async () => {
    const help = await assist(true);
    for (let death = 0; death < 10; death += 1) help.record('duel', 'fail');
    expect(help.incomingScale()).toBe(1);
  });
});
