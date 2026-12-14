/*
 * Host-owned game audio (#1636, #1668). On iPhone and iPad a game frame's own AudioContext cannot start without a tap
 * inside the frame, so the games host's injected script (`__ogm_audio_output_v2.js`) mirrors the game's Web Audio graph
 * over a MessagePort and this rebuilds it on the app's AudioContext, which the title-screen tap already unlocked. The
 * frame is untrusted: only create*() factories, scheduled-source start/stop, AudioParam automation and plain attribute
 * sets are replayed, never arbitrary calls.
 */

export interface HostAudioOutputOptions {
  context: AudioContext;
  destination: AudioNode;
  /** Called once per game load, when the game first starts a sound longer than an unlock blip. */
  onStart?: () => void;
  /** Keep the game's audio unconnected (its clock stopped) until `release()`, so music starts from its beginning. */
  held?: boolean;
}

export interface HostAudioOutput {
  stop(): void;
  release(): void;
  /** Reconnect after a delayed frame bootstrap has installed its audio listener. */
  reconnect(): void;
}

type Target = { destination: number } | { node: number } | { param: [number, string] } | number | undefined;
type Op = unknown[];

const DENIED = new Set([
  'createScriptProcessor',
  'createMediaElementSource',
  'createMediaStreamSource',
  'createMediaStreamTrackSource',
  'createMediaStreamDestination',
  'createBuffer',
]);
const PARAM_METHODS = new Set([
  'setValueAtTime',
  'linearRampToValueAtTime',
  'exponentialRampToValueAtTime',
  'setTargetAtTime',
  'setValueCurveAtTime',
  'cancelScheduledValues',
  'cancelAndHoldAtTime',
]);
const NODE_METHODS = new Set(['start', 'stop', 'setPeriodicWave']);
const CLOCK_MS = 250;

/* Each load of the game document gets a fresh port and graph; the previous game's sound stops with it. */
export function hostAudioOutput(iframe: HTMLIFrameElement, output: HostAudioOutputOptions): HostAudioOutput {
  let session: (() => void) | null = null;
  let held = !!output.held;
  let loaded = false;
  let stopped = false;
  const connect = () => {
    loaded = true;
    if (held || stopped) return;
    session?.();
    const channel = new MessageChannel();
    session = mirror(channel.port1, output);
    iframe.contentWindow?.postMessage({ ogmAudioOutput: 'host' }, '*', [channel.port2]);
  };
  iframe.addEventListener('load', connect);
  return {
    reconnect: connect,
    stop: () => {
      stopped = true;
      iframe.removeEventListener('load', connect);
      session?.();
      session = null;
    },
    release: () => {
      if (!held) return;
      held = false;
      if (loaded) connect();
    },
  };
}

