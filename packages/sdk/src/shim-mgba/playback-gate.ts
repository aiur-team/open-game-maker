/** Preserve host pause requests until the emulator has rendered its initial frame. */
export function createPlaybackGate(getEngine: () => { pause(): void; play(): void } | undefined) {
  let paused = false;
  let frameDrawn = false;
  return {
    setPaused(value: boolean): void {
      paused = value;
      const engine = getEngine();
      if (!frameDrawn || !engine) return;
      if (paused) engine.pause();
      else engine.play();
    },
    firstFrame(): void {
      if (frameDrawn) return;
      frameDrawn = true;
      if (paused) getEngine()?.pause();
    },
  };
}
