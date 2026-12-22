import { keptFile, keepFile, sha256Hex } from './asset-cas.js';
import type { Opening } from './asset-opening.js';

const TYPE = 'ogm.frame.runtime';
const PATH = /^\/frame-runtime\/([0-9a-f]{64})\.js$/u;
const MAX_BYTES = 4 * 1024 * 1024;

/** The runtime from this device, or from the games host once per version. Null leaves the frame to load it itself. */
async function readRuntime(
  origin: string,
  path: string,
  signal: AbortSignal,
  onBytes: (received: number) => void,
): Promise<ArrayBuffer | null> {
  const hash = PATH.exec(path)?.[1];
  if (!hash) return null;
  const kept = await keptFile('frame-runtime', hash);
  if (kept) return kept;
  const response = await fetch(origin + path, { credentials: 'omit', redirect: 'error', signal });
  if (response.status !== 200 || !response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.byteLength;
    if (size > MAX_BYTES) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(next.value);
    onBytes(size);
  }
  const bytes = new Uint8Array(size);
  chunks.reduce((offset, chunk) => (bytes.set(chunk, offset), offset + chunk.byteLength), 0);
  const body = bytes.buffer;
  if ((await sha256Hex(body)) !== hash) return null;
  void keepFile('frame-runtime', body.slice(0));
  return body;
}

/**
 * Answer one opaque frame's request for its runtime. The frame has no HTTP cache of its own, so without this every open
 * downloads the runtime again. The bytes are public code, and the frame checks them against the hash it was built with.
 */
export function serveFrameRuntime(
  frame: HTMLIFrameElement,
  gamesOrigin: string,
  proof: string,
  onProgress?: (opening: Opening) => void,
): () => void {
  const controller = new AbortController();
  const stop = () => {
    window.removeEventListener('message', answer);
    controller.abort();
  };
  const answer = (event: MessageEvent<unknown>) => {
    if (!event.source || event.source !== frame.contentWindow || event.origin !== 'null') return;
    const data = event.data as { type?: unknown; path?: unknown; proof?: unknown; bytes?: unknown } | null;
    if (data?.type !== TYPE || data.proof !== proof || typeof data.path !== 'string') return;
    window.removeEventListener('message', answer);
    // The page names the size: the `content-length` of a compressed answer is not that. An older page names none.
    const bytes = Number(data.bytes) || Infinity;
    const report = (received: number) => onProgress?.({ runtime: Math.min(1, received / bytes), code: 0 });
    void readRuntime(gamesOrigin, data.path, controller.signal, report)
      .catch(() => null)
      .then((body) => {
        if (controller.signal.aborted) return;
        // An opaque frame has no origin to name; it gets public code and nothing else.
        frame.contentWindow?.postMessage({ type: TYPE, body }, '*', body ? [body] : []);
      });
  };
  window.addEventListener('message', answer);
  return stop;
}
