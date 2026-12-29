---
topic: attack-phases
aliases: [attack, frame-data, startup, recovery, cancel, combo, input-buffer, windup, telegraph]
engine: both
tokens: ~750
tunables:
  - { name: startupFrames, range: [3, 24], unit: frames, from: "jab vs heavy (enemy wind-up: 28 and up, gm-combat encounters)" }
  - { name: activeFrames, range: [2, 6], unit: frames, from: "precise vs forgiving swing" }
  - { name: recoveryFrames, range: [8, 30], unit: frames, from: "safe vs committal" }
  - { name: cancelFrame, range: [4, 14], unit: frames, from: "fluid vs deliberate (recovery frame where a cancel opens)" }
  - { name: bufferFrames, range: [6, 12], unit: frames, from: "strict vs forgiving input" }
license: MIT
source: OGM gm-combat; frame-data model from fighting-game practice (critpoints.net 2023) and Sakurai, Famitsu 490 (hit-stop freezes both fighters)
---

# Attack phases

Use this when the scope names an attack, dodge or enemy strike. A move runs startup, active and recovery in fixed
ticks. A press buffers on its rising edge and fires at the first legal frame: idle, recovery from the cancel frame, or
any recovery frame after a hit. Only active frames hit, each target once per swing. Hit-stop freezes the counters but
keeps the buffer. Enemies use it with a long startup as their telegraph.

## Pattern

```ts
export const tunableRanges = {
  startupFrames: [3, 24], activeFrames: [2, 6], recoveryFrames: [8, 30], cancelFrame: [4, 14], bufferFrames: [6, 12],
} as const;
export const tunables = {
  startupFrames: /* pick from the brief range */ 0, activeFrames: /* pick from the brief range */ 0,
  recoveryFrames: /* pick from the brief range */ 0, cancelFrame: /* pick from the brief range */ 0,
  bufferFrames: /* pick from the brief range */ 0,
};
export type MoveFrames = { startupFrames: number; activeFrames: number; recoveryFrames: number; cancelFrame: number };
export type Phase = 'idle' | 'startup' | 'active' | 'recovery';

export class Attacker {
  phase: Phase = 'idle';
  frame = 0;
  frozenFrames = 0;
  readonly hits = new Set<string>();
  #buffer = 0; #held = false; #confirmed = false;
  constructor(private readonly move: MoveFrames, private readonly bufferFrames: number) {}
  input(held: boolean): void {
    if (held && !this.#held) this.#buffer = this.bufferFrames;
    this.#held = held;
  }
  freeze(frames: number): void {
    this.frozenFrames = Math.max(this.frozenFrames, frames);
  }
  get canAct(): boolean {
    if (this.phase === 'idle') return true;
    return this.phase === 'recovery' && (this.#confirmed || this.frame >= this.move.cancelFrame);
  }
  tryHit(targetId: string): boolean {
    if (this.phase !== 'active' || this.hits.has(targetId)) return false;
    this.hits.add(targetId);
    this.#confirmed = true;
    return true;
  }
  tick(): void {
    if (this.frozenFrames > 0) { this.frozenFrames -= 1; return; }
    if (this.phase !== 'idle') this.#advance();
    if (this.#buffer > 0 && this.canAct) {
      this.phase = 'startup'; this.frame = 0; this.hits.clear(); this.#confirmed = false; this.#buffer = 0;
      if (this.move.startupFrames === 0) this.phase = 'active';
    } else {
      this.#buffer = Math.max(0, this.#buffer - 1);
    }
  }
  step(): void {
    this.tick();
  }
  #advance(): void {
    this.frame += 1;
    const length = { idle: 0, startup: this.move.startupFrames, active: this.move.activeFrames,
      recovery: this.move.recoveryFrames }[this.phase];
    if (this.frame < length) return;
    this.frame = 0;
    this.phase = this.phase === 'startup' ? 'active' : this.phase === 'active' ? 'recovery' : 'idle';
  }
}
```

## When to use / when not

Use for real-time melee, dodges, parries and enemy strikes; not for turn-based combat or held beams.

## No obvious extras

This card adds no damage, combo routes, feedback, Hazard, or Pickup behavior.

## Test

```ts
const sword = new Attacker({ startupFrames: 6, activeFrames: 3, recoveryFrames: 12, cancelFrame: 8 }, 10);
sword.input(true); advanceTime(sword, 17);
expect(sword.phase).toBe('startup');
```
