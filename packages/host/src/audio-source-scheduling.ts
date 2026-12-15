/** Keeps mirrored start and stop calls ordered around host-side AudioBuffer decoding. */
export function createSourceScheduling(
  context: AudioContext,
  sources: Set<AudioScheduledSourceNode>,
  isClosed: () => boolean,
  onStart?: () => void,
) {
  const pendingBuffers = new WeakMap<AudioBufferSourceNode, Promise<void>>();
  const pendingStarts = new WeakSet<AudioBufferSourceNode>();
  const startsAt = new WeakMap<AudioNode, number>();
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

  const invoke = (owner: AudioNode, name: string, args: unknown[]) => {
    const method = (owner as unknown as Record<string, unknown>)[name];
    if (typeof method !== 'function') return;
    try {
      method.apply(owner, args);
    } catch {
      return;
    }
    if (name === 'start' && owner instanceof AudioScheduledSourceNode) {
      sources.add(owner);
      if (typeof args[0] === 'number') startsAt.set(owner, args[0]);
      signal(owner);
    }
  };

  return {
    assign(source: AudioNode, buffer: Promise<AudioBuffer | null> | undefined) {
      if (!buffer || !(source instanceof AudioBufferSourceNode)) return;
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
    call(owner: AudioNode, name: string, args: unknown[], isPresent: () => boolean) {
      if (owner instanceof AudioBufferSourceNode) {
        const assignment = pendingBuffers.get(owner);
        if (assignment) {
          // The native source can end with silence if start runs before its buffer is decoded.
          // Preserve the order and original time arguments of any subsequent stop.
          if (name === 'start') pendingStarts.add(owner);
          void assignment.then(() => {
            if (name === 'start') pendingStarts.delete(owner);
            if (!isClosed() && isPresent()) invoke(owner, name, args);
          });
          return;
        }
      }
      invoke(owner, name, args);
    },
    owns(source: AudioNode | PeriodicWave | undefined) {
      return (
        (source instanceof AudioScheduledSourceNode && sources.has(source)) ||
        (source instanceof AudioBufferSourceNode && pendingStarts.has(source))
      );
    },
  };
}
