import {
  blobResponse,
  claimStore,
  inflight,
  keepFile,
  keptFile,
  readBlob,
  sha256Hex,
  waitFor,
  type FrameStore,
  type PlanIndex,
} from './asset-cas.js';
import { readCdnBlob } from './asset-cdn-read.js';

/** The list publish writes for a build (packages/asset-cdn/src/frame.ts): which stored object answers which path. */
type FileList = Record<string, { key: string; bytes: number; integrity?: string }>;

const LIST_TIMEOUT_MS = 8_000;
const REST_MS = 60_000;

/** The same list in the form the loading bar counts a build's files by (#3357). */
function indexFiles(files: FileList): PlanIndex {
  const paths = new Map<string, string>();
  const sizes = new Map<string, number>();
  for (const [path, { key, bytes }] of Object.entries(files)) {
    const hash = key.slice(0, 64);
    paths.set(path, hash);
    sizes.set(hash, bytes);
  }
  return { hashes: new Set(sizes.keys()), paths, sizes };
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
  const kept = await keptFile(name);
  const have = kept && (await sha256Hex(kept));
  const found = await read('files.json', async (url) => {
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
      const index = indexFiles(files);
      if (current !== kept) void keepFile(name, current);
      return { files, index };
    } catch {
      return null;
    }
  });
  if (!found) return null;
  const { files: list, index } = found;
  const refuse = (status: number) => ({ response: new Response(null, { status }) });
  // After a file the Worker can't give, the next ones come from the games host: they must not cost a wait each. Once a
  // minute one file tries the Worker again, because it may only have been the connection.
  let restUntil = 0;
  const store: FrameStore = async ({ path, range, limit }, _headers, signal, progress = () => undefined) => {
    const file = Object.hasOwn(list, path) ? list[path]! : undefined;
    if (!file) return refuse(404);
    // The frame asks again with a higher limit.
    if (file.bytes > limit) return refuse(413);
    const hash = file.key.slice(0, 64);
    // Looked up before the device answers: a download that ends meanwhile left its file there, and the answer misses it.
    const before = inflight.get(hash);
    let blob = await readBlob(hash);
    const pending = blob ? undefined : (inflight.get(hash) ?? before);
    if (pending) {
      await waitFor(pending, progress);
      blob = await readBlob(hash);
    }
    // The other request may have stopped before its file was complete; then this one asks for itself.
    if (!blob && performance.now() >= restUntil && !signal.aborted) {
      if (restUntil) restUntil = performance.now() + REST_MS;
      const claim = claimStore(hash);
      const want = { hash, maxBytes: limit, size: file.bytes };
      try {
        blob = await read(file.key, async (url) => (signal.aborted ? null : readCdnBlob(url, want, signal, progress)));
        if (blob) claim.save(blob.body, blob.type);
        if (!signal.aborted) restUntil = blob ? 0 : performance.now() + REST_MS;
      } finally {
        claim.release();
      }
    }
    if (!blob) {
      // The games host gets its full time too.
      progress();
      return {};
    }
    const response = blobResponse(blob, range);
    if (file.integrity) response.headers.set('x-ogm-transformed-integrity', file.integrity);
    return { response };
  };
  store.index = index;
  return store;
}
