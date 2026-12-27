/* A piece started after its time would, natively, play from its beginning behind the clock and overlap the next piece,
   which keeps its slot: the music would skip. Play it from where the clock has reached instead. */
function onTime(context: BaseAudioContext, args: unknown[]): unknown[] {
  const [when, offset = 0, duration] = args;
  const late = typeof when === 'number' && when > 0 ? context.currentTime - when : 0;
  if (!(late > 0) || typeof offset !== 'number') return args;
  return [0, offset + late, ...(typeof duration === 'number' ? [Math.max(0, duration - late)] : [])];
}

/** Keeps mirrored start and stop calls ordered around host-side AudioBuffer decoding. */
export function createSourceScheduling(
  context: AudioContext,
  sources: Set<AudioScheduledSourceNode>,
  isClosed: () => boolean,
  onStart?: () => void,
) {
  const pendingBuffers = new WeakMap<AudioBufferSourceNode, Promise<void>>();
  const pendingStarts = new WeakSet<AudioBufferSourceNode>();
  /* Sources the game gave a buffer: one with none left after decoding will never play. */
  const wanted = new WeakSet<AudioBufferSourceNode>();
  /* Looping sources that never started. A loop ends only when stopped, so its report waits for stop(). */
  const deadLoops = new WeakSet<AudioNode>();
  const startsAt = new WeakMap<AudioNode, number>();
  /* Pieces of a streamed track (sdk audio/stream.ts), timed back to back. */
  const pieces = new WeakSet<AudioBufferSourceNode>();
  let started = false;

  const signal = (source: AudioNode) => {
    if (started) return;
    const buffer = source instanceof AudioBufferSourceNode ? source.buffer : null;
    if (source instanceof AudioBufferSourceNode && (!buffer || buffer.duration <= 0.05)) return;
    /* A sound scheduled for later signals when it plays, so the loading music does not fade into silence. */
    const wait = (startsAt.get(source) ?? 0) - context.currentTime;
    if (wait > 0.05) {
      setTimeout(() => {
        startsAt.delete(source);
        if (!isClosed() && sources.has(source as AudioScheduledSourceNode)) signal(source);
      }, wait * 1000);
      return;
    }
    started = true;
    onStart?.();
  };

  const unplayable = (owner: AudioNode, never: () => void) => {
    if (owner instanceof AudioBufferSourceNode && owner.loop) deadLoops.add(owner);
    else never();
  };

  /** `never`: tells the game a sound ended that the app will not play (#4325). */
  const invoke = (owner: AudioNode, name: string, given: unknown[], never: () => void) => {
    const args = name === 'start' && pieces.has(owner as AudioBufferSourceNode) ? onTime(context, given) : given;
    const method = (owner as unknown as Record<string, unknown>)[name];
    if (name === 'stop' && deadLoops.delete(owner)) return never();
    const starting = name === 'start' && !sources.has(owner as AudioScheduledSourceNode);
    if (starting && owner instanceof AudioBufferSourceNode && wanted.has(owner) && !owner.buffer)
      return unplayable(owner, never);
    if (typeof method !== 'function') return starting ? unplayable(owner, never) : undefined;
    try {
      method.apply(owner, args);
    } catch {
      if (starting) unplayable(owner, never);
      return;
    }
    if (name === 'start' && owner instanceof AudioScheduledSourceNode) {
      sources.add(owner);
      if (typeof args[0] === 'number') startsAt.set(owner, args[0]);
      signal(owner);
    }
  };

  return {
    /** `once`: a piece of a streamed track. */
    assign(
      source: AudioNode,
      ref: { buffer: number; once?: unknown },
      buffers: ReadonlyMap<number, Promise<AudioBuffer | null>>,
    ) {
      if (!(source instanceof AudioBufferSourceNode)) return;
      wanted.add(source);
      const buffer = buffers.get(ref.buffer);
      if (!buffer) return;
      if (ref.once === true) pieces.add(source);
      const assignment = buffer.then((decoded) => {
        if (isClosed() || !decoded || source.buffer) return;
        try {
          source.buffer = decoded;
        } catch {
          return;
        }
        if (sources.has(source)) signal(source);
      });
      pendingBuffers.set(source, assignment);
      void assignment.then(() => {
        if (pendingBuffers.get(source) === assignment) pendingBuffers.delete(source);
      });
    },
    call(owner: AudioNode, name: string, args: unknown[], isPresent: () => boolean, never: () => void) {
      if (owner instanceof AudioBufferSourceNode) {
        const assignment = pendingBuffers.get(owner);
        if (assignment) {
          // The native source can end with silence if start runs before its buffer is decoded.
          // Preserve the order and original time arguments of any subsequent stop.
          if (name === 'start') pendingStarts.add(owner);
          void assignment.then(() => {
            if (name === 'start') pendingStarts.delete(owner);
            if (!isClosed() && isPresent()) invoke(owner, name, args, never);
          });
          return;
        }
      }
      invoke(owner, name, args, never);
    },
    owns(source: AudioNode | PeriodicWave | undefined) {
      return (
        (source instanceof AudioScheduledSourceNode && sources.has(source)) ||
        (source instanceof AudioBufferSourceNode && pendingStarts.has(source))
      );
    },
  };
}
