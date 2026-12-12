/** Record actual elapsed wall time; Phaser's scene delta may smooth away long frames. */
export function createFrameMeter() {
  let previous: number | undefined;
  let elapsed = 0;
  let work = 0;
  let frames = 0;
  return {
    record(now: number, updateMs: number) {
      if (previous !== undefined) {
        elapsed += now - previous;
        work += updateMs;
        frames += 1;
      }
      previous = now;
    },
    stats() {
      return {
        fps: elapsed > 0 ? (frames * 1000) / elapsed : null,
        frameMs: frames ? elapsed / frames : null,
        updateMs: frames ? work / frames : null,
        elapsed,
      };
    },
    reset() {
      elapsed = 0;
      work = 0;
      frames = 0;
    },
  };
}
