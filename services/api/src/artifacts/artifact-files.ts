const MAX_FILES = 32;
const MAX_FILE_BYTES = 256 * 1024;
const PARALLEL = 6;
/** Tells the app's broker that the body is several files: a JSON line naming them, then their bytes in that order. */
const FILES_TYPE = 'application/x-ogm-files';

type Part = { path: string; size: number; type: string; body: ArrayBuffer };

async function part(path: string, response: Response): Promise<Part | undefined> {
  if (
    response.status !== 200 ||
    response.headers.get('x-ogm-transformed-integrity') !== 'identity' ||
    Number(response.headers.get('content-length') ?? 0) > MAX_FILE_BYTES
  ) {
    void response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  try {
    const body = await response.arrayBuffer();
    if (body.byteLength > MAX_FILE_BYTES) return undefined;
    return { path, size: body.byteLength, type: response.headers.get('x-ogm-asset-content-type') ?? '', body };
  } catch {
    return undefined;
  }
}

/**
 * Small files of one build in one answer. The first is the request's own: when it can't be in the batch it is answered
 * alone, as if nothing else was asked for. Another file that can't be is left out, and the app asks for it by itself.
 */
export async function artifactFiles(paths: string[], read: (path: string) => Promise<Response>): Promise<Response> {
  const [own, ...others] = [...new Set(paths)].slice(0, MAX_FILES) as [string, ...string[]];
  const first = await read(own);
  if (
    first.status !== 200 ||
    first.headers.get('x-ogm-transformed-integrity') !== 'identity' ||
    !(Number(first.headers.get('content-length') ?? Infinity) <= MAX_FILE_BYTES)
  )
    return first;
  const headers = new Headers(first.headers);
  const parts: (Part | undefined)[] = [await part(own, first)];
  let next = 0;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (next < others.length) {
        const index = next++;
        parts[index + 1] = await part(others[index]!, await read(others[index]!));
      }
    }),
  );
  const sent = parts.filter((entry) => entry !== undefined);
  const head = new TextEncoder().encode(
    `${JSON.stringify(sent.map(({ path, size, type }) => ({ path, size, type })))}\n`,
  );
  const body = new Blob([head, ...sent.map((entry) => entry.body)]);
  headers.set('X-OGM-Asset-Content-Type', FILES_TYPE);
  headers.set('content-length', String(body.size));
  return new Response(body.stream(), { status: 200, headers });
}
