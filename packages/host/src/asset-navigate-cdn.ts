import { bindAssetFrame } from './asset-frame.js';
import type { Opening } from './asset-opening.js';

const TOKEN = /^[A-Za-z0-9_-]{1,1024}\.[A-Za-z0-9_-]{43}$/u;
// Under the frame binding's 10 s handshake timer, which runs until arm().
const TOKEN_TIMEOUT_MS = 8_000;

/** A play token for one build from the API (#3324), or undefined when the API refuses or fails. */
export async function fetchPlayToken(
  gameId: string,
  buildId: string,
  apiUrl: (path: string) => string = (path) => path,
): Promise<string | undefined> {
  try {
    const response = await fetch(apiUrl(`/api/v1/games/${encodeURIComponent(gameId)}/play-token`), {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', 'x-ogm-artifact-request': '1' },
      body: JSON.stringify({ buildId }),
      redirect: 'error',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    if (response.status !== 200) return undefined;
    const { token } = (await response.json()) as { token?: unknown };
    return typeof token === 'string' && TOKEN.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Navigate one fresh opaque iframe to a published build's entry on the CDN games origin (#3324), the prod path that
 * needs no NUC games host. The play token goes in the query for the Worker; the proof and app origin go in the
 * fragment, which no server sees. The build's hashed blobs are read from the same build path with the token.
 */
export function navigateCdnFrame(
  frame: HTMLIFrameElement,
  options: {
    gamesCdnOrigin: string;
    appOrigin: string;
    gameId: string;
    buildId: string;
    params?: URLSearchParams;
    onProgress?: (opening: Opening) => void;
    assetApiUrl?: (path: string) => string;
  },
): { connected: Promise<boolean>; dispose(): void } {
  const origin = new URL(options.gamesCdnOrigin);
  if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`)
    throw new TypeError('invalid games CDN origin');
  const root = `${origin.origin}/g/${encodeURIComponent(options.gameId)}/${encodeURIComponent(options.buildId)}/`;
  let token: string | undefined;
  const binding = bindAssetFrame(frame, options.gameId, options.buildId, {
    frameBinding: true,
    cdnRoot: root,
    cdnToken: () => token,
    ...(options.assetApiUrl ? { assetApiUrl: options.assetApiUrl } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
  });
  let disposed = false;
  void Promise.all([binding.ready, fetchPlayToken(options.gameId, options.buildId, options.assetApiUrl)])
    .then(([ready, issued]) => {
      if (disposed) return;
      if (!ready || !issued) return binding.dispose();
      token = issued;
      binding.arm();
      const destination = new URL(`${root}index.html`);
      destination.search = options.params?.toString() ?? '';
      destination.searchParams.set('t', issued);
      destination.hash = new URLSearchParams({ proof: binding.proof, origin: options.appOrigin }).toString();
      frame.src = destination.href;
    })
    .catch(() => binding.dispose());
  return {
    connected: binding.connected,
    dispose() {
      if (disposed) return;
      disposed = true;
      binding.dispose();
    },
  };
}