function mirror(port: MessagePort, output: HostAudioOutputOptions): () => void {
  const { context } = output;
  const nodes = new Map<number, AudioNode | PeriodicWave>();
  const outs = new Map<number, GainNode>();
  const buffers = new Map<number, Promise<AudioBuffer | null>>();
  const sources = new Set<AudioScheduledSourceNode>();
  const ended: number[] = [];
  const startsAt = new WeakMap<AudioNode, number>();
  let started = false;
  let closed = false;

  const post = (message: unknown) => {
    if (!closed) port.postMessage(message);
  };
  const tick = () => post({ clock: { time: context.currentTime, state: context.state } });
  const timer = setInterval(tick, CLOCK_MS);
  context.addEventListener('statechange', tick);

  const node = (id: unknown) => (typeof id === 'number' ? nodes.get(id) : undefined);
  const resolve = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(resolve);
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
    const record = value as Record<string, unknown>;
    if (typeof record.object === 'number') return nodes.get(record.object);
    return undefined;
  };
  const target = (value: Target): unknown => {
    if (typeof value === 'number' || value === undefined) return value;
    if (!value || typeof value !== 'object') return undefined;
    if ('destination' in value) return outs.get(value.destination);
    if ('node' in value) return nodes.get(value.node);
    if ('param' in value) return param(value.param);
    return undefined;
  };
  const param = (ref: unknown): AudioParam | undefined => {
    if (!Array.isArray(ref) || typeof ref[1] !== 'string') return undefined;
    const owner = node(ref[0]);
    const value = owner ? (owner as unknown as Record<string, unknown>)[ref[1]] : undefined;
    return value instanceof AudioParam ? value : undefined;
  };
  const signal = (source: AudioNode) => {
    if (started) return;
    const buffer = source instanceof AudioBufferSourceNode ? source.buffer : null;
    if (source instanceof AudioBufferSourceNode && (!buffer || buffer.duration <= 0.05)) return;
    /* A sound scheduled for later signals when it plays, so the loading music does not fade into silence. */
    const wait = (startsAt.get(source) ?? 0) - context.currentTime;
    if (wait > 0.05) {
      setTimeout(() => {
        startsAt.delete(source);
        if (!closed && sources.has(source as AudioScheduledSourceNode)) signal(source);
      }, wait * 1000);
      return;
    }
    started = true;
    output.onStart?.();
  };
  const setBuffer = (source: AudioNode, id: number) => {
    void buffers.get(id)?.then((buffer) => {
      if (closed || !buffer || !(source instanceof AudioBufferSourceNode) || source.buffer) return;
      source.buffer = buffer;
      if (sources.has(source)) signal(source);
    });
  };

  const apply = (op: Op) => {
    const [kind, id] = op;
    if (kind === 'context' && typeof id === 'number' && !outs.has(id)) {
      const out = context.createGain();
      out.connect(output.destination);
      outs.set(id, out);
    } else if ((kind === 'node' || kind === 'object') && typeof id === 'number') {
      const [, , contextId, method, args] = op;
      if (!outs.has(contextId as number) || typeof method !== 'string' || !/^create[A-Z]\w*$/u.test(method)) return;
      const factory = (context as unknown as Record<string, unknown>)[method];
      let made: unknown;
      try {
        made =
          typeof factory === 'function' && !DENIED.has(method)
            ? factory.apply(context, resolve(Array.isArray(args) ? args : []) as unknown[])
            : undefined;
      } catch {
        /* An argument this browser rejects: the node becomes a pass-through. */
      }
      if (kind === 'node' && !(made instanceof AudioNode)) made = context.createGain();
      if (!made) return;
      nodes.set(id, made as AudioNode);
      if (made instanceof AudioScheduledSourceNode)
        made.onended = () => {
          sources.delete(made);
          nodes.delete(id);
          if (!ended.length) queueMicrotask(() => post({ ended: ended.splice(0) }));
          ended.push(id);
        };
    } else if (kind === 'set') {
      const owner = node(id);
      const [, , name, value] = op;
      if (!(owner instanceof AudioNode) || typeof name !== 'string' || !/^[a-zA-Z]+$/u.test(name)) return;
      if (
        !(name in owner) ||
        /^on/u.test(name) ||
        typeof (owner as unknown as Record<string, unknown>)[name] === 'function'
      )
        return;
      if (value && typeof value === 'object' && typeof (value as { buffer?: unknown }).buffer === 'number') {
        setBuffer(owner, (value as { buffer: number }).buffer);
        return;
      }
      try {
        (owner as unknown as Record<string, unknown>)[name] = resolve(value);
      } catch {
        /* An attribute value this browser rejects. */
      }
    } else if (kind === 'call') {
      const owner = node(id);
      const [, , name, args] = op;
      if (!(owner instanceof AudioNode) || typeof name !== 'string' || !NODE_METHODS.has(name)) return;
      const method = (owner as unknown as Record<string, unknown>)[name];
      if (typeof method !== 'function') return;
      try {
        method.apply(owner, resolve(Array.isArray(args) ? args : []) as unknown[]);
      } catch {
        return;
      }
      if (name === 'start' && owner instanceof AudioScheduledSourceNode) {
        sources.add(owner);
        if (Array.isArray(args) && typeof args[0] === 'number') startsAt.set(owner, args[0]);
        signal(owner);
      }
    } else if (kind === 'param') {
      const target = param(id);
      const [, , name, args] = op;
      if (!target || typeof name !== 'string' || !Array.isArray(args)) return;
      try {
        if (name === 'value') target.value = args[0] as number;
        else if (PARAM_METHODS.has(name))
          (target[name as keyof AudioParam] as (...values: unknown[]) => void)(...(resolve(args) as unknown[]));
      } catch {
        /* Automation this browser rejects (an exponential ramp to zero, overlapping curves). */
      }
    } else if (kind === 'connect' || kind === 'disconnect') {
      const owner = node(id);
      if (!(owner instanceof AudioNode)) return;
      const [, , first, rest] = op;
      const wanted =
        kind === 'connect' ? [first, ...(Array.isArray(rest) ? rest : [])] : Array.isArray(first) ? first : [];
      const args = wanted.map((value) => target(value as Target));
      /* A target the host never built (a node the frame made without create*()) must not widen into disconnect(). */
      if (
        (kind === 'connect' && !args[0]) ||
        args.some((value, index) => value === undefined && wanted[index] !== undefined)
      )
        return;
      try {
        (owner[kind] as (...values: unknown[]) => void).apply(owner, args);
      } catch {
        /* Disconnecting what was never connected. */
      }
    } else if (kind === 'state' && typeof id === 'number') {
      const out = outs.get(id);
      out?.gain.setTargetAtTime(op[2] === 'running' ? 1 : 0, context.currentTime, 0.02);
    } else if (kind === 'free' && typeof id === 'number') {
      const freed = nodes.get(id);
      /* A playing source stays until it ends: the frame dropping its handle must not cut the sound. */
      if (!(freed instanceof AudioScheduledSourceNode && sources.has(freed))) nodes.delete(id);
      buffers.delete(id);
    } else if (kind === 'encoded' && typeof id === 'number' && op[2] instanceof ArrayBuffer) {
      buffers.set(
        id,
        context.decodeAudioData(op[2]).catch(() => null),
      );
    } else if (kind === 'pcm' && typeof id === 'number') {
      const [, , sampleRate, channels] = op;
      if (typeof sampleRate !== 'number' || sampleRate < 3_000 || sampleRate > 768_000 || !Array.isArray(channels))
        return;
      const data = channels.filter((channel): channel is Float32Array => channel instanceof Float32Array);
      if (!data.length || data.length !== channels.length || data.some((channel) => channel.length !== data[0]!.length))
        return;
      try {
        const buffer = context.createBuffer(data.length, Math.max(1, data[0]!.length), sampleRate);
        data.forEach((channel, index) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, index));
        buffers.set(id, Promise.resolve(buffer));
      } catch {
        buffers.set(id, Promise.resolve(null));
      }
    }
  };

  port.onmessage = (event: MessageEvent) => {
    const ops = (event.data as { ops?: unknown } | null)?.ops;
    if (!Array.isArray(ops)) return;
    for (const op of ops) if (Array.isArray(op)) apply(op);
  };
  tick();

  return () => {
    closed = true;
    clearInterval(timer);
    context.removeEventListener('statechange', tick);
    port.onmessage = null;
    port.close();
    for (const source of sources)
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    for (const out of outs.values()) out.disconnect();
    nodes.clear();
    buffers.clear();
  };
}
