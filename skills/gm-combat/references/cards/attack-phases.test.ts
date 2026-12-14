import { describe, expect, it } from 'vitest';

import { loadCardModule } from './test-support.js';

type Phase = 'idle' | 'startup' | 'active' | 'recovery';
type Attacker = {
  phase: Phase;
  frame: number;
  input(held: boolean): void;
  freeze(frames: number): void;
  tryHit(target: string): boolean;
  tick(): void;
};
const MOVE = { startupFrames: 6, activeFrames: 3, recoveryFrames: 12, cancelFrame: 8 };

async function attacker(buffer = 10): Promise<Attacker> {
  const card = (await loadCardModule(import.meta.url)) as {
    Attacker: new (move: typeof MOVE, bufferFrames: number) => Attacker;
  };
  return new card.Attacker(MOVE, buffer);
}

function press(unit: Attacker): void {
  unit.input(true);
  unit.tick();
  unit.input(false);
}

function ticks(unit: Attacker, count: number): void {
  for (let index = 0; index < count; index += 1) unit.tick();
}

describe('attack phases card', () => {
  it('only hurts on active frames and hits each target once per swing', async () => {
    const sword = await attacker();
    press(sword);
    expect(sword.phase).toBe('startup');
    expect(sword.tryHit('slime')).toBe(false);
    ticks(sword, 6);
    expect(sword.phase).toBe('active');
    expect(sword.tryHit('slime')).toBe(true);
    expect(sword.tryHit('slime')).toBe(false);
    expect(sword.tryHit('bat')).toBe(true);
  });

  it('keeps an early press and fires it on the cancel frame, so a mash in recovery is never eaten', async () => {
    const sword = await attacker();
    press(sword);
    ticks(sword, 6 + 3 + 2); /* into recovery frame 2, no hit confirmed */
    expect(sword.phase).toBe('recovery');
    press(sword);
    expect(sword.phase).toBe('recovery');
    ticks(sword, 5);
    expect(sword.phase).toBe('startup');
  });

  it('opens the cancel at once after a confirmed hit', async () => {
    const sword = await attacker();
    press(sword);
    ticks(sword, 6);
    sword.tryHit('slime');
    ticks(sword, 3);
    expect(sword.phase).toBe('recovery');
    press(sword);
    expect(sword.phase).toBe('startup');
  });

  it('drops a press older than the buffer, so stale inputs do not fire surprises', async () => {
    const sword = await attacker(2);
    press(sword);
    ticks(sword, 6 + 3 + 1);
    press(sword);
    ticks(sword, 10);
    expect(sword.phase).toBe('idle');
  });

  it('does not repeat while the button is held', async () => {
    const sword = await attacker();
    sword.input(true);
    for (let index = 0; index < 40; index += 1) sword.tick();
    expect(sword.phase).toBe('idle');
  });

  it('freezes the move during hit-stop but keeps the buffered press', async () => {
    const sword = await attacker(4);
    press(sword);
    ticks(sword, 6);
    sword.tryHit('slime');
    sword.freeze(6);
    const before = { phase: sword.phase, frame: sword.frame };
    sword.input(true);
    ticks(sword, 6);
    expect({ phase: sword.phase, frame: sword.frame }).toEqual(before);
    ticks(sword, 3);
    expect(sword.phase).toBe('startup');
  });
});
