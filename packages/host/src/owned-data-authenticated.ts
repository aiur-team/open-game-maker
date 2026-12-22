import { bindAssetFrame } from './asset-frame.js';
import { navigateAssetFrame } from './asset-navigate.js';
import { bindPublishedFrame, navigateCdnFrame } from './asset-navigate-cdn.js';
import type { GameFrameOptions } from './frame.js';
import { listenForOwnedData, type OwnedDataFrameLaunch } from './owned-data.js';

const AUTHENTICATED_TIMEOUT_MS = 6 * 60_000;

export type FrameCdnOptions = {
  /** CDN root for hashed blobs (#3307) */
  assetCdnRoot?: string;
  /** Prod: a finished build's frame and files come from this CDN games origin with a play token (#3324). */
  gamesCdnOrigin?: string;
};

/** This document and its two capabilities are authored by the app, never the game host. */
function privateDocument(options: {
  appOrigin: string;
  assetBase: string;
  proof: string;
  challenge: string;
  adapterIntegrity: string;
}): string {
  const config = JSON.stringify(options).replaceAll('<', '\\u003c');
  const policy = [
    "default-src 'none'",
    "script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'",
    'connect-src blob: data:',
    'worker-src blob:',
    'img-src blob: data:',
    "style-src 'unsafe-inline'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join('; ');
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><script>
(() => {
  document.currentScript.remove();
  const config = ${config};
  let port;
  let stopped = false;
  let timer;
  const close = () => { stopped = true; clearTimeout(timer); port?.close(); };
  const fail = () => {
    if (stopped) return;
    try { parent.postMessage({ type: 'ogm.owned-data.failed', challenge: config.challenge }, config.appOrigin); }
    finally { close(); }
  };
  addEventListener('pagehide', event => { if (!event.persisted) close(); });
  const initialize = event => {
    if (!event.isTrusted || event.source !== parent || event.origin !== config.appOrigin ||
        event.data?.type !== 'ogm.asset.init' || event.ports.length !== 1) return;
    removeEventListener('message', initialize);
    port = event.ports[0];
    let checking = false;
    port.onmessageerror = fail;
    port.onmessage = async message => {
      const data = message.data;
      if (data?.type === 'closed') return fail();
      if (data?.id !== 'owned-adapter' || data?.type === 'started' || data?.type === 'progress') return;
      if (checking || data.status !== 200 || !(data.body instanceof ArrayBuffer) ||
          data.body.byteLength > 16777216 || typeof data.nonce !== 'string') return fail();
      checking = true;
      try {
        port.postMessage({ ack: 'owned-adapter', nonce: data.nonce });
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data.body));
        const actual = 'sha256-' + btoa(Array.from(hash, byte => String.fromCharCode(byte)).join(''));
        if (stopped || actual !== config.adapterIntegrity) return fail();
        const source = new TextDecoder('utf-8', { fatal: true }).decode(data.body);
        const adapter = document.createElement('script');
        adapter.dataset.ogmOwnedDataChallenge = config.challenge;
        adapter.dataset.ogmOwnedDataParent = config.appOrigin;
        adapter.dataset.ogmOwnedDataBase = config.assetBase;
        Object.defineProperty(adapter, 'ogmOwnedDataAssetPort', { value: port, configurable: true });
        port.onmessage = null;
        port.onmessageerror = null;
        clearTimeout(timer);
        adapter.textContent = source;
        const onError = () => fail();
        addEventListener('error', onError);
        try { document.head.append(adapter); }
        finally { removeEventListener('error', onError); }
        if (!stopped && (adapter.dataset.ogmOwnedDataChallenge !== undefined || 'ogmOwnedDataAssetPort' in adapter)) fail();
      } catch { fail(); }
    };
    port.start();
    timer = setTimeout(fail, 300000);
    port.postMessage({ type: 'ogm.asset.ready', proof: config.proof });
    port.postMessage({ id: 'owned-adapter', path: 'ogm-owned-data-adapter.js', limit: 16777216, method: 'GET' });
  };
  addEventListener('message', initialize);
})();
</script>`;
}

export function navigateAuthenticatedOwnedData(
  iframe: HTMLIFrameElement,
  options: {
    gameId: string;
    buildId: string;
    appOrigin: string;
    assetBase: string;
    assetApiUrl?: (path: string) => string;
    assetCdnRoot?: string;
    gamesCdnOrigin?: string;
    onProgress(opening: number): void;
    onFailure(): void;
  },
  launch: OwnedDataFrameLaunch,
): { connected: Promise<boolean>; dispose(): void } {
  const { gamesCdnOrigin } = options;
  const published = gamesCdnOrigin ? bindPublishedFrame(iframe, { ...options, gamesCdnOrigin }) : undefined;
  const binding =
    published?.binding ??
    bindAssetFrame(iframe, options.gameId, options.buildId, {
      frameBinding: true,
      onProgress: options.onProgress,
      ...(options.assetApiUrl ? { assetApiUrl: options.assetApiUrl } : {}),
      ...(options.assetCdnRoot ? { cdnRoot: options.assetCdnRoot } : {}),
    });
  const access = listenForOwnedData(iframe, launch, AUTHENTICATED_TIMEOUT_MS, options.onFailure);
  let disposed = false;
  // Which of the two sources it is must be known before the frame's page starts to ask for files.
  const bound = published ? published.entry.then(() => binding.ready) : binding.ready;
  void bound.then((ready) => {
    if (!ready || disposed) return;
    try {
      binding.arm();
      iframe.srcdoc = privateDocument({
        appOrigin: options.appOrigin,
        assetBase: options.assetBase,
        proof: binding.proof,
        challenge: access.challenge,
        adapterIntegrity: launch.approval.adapterIntegrity,
      });
    } catch {
      options.onFailure();
    }
  });
  return {
    connected: binding.connected,
    dispose() {
      if (disposed) return;
      disposed = true;
      access.stop();
      binding.dispose();
    },
  };
}

export function navigateFrameAssets(
  iframe: HTMLIFrameElement,
  options: GameFrameOptions,
  source: URL,
  appOrigin: string,
  ownedData: OwnedDataFrameLaunch | undefined,
  onProgress: (opening: number) => void,
  onFailure: () => void,
): ReturnType<typeof navigateAssetFrame> {
  // A finished build never changes, so the CDN games origin has it, an owner's draft too. Previews, live builds and
  // snapshots stay on the NUC.
  const plain =
    options.previewTicket === undefined && options.liveTicket === undefined && options.snapshotId === undefined;
  const gamesCdnOrigin = plain ? options.gamesCdnOrigin : undefined;
  if (ownedData) {
    return navigateAuthenticatedOwnedData(
      iframe,
      {
        gameId: options.gameId,
        buildId: options.buildId,
        appOrigin,
        assetBase: new URL('.', source).href,
        assetApiUrl: options.assetApiUrl,
        ...(options.assetCdnRoot ? { assetCdnRoot: options.assetCdnRoot } : {}),
        ...(gamesCdnOrigin ? { gamesCdnOrigin } : {}),
        onProgress,
        onFailure,
      },
      ownedData,
    );
  }
  if (gamesCdnOrigin) {
    return navigateCdnFrame(iframe, {
      gamesCdnOrigin,
      gamesOrigin: source.origin,
      appOrigin,
      gameId: options.gameId,
      buildId: options.buildId,
      params: source.searchParams,
      onProgress,
      ...(options.assetApiUrl ? { assetApiUrl: options.assetApiUrl } : {}),
    });
  }
  return navigateAssetFrame(iframe, {
    gamesOrigin: source.origin,
    gameId: options.gameId,
    buildId: options.buildId,
    params: source.searchParams,
    onProgress,
    assetApiUrl: options.assetApiUrl,
    ...(options.assetCdnRoot ? { assetCdnRoot: options.assetCdnRoot } : {}),
    ...(options.previewTicket ? { previewTicket: options.previewTicket } : {}),
    ...(options.liveTicket ? { liveTicket: options.liveTicket } : {}),
    ...(options.snapshotId !== undefined ? { snapshotId: options.snapshotId } : {}),
  });
}
