/* Sounds the app is asked to start and cannot: each still has to end for the game (#4325). */

export function createUnplayable(never: (source: AudioNode) => void) {
  /* Sources the game gave a buffer: one with none left after decoding will never play. */
  const wanted = new WeakSet<AudioNode>();
  /* A loop ends only when stopped, so one that never started reports at stop(). */
  const deadLoops = new WeakSet<AudioNode>();
  const fail = (source: AudioNode) => {
    if (source instanceof AudioBufferSourceNode && source.loop) deadLoops.add(source);
    else never(source);
  };
  return {
    fail,
    want: (source: AudioNode) => void wanted.add(source),
    /** True when the call is settled here and nothing is left to run. `starting`: a first start(). */
    takes(owner: AudioNode, name: string, starting: boolean): boolean {
      if (name === 'stop' && deadLoops.delete(owner)) {
        never(owner);
        return true;
      }
      const empty = owner instanceof AudioBufferSourceNode && wanted.has(owner) && !owner.buffer;
      if (starting && (empty || typeof (owner as unknown as Record<string, unknown>)[name] !== 'function')) {
        fail(owner);
        return true;
      }
      return false;
    },
  };
}
