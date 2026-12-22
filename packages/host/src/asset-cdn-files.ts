import {
  blobResponse,
  readBlob,
  readNamed,
  sha256Hex,
  storeBlob,
  storeNamed,
  type CachedBlob,
  type FrameStore,
} from './asset-cas.js';
import { readCdnBlob } from './asset-cdn-read.js';

/** The list publish writes for a build (packages/asset-cdn/src/frame.ts): which stored object answers which path. */
type FileList = Record<string, { key: string; bytes: number; integrity?: string }>;

const LIST_TIMEOUT_MS = 8_000;
const WAIT_PROGRESS_MS = 5_000;

/** Files on their way to the device now, by hash, for every frame: a second request gets the first one's bytes. */
const inflight = new Map<string, Promise<CachedBlob | null>>();

/** Waiting on another request's download is not silence: that request has the idle timeout. */
async function waitFor<T>(pending: Promise<T>, progress: () => void): Promise<T> {
  const timer = setInterval(progress, WAIT_PROGRESS_MS);
  try {
    return await pending;
  } finally {
    clearInterval(timer);
  }
}

/**
 * Every file of one published build from the games Worker (#3324), so that a game needs neither the games host nor the
 * API for bytes; null when the Worker does not hold the build, and no answer for a file it can't give. `root` is the
 * build's folder there. `token` gives the play token, or a new one after a failed read. The device keeps each file by
 * its hash. It keeps the list by `name`, and one small request per frame asks whether that list is still the current one.
 */
export async function cdnFrameFiles(
  root: string,
  name: string,
  token: (renew: boolean) => Promise<string | undefined>,
): Promise<FrameStore | null> {
  const read = async <T>(file: string, load: (url: string) => Promise<T | null>): Promise<T | null> => {
    for (const renew of [false, true]) {
      const issued = await token(renew);
      const result = issued ? await load(`${root}${file}?t=${encodeURIComponent(issued)}`) : null;
      if (result) return result;
    }
    return null;
  };
  const kept = await readNamed(name);
  const have = kept && (await sha256Hex(kept));
  const list = await read<FileList>('files.json', async (url) => {
    try {
      const response = await fetch(have ? `${url}&have=${have}` : url, {
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
      });
      const current = response.status === 204 ? kept : response.status === 200 ? await response.arrayBuffer() : null;
      if (!current) return null;
      const { files } = JSON.parse(new TextDecoder().decode(current)) as { files: FileList };
      if (current !== kept) void storeNamed(name, current);
      return files;
    } catch {
      return null;
    }
  });
  if (!list) return null;
  const refuse = (status: number) => ({ response: new Response(null, { status }) });
  // One file the Worker can't give sends the rest of this frame to the games host: it must not cost a wait per file.
  let failed = false;
  return async ({ path, range, limit }, _headers, signal, progress = () => undefined) => {
    const file = Object.hasOwn(list, path) ? list[path]! : undefined;
    if (!file) return refuse(404);
    // The frame asks again with a higher limit.
    if (file.bytes > limit) return refuse(413);
    const hash = file.key.slice(0, 64);
    const running = inflight.get(hash);
    let blob = (running && (await waitFor(running, progress))) ?? (await readBlob(hash));
    // The other request may stop before its file is complete; then this one asks for itself.
    const pending = blob ? undefined : inflight.get(hash);
    if (pending) blob = await waitFor(pending, progress);
    if (!blob && !failed && !signal.aborted) {
      const want = { hash, maxBytes: limit, size: file.bytes };
      const download = read(file.key, async (url) =>
        signal.aborted ? null : readCdnBlob(url, want, signal, progress),
      );
      inflight.set(hash, download);
      const done = () => void (inflight.get(hash) === download && inflight.delete(hash));
      blob = await download;
      // The frame gets its bytes without waiting for the write; a request in between still finds them above.
      if (blob) void storeBlob(hash, blob.body, blob.type).finally(done);
      else done();
    }
    if (!blob) {
      failed ||= !signal.aborted;
      // The games host gets its full time too.
      progress();
      return {};
    }
    const response = blobResponse(blob, range);
    if (file.integrity) response.headers.set('x-ogm-transformed-integrity', file.integrity);
    return { response };
  };
}
