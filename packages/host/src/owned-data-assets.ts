import { createAssetClient, requireExactIntegrity } from './asset-client.js';
import { createAssetFetch } from './asset-fetch.js';
import { installAssetScripts } from './asset-script.js';

/** Install the authenticated asset channel delivered to an approved owned-data adapter. */
export function installOwnedDataAssets(
  port: MessagePort,
  options: { assetBase: string; gameId: string; buildId: string },
): { dispose(): void } {
  const client = createAssetClient(port);
  const exactClient = {
    async request(...args: Parameters<typeof client.request>) {
      const result = await client.request(...args);
      requireExactIntegrity(result.body);
      return result;
    },
  };
  const previousFetch = globalThis.fetch;
  let installedFetch: typeof fetch | undefined;
  let scripts: ReturnType<typeof installAssetScripts> | undefined;
  let closed = false;
  const dispose = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('pagehide', pagehide);
    const attempt = (cleanup: () => void) => {
      try {
        cleanup();
      } catch {
        // Keep releasing resources if one cleanup fails.
      }
    };
    attempt(() => scripts?.dispose());
    attempt(() => client.close());
    if (installedFetch && globalThis.fetch === installedFetch) globalThis.fetch = previousFetch;
  };
  const pagehide = (event: PageTransitionEvent) => {
    if (!event.persisted) dispose();
  };
  try {
    installedFetch = createAssetFetch(options.assetBase, options.gameId, options.buildId, exactClient, previousFetch);
    scripts = installAssetScripts(options.assetBase, exactClient, { requireIntegrity: true });
    globalThis.fetch = installedFetch;
    window.addEventListener('pagehide', pagehide);
    return { dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
