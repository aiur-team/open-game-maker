/** A shared playhead in seconds for clips rendered from the same animation frame. */
export class PlaybackClock {
  private elapsed = 0;
  private lastFrame: number | undefined;
  private playing = true;
  private rate = 1;

  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.lastFrame = undefined;
  }

  setRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) throw new RangeError('Playback rate must be positive');
    this.rate = rate;
  }

  seek(seconds: number): void {
    if (!Number.isFinite(seconds)) throw new RangeError('Playhead must be finite');
    this.elapsed = Math.max(0, seconds);
    this.lastFrame = undefined;
  }

  /** Call once per animation frame with the requestAnimationFrame timestamp in milliseconds. */
  frame(timestamp: number): number {
    if (!Number.isFinite(timestamp)) throw new RangeError('Frame timestamp must be finite');
    if (this.playing && this.lastFrame !== undefined) {
      this.elapsed += (Math.max(0, timestamp - this.lastFrame) / 1000) * this.rate;
    }
    this.lastFrame = this.playing ? timestamp : undefined;
    return this.elapsed;
  }
}

/** Map the shared playhead to each clip without accumulating independent frame drift. */
export function clipTime(elapsed: number, duration: number, loop: boolean): number {
  if (!Number.isFinite(elapsed) || !Number.isFinite(duration) || duration <= 0) return 0;
  const time = Math.max(0, elapsed);
  return loop ? time % duration : Math.min(time, duration);
}
