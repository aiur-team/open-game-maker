import { serveAssetPort } from './asset-broker.js';
import type { FrameStore } from './asset-cas.js';
import { cdnFrameFiles } from './asset-cdn-files.js';
import { bindAssetFrame } from './asset-frame.js';
import { bootstrapUrl, nameFrame, openBootstrap } from './asset-navigate.js';

const TOKEN = /^[A-Za-z0-9_-]{1,1024}\.[A-Za-z0-9_-]{43}$/u;
// Under the frame binding's 10 s handshake timer, which runs until arm().
const TOKEN_TIMEOUT_MS = 8_000;

/**
 * A play token for one build from the API (#3324), or undefined when the API refuses or fails. `held` is the token this
 * frame had: after a newer version came out, only somebody who already plays the old one gets another for it.
 */
export async function fetchPlayToken(
  gameId: string,
  buildId: string,
  apiUrl: (path: string) => string = (path) => path,
  held?: string,
): Promise<string | undefined> {
  try {
    const response = await fetch(apiUrl(`/api/v1/games/${encodeURIComponent(gameId)}/play-token`), {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', 'x-ogm-artifact-request': '1' },
      body: JSON.stringify({ buildId, held }),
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

// A token lasts ten minutes (services/api/src/play-tokens/token.ts), so an older one is not even tried.
const TOKEN_LIFE_MS = 9 * 60_000;
const RENEW_AFTER_MS = 60_000;
// Before the frame binding's own 10 s end, so that the games host still gets its turn.
const CDN_WAIT_MS = 9_000;

type PublishedBuild = {
  gamesCdnOrigin: string;
  gameId: string;
  buildId: string;
  onProgress?: (opening: number) => void;
  assetApiUrl?: (path: string) => string;
};

/** The build's folder on the CDN games origin. */
function buildRoot({ gamesCdnOrigin, gameId, buildId }: PublishedBuild): string {
  const origin = new URL(gamesCdnOrigin);
  if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`)
    throw new TypeError('invalid games CDN origin');
  return `${origin.origin}/g/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`;
}

/** Whether this player's frame could load the build from there now, so without the games host. */
export async function onGamesCdn(options: PublishedBuild): Promise<boolean> {
  const { gameId, buildId, assetApiUrl } = options;
  const token = await fetchPlayToken(gameId, buildId, assetApiUrl);
  return (await cdnFrameFiles(buildRoot(options), `files/${gameId}/${buildId}`, async () => token)) !== null;
}

/**
 * Bind a frame to a published build on the CDN games origin (#3324). `entry` resolves to the build's entry there, or to
 * undefined when the Worker cannot serve this build: a draft or a fork nobody uploaded, an outage. Cloudflare holds a
 * copy only, so such a frame gets its files from the games host through the API, like a preview. So does a frame that
 * started on the Worker, from the first file the Worker can't give.
 */
export function bindPublishedFrame(
  frame: HTMLIFrameElement,
  options: PublishedBuild,
): { binding: ReturnType<typeof bindAssetFrame>; entry: Promise<URL | undefined> } {
  const { gameId, buildId, assetApiUrl, onProgress } = options;
  const root = buildRoot(options);
  let files: FrameStore | null = null;
  const binding = bindAssetFrame(frame, gameId, buildId, {
    startBroker: (port, game, build) =>
      serveAssetPort(port, game, build, {
        ...(files ? { files, playToken: () => playToken() } : {}),
        frameBinding: true,
        ...(assetApiUrl ? { assetApiUrl } : {}),
        ...(onProgress ? { onProgress } : {}),
      }),
  });
  const first = fetchPlayToken(gameId, buildId, assetApiUrl);
  let current = first;
  let issuedAt = Date.now();
  const playToken = (renew = false) => {
    // A failed read is more often the network than the token, so it asks for a new one at most once a minute.
    if (Date.now() - issuedAt > (renew ? RENEW_AFTER_MS : TOKEN_LIFE_MS)) {
      const last = issuedAt;
      issuedAt = Date.now();
      current = current.then(async (held) => {
        const next = await fetchPlayToken(gameId, buildId, assetApiUrl, held);
        // One that failed, for example without a connection, does not count: the next file asks again.
        if (!next) issuedAt = last;
        return next ?? held;
      });
    }
    return current;
  };
  const loading = cdnFrameFiles(root, `files/${gameId}/${buildId}`, playToken);
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), CDN_WAIT_MS));
  const entry = Promise.race([loading, late]).then(async (loaded) => {
    files = loaded;
    if (!loaded) return undefined;
    const address = new URL(`${root}index.html`);
    address.searchParams.set('t', (await first)!);
    return address;
  });
  return { binding, entry };
}

/**
 * Navigate one fresh opaque iframe to a published build's entry on the CDN games origin. The play token goes in the
 * query for the Worker; the proof and app origin go in the fragment, which no server sees.
 */
export function navigateCdnFrame(
  frame: HTMLIFrameElement,
  options: PublishedBuild & { gamesOrigin: string; appOrigin: string; params?: URLSearchParams },
): { connected: Promise<boolean>; dispose(): void } {
  const page = bootstrapUrl(options);
  const { binding, entry } = bindPublishedFrame(frame, options);
  nameFrame(frame);
  let disposed = false;
  let stopRuntime: (() => void) | undefined;
  void Promise.all([binding.ready, entry])
    .then(([ready, address]) => {
      if (!ready || disposed) return;
      if (!address) return void (stopRuntime = openBootstrap(frame, binding, page, options.onProgress));
      for (const [name, value] of options.params ?? []) if (name !== 't') address.searchParams.append(name, value);
      address.hash = new URLSearchParams({ proof: binding.proof, origin: options.appOrigin }).toString();
      binding.arm();
      frame.src = address.href;
    })
    .catch(() => binding.dispose());
  return {
    connected: binding.connected,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopRuntime?.();
      binding.dispose();
    },
  };
}
