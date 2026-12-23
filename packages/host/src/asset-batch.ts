/**
 * Several small files in one request. A game asks for a hundred pictures and sounds at once, and each used to be its
 * own trip to the API. The files still go through the same checks: one is asked for by path as always, the others are
 * named in `more`, and an API that doesn't know `more` simply answers with the one.
 */
export const BATCH_TYPE = 'application/x-ogm-files';
const MAX_FILES = 32;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_BATCH_BYTES = 1024 * 1024;
const MAX_HEAD_BYTES = 64 * 1024;
const MAX_QUERY_LENGTH = 3_000;
/** Already packed formats only: scripts and data are far smaller as compressed responses of their own. */
const MEDIA = /\.(?:avif|basis|gif|glb|jpe?g|ktx2|m4a|mp3|ogg|png|webp|woff2)$/u;

export type BatchFile = { path: string; hash: string; size: number };
export type BatchPart = { file: BatchFile; body: ArrayBuffer; type: string };

export const batchable = (path: string, size: number | undefined): size is number =>
  size !== undefined && size > 0 && size <= MAX_FILE_BYTES && MEDIA.test(path);

/** The files that fit beside `first`, in the order the game asked for them. */
export function pickBatch(first: BatchFile, waiting: Iterable<BatchFile>): BatchFile[] {
  const files = [first];
  let bytes = first.size;
  let length = 0;
  for (const file of waiting) {
    if (files.length === MAX_FILES) break;
    if (bytes + file.size > MAX_BATCH_BYTES || files.some(({ hash }) => hash === file.hash)) continue;
    length += encodeURIComponent(`${file.path},`).length;
    if (length > MAX_QUERY_LENGTH) break;
    files.push(file);
    bytes += file.size;
  }
  return files;
}

export const batchPath = ([first, ...more]: BatchFile[]): string =>
  `${first!.path}?more=${encodeURIComponent(more.map(({ path }) => path).join(','))}`;

/**
 * Yields each file as soon as its bytes are here: a JSON line naming the files, then their bodies in that order.
 * Anything out of line ends the batch; the files not yielded are then fetched one by one.
 */
export async function* readBatch(
  response: Response,
  files: readonly BatchFile[],
  progress: (receivedBytes?: boolean) => void,
): AsyncGenerator<BatchPart> {
  const reader = response.body!.getReader();
  let held = new Uint8Array(0);
  const more = async (): Promise<boolean> => {
    const { done, value } = await reader.read();
    if (done) return false;
    progress(true);
    const next = new Uint8Array(held.byteLength + value.byteLength);
    next.set(held);
    next.set(value, held.byteLength);
    held = next;
    return true;
  };
  try {
    let end = held.indexOf(10);
    while (end < 0) {
      if (held.byteLength > MAX_HEAD_BYTES || !(await more())) return;
      end = held.indexOf(10);
    }
    const head = JSON.parse(new TextDecoder().decode(held.subarray(0, end))) as Array<{
      path?: unknown;
      size?: unknown;
      type?: unknown;
    }>;
    held = held.slice(end + 1);
    const wanted = new Map(files.map((file) => [file.path, file]));
    for (const { path, size, type } of head) {
      const file = wanted.get(String(path));
      if (!file || size !== file.size) return;
      while (held.byteLength < file.size) if (!(await more())) return;
      yield { file, body: held.slice(0, file.size).buffer, type: typeof type === 'string' ? type : '' };
      held = held.slice(file.size);
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}
