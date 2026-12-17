type ClassicLoader = (url: string, signal: AbortSignal) => Promise<void>;

/** Read a payload without retaining bytes beyond the remaining per-session budget. */
export async function readBoundedPayload(
  response: Response,
  maximum: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const length = Number(response.headers.get('content-length'));
  if (length > maximum) throw new Error('Prebuilt payload exceeds the byte limit');
  if (signal.aborted) throw signal.reason;
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel(signal.reason).catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maximum) {
        cancel();
        throw new Error('Prebuilt payload exceeds the byte limit');
      }
      chunks.push(next.value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/** Load a pinned classic script through the frame's own script adapter. */
export async function loadPrebuiltFactory(
  url: string,
  name: string,
  signal: AbortSignal,
  load: ClassicLoader = loadClassic,
): Promise<{ factory: (options: object) => Promise<unknown>; dispose(): void }> {
  if (signal.aborted) throw signal.reason;
  const prior = Object.getOwnPropertyDescriptor(globalThis, name);
  if (Reflect.get(globalThis, name) !== undefined) throw new Error('Prebuilt factory global already exists');
  let factory: unknown;
  const dispose = () => {
    if (factory === undefined || Reflect.get(globalThis, name) !== factory) return;
    if (prior) Object.defineProperty(globalThis, name, prior);
    else if (!Reflect.deleteProperty(globalThis, name)) Reflect.set(globalThis, name, undefined);
  };
  try {
    await load(url, signal);
    factory = Reflect.get(globalThis, name);
    if (signal.aborted) throw signal.reason;
    if (typeof factory !== 'function') throw new Error(`Missing prebuilt factory: ${name}`);
    return { factory: factory as (options: object) => Promise<unknown>, dispose };
  } catch (error) {
    factory = Reflect.get(globalThis, name);
    dispose();
    throw error;
  }
}

function loadClassic(url: string, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const cleanup = () => {
      signal.removeEventListener('abort', abort);
      script.remove();
    };
    const abort = () => {
      cleanup();
      reject(signal.reason);
    };
    script.onload = () => {
      cleanup();
      resolve();
    };
    script.onerror = () => {
      cleanup();
      reject(new Error('Prebuilt factory could not be loaded'));
    };
    signal.addEventListener('abort', abort, { once: true });
    script.async = true;
    script.src = url;
    document.head.append(script);
  });
}
