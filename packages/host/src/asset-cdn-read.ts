import type { CachedBlob } from './asset-cas.js';
import type { ReportBytes } from './asset-opening.js';

/**
 * A shared blob `a/<sha256>.<ext>` is stored on the asset CDN under the same name (#3307). Text types are left to the
 * games host: it may rewrite them for drafts and forks, and the CDN copy is the unrewritten source.
 */
const CDN_PATH = /^a\/([0-9a-f]{64}\.[a-z0-9]{1,12})$/u;
const REWRITABLE = /\.(?:html|js|mjs|css|json|svg)$/u;
/** A CDN that sends nothing for this long is treated as down, so the request still has time to reach the NUC. */
const CDN_IDLE_MS = 8_000;
/**
 * Fewer bytes than this in that time are a dripping connection: they must not hold off the NUC forever. This is no
 * minimum speed for the file. A slow phone shares its connection between a game's files, so each comes slowly (#3800).
 */
const CDN_DRIP_BYTES = 4_096;

/** An https directory URL with no query, fragment or credentials. */
export function validCdnRoot(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.pathname.endsWith('/') && url.origin + url.pathname === value;
  } catch {
    return false;
  }
}

/** The CDN key for a request path, or undefined when the path must come from the games host. */
export function cdnKey(path: string): string | undefined {
  const key = CDN_PATH.exec(path)?.[1];
  return key && !REWRITABLE.test(key) ? key : undefined;
}

/**
 * Reads one object whole from the CDN and returns it only when its bytes hash to `hash`. Any failure (an error status,
 * a refused private object, a stall, a wrong size or hash) returns null and the caller asks the NUC instead.
 */
export async function readCdnBlob(
  url: string,
  { hash, maxBytes, size }: { hash: string; maxBytes: number; size?: number },
  signal: AbortSignal,
  progress: ReportBytes,
): Promise<CachedBlob | null> {
  const limit = size ?? maxBytes;
  if (signal.aborted || limit > maxBytes) return null;
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const stop = () => {
    controller.abort();
    void reader?.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', stop, { once: true });
  let idle = setTimeout(stop, CDN_IDLE_MS);
  let enough = 0;
  const alive = (received: number) => {
    progress(received, size);
    if (received < enough) return;
    enough = received + CDN_DRIP_BYTES;
    clearTimeout(idle);
    idle = setTimeout(stop, CDN_IDLE_MS);
  };
  try {
    // Never send the app's cookies to the CDN: a private object is authorised by its own token (#3324), not a session.
    const response = await fetch(url, {
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    });
    const length = response.headers.get('content-length');
    if (response.status !== 200 || !response.body || (length !== null && Number(length) > limit)) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      received += next.value.byteLength;
      if (received > limit) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(next.value);
      alive(received);
    }
    if (size !== undefined && received !== size) return null;
    const body = new Uint8Array(received);
    chunks.reduce((offset, chunk) => (body.set(chunk, offset), offset + chunk.byteLength), 0);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    if (Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') !== hash) return null;
    return { body: body.buffer, type: response.headers.get('content-type') ?? '' };
  } catch {
    return null;
  } finally {
    clearTimeout(idle);
    signal.removeEventListener('abort', stop);
  }
}
