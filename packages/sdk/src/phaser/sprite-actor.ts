import type Phaser from 'phaser';

/** Owns frame timing for a Phaser sprite. Each duration is measured in fixed simulation ticks. */
export class SpriteActor {
  private frames: readonly number[] = [];
  private durationsTicks: readonly number[] = [];
  private looping = true;
  private sequenceKey: string | null = null;
  private elapsedTicks = 0;
  private frameIndex = 0;
  private frozenMs = 0;

  constructor(readonly sprite: Phaser.GameObjects.Sprite) {}

  /** Select a frame sequence. Re-selecting the current key keeps playback position. */
  play(key: string, frames: readonly number[], durationsTicks: readonly number[], loop = true): void {
    if (!key) throw new RangeError('animation key must not be empty');
    if (frames.length === 0 || frames.length !== durationsTicks.length)
      throw new RangeError('frames and durationsTicks must have the same positive length');
    if (durationsTicks.some((ticks) => !Number.isFinite(ticks) || ticks < 1))
      throw new RangeError('durationsTicks must contain numbers of at least one tick');
    const changed = key !== this.sequenceKey;
    this.sequenceKey = key;
    this.frames = frames;
    this.durationsTicks = durationsTicks;
    this.looping = loop;
    if (changed) {
      this.elapsedTicks = 0;
      this.frameIndex = 0;
    }
    if (this.frozenMs === 0) this.sprite.setFrame(frames[this.frameIndex]!);
  }

  /** Seek within a sequence by elapsed simulation ticks (used by absolute-time sync callers). */
  seek(key: string, frames: readonly number[], durationsTicks: readonly number[], loop: boolean, ticks: number): void {
    if (!Number.isSafeInteger(ticks) || ticks < 0) throw new RangeError('ticks must be a non-negative safe integer');
    this.play(key, frames, durationsTicks, loop);
    if (this.frozenMs > 0) return;
    if (this.looping) ticks %= this.durationsTicks.reduce((sum, duration) => sum + duration, 0);
    let remaining = ticks;
    this.frameIndex = 0;
    while (remaining >= this.durationsTicks[this.frameIndex]!) {
      remaining -= this.durationsTicks[this.frameIndex]!;
      if (this.frameIndex === this.frames.length - 1) {
        if (!this.looping) {
          this.elapsedTicks = 0;
          this.sprite.setFrame(this.frames[this.frameIndex]!);
          return;
        }
        this.frameIndex = 0;
      } else this.frameIndex += 1;
    }
    this.elapsedTicks = remaining;
    if (this.frozenMs === 0) this.sprite.setFrame(this.frames[this.frameIndex]!);
  }

  /** Restore the legacy frame-at-time behavior using a frame index from the original FPS clock. */
  seekFrame(
    key: string,
    frames: readonly number[],
    durationsTicks: readonly number[],
    loop: boolean,
    step: number,
  ): void {
    if (!Number.isSafeInteger(step) || step < 0) throw new RangeError('step must be a non-negative safe integer');
    this.play(key, frames, durationsTicks, loop);
    if (this.frozenMs > 0) return;
    this.frameIndex = loop ? step % frames.length : Math.min(step, frames.length - 1);
    this.elapsedTicks = 0;
    this.sprite.setFrame(frames[this.frameIndex]!);
  }

  /** Advance frame timing by fixed simulation ticks. */
  update(ticks = 1): void {
    if (!Number.isSafeInteger(ticks) || ticks < 0) throw new RangeError('ticks must be a non-negative safe integer');
    if (ticks === 0 || this.frozenMs > 0 || this.frames.length === 0) return;
    if (this.looping) {
      const cycle = this.durationsTicks.reduce((sum, duration) => sum + duration, 0);
      const elapsedBefore = this.durationsTicks.slice(0, this.frameIndex).reduce((sum, duration) => sum + duration, 0);
      ticks = (elapsedBefore + this.elapsedTicks + ticks) % cycle;
      this.frameIndex = 0;
      this.elapsedTicks = 0;
      this.sprite.setFrame(this.frames[0]!);
    }
    this.elapsedTicks += ticks;
    while (this.elapsedTicks >= this.durationsTicks[this.frameIndex]!) {
      this.elapsedTicks -= this.durationsTicks[this.frameIndex]!;
      if (this.frameIndex === this.frames.length - 1) {
        if (!this.looping) {
          this.elapsedTicks = 0;
          return;
        }
        this.frameIndex = 0;
      } else this.frameIndex += 1;
      this.sprite.setFrame(this.frames[this.frameIndex]!);
    }
  }

  /** Pause frame advancement for hit-stop; call advanceFreeze with rendered-frame elapsed milliseconds. */
  freeze(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('freeze duration must be a non-negative number');
    this.frozenMs = Math.max(this.frozenMs, ms);
  }

  /** Expire hit-stop independently of the simulation tick so the pause can end while the world is stopped. */
  advanceFreeze(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('elapsed time must be a non-negative number');
    const wasFrozen = this.frozenMs > 0;
    this.frozenMs = Math.max(0, this.frozenMs - ms);
    if (wasFrozen && this.frozenMs === 0 && this.frames.length > 0) this.sprite.setFrame(this.frames[this.frameIndex]!);
  }
}

/** Group a base body and ordered gear sprites so they move as one layered actor. */
export function layeredSprite(
  base: Phaser.GameObjects.Sprite,
  ...gear: Phaser.GameObjects.Sprite[]
): Phaser.GameObjects.Container {
  const container = base.scene.add.container(base.x, base.y, [base, ...gear]);
  base.setPosition(0, 0);
  for (const layer of gear) layer.setPosition(0, 0);
  return container;
}
