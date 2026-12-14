/** Waits before each retry: a stack restart (auto-update) or a loaded host can drop the internal API for a while. */
export const ACCESS_RETRY_MS = [2_000, 5_000, 15_000];

/** The internal API was down or overloaded through every retry: the host's problem, never the game's. */
export class AccessUnavailableError extends Error {}

type AccessInput = {
  apiPort: string | undefined;
  token: string | undefined;
  game: string;
  build: string;
};

type ReadInput = AccessInput & {
  file: string;
  method?: 'GET' | 'HEAD';
  range?: string;
  retryNotFound?: boolean;
  acceptMissing?: boolean;
};

/** Read one scoped file using the internal credential as a header on every request. */
export async function operatorArtifactRead(
  input: ReadInput,
  sleep = (ms: number) => new Promise((done) => setTimeout(done, ms)),
): Promise<Response> {
  if (!input.apiPort || !/^\d+$/u.test(input.apiPort) || !input.token)
    throw new Error('operator artifact access is not configured');
  if (!/^[A-Za-z0-9_-]+$/u.test(input.game) || !/^[A-Za-z0-9_-]+$/u.test(input.build))
    throw new Error('invalid artifact scope');
  let file: string;
  try {
    const parts = input.file.split('/').map(decodeURIComponent);
    if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\\0?#]/u.test(part)))
      throw new Error('invalid artifact path');
    file = parts.map(encodeURIComponent).join('/');
  } catch {
    throw new Error('invalid artifact path');
  }
  const fetchFile = async () => {
    const headers = new Headers({ 'x-ogm-internal': input.token! });
    if (input.range) headers.set('range', input.range);
    const response = await fetch(
      `http://127.0.0.1:${input.apiPort}/internal/operator/games/${encodeURIComponent(input.game)}/builds/${encodeURIComponent(input.build)}/files/${file}`,
      { method: input.method ?? 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(20_000) },
    ).catch(() => {
      throw new AccessUnavailableError('operator artifact access is unavailable');
    });
    const attestedMissing =
      input.acceptMissing && response.status === 404 && response.headers.get('x-ogm-artifact-status') === 'missing';
    if (!response.ok && response.status !== 416 && !attestedMissing) {
      void response.body?.cancel().catch(() => undefined);
      const message = `operator artifact access returned HTTP ${response.status}`;
      throw (input.retryNotFound && response.status === 404) ||
        [408, 429].includes(response.status) ||
        response.status >= 500
        ? new AccessUnavailableError(message)
        : new Error(message);
    }
    return response;
  };
  for (const wait of ACCESS_RETRY_MS) {
    try {
      return await fetchFile();
    } catch (error) {
      if (!(error instanceof AccessUnavailableError)) throw error;
      await sleep(wait);
    }
  }
  return fetchFile();
}
