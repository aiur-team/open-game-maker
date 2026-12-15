import { serveAssetPort } from './asset-broker.js';

const HANDSHAKE_TIMEOUT_MS = 10_000;
const NAVIGATION_TIMEOUT_MS = 120_000;
const INIT = 'ogm.asset.init';
const READY = 'ogm.asset.ready';

function createProof(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Bind a fresh, unattached iframe, append it, await `ready`, then arm immediately
 * before its bootstrap POST navigation. Put `proof` in the POST body, never a URL.
 * A transferred port alone cannot activate the broker after a navigation race.
 */
export function bindAssetFrame(
  frame: HTMLIFrameElement,
  gameId: string,
  buildId: string,
  options: {
    createChannel?: () => MessageChannel;
    startBroker?: typeof serveAssetPort;
    timeoutMs?: number;
    onProgress?: () => void;
    previewTicket?: string;
    liveTicket?: string;
    snapshotId?: string;
    frameBinding?: boolean;
  } = {},
): { proof: string; ready: Promise<boolean>; connected: Promise<boolean>; arm(): void; dispose(): void } {
  if (!/^[A-Za-z0-9_-]+$/u.test(gameId) || !/^[A-Za-z0-9_-]+$/u.test(buildId)) throw new TypeError('invalid build');
  const sandboxed = () => frame.sandbox.contains('allow-scripts') && !frame.sandbox.contains('allow-same-origin');
  if (!sandboxed()) throw new TypeError('frame must have an opaque sandbox');
  if (frame.isConnected || frame.hasAttribute('src') || frame.hasAttribute('srcdoc'))
    throw new TypeError('frame must be fresh and unnavigated');
  const proof = createProof();
  let channel: MessageChannel | undefined;
  let stopBroker: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let initialLoaded = false;
  let armed = false;
  let loaded = false;
  let resolveReady!: (ready: boolean) => void;
  const ready = new Promise<boolean>((resolve) => (resolveReady = resolve));
  let resolveConnected!: (connected: boolean) => void;
  const connected = new Promise<boolean>((resolve) => (resolveConnected = resolve));
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (!initialLoaded) resolveReady(false);
    resolveConnected(false);
    frame.removeEventListener('load', onLoad);
    if (timer !== undefined) clearTimeout(timer);
    stopBroker?.();
    channel?.port1.close();
    channel?.port2.close();
  };
  const onLoad = () => {
    if (disposed) return;
    if (!initialLoaded) {
      initialLoaded = true;
      resolveReady(true);
      return;
    }
    if (!armed) return dispose();
    if (loaded || !sandboxed() || !frame.contentWindow) return dispose();
    loaded = true;
    try {
      channel = (options.createChannel ?? (() => new MessageChannel()))();
      const current = channel;
      current.port1.onmessage = (event: MessageEvent) => {
        if (disposed) return;
        if (event.ports.length || event.data?.type !== READY || event.data?.proof !== proof) return dispose();
        current.port1.onmessage = null;
        if (timer !== undefined) clearTimeout(timer);
        try {
          const limits = {
            ...(options.onProgress ? { onProgress: options.onProgress } : {}),
            ...(options.previewTicket ? { previewTicket: options.previewTicket } : {}),
            ...(options.liveTicket ? { liveTicket: options.liveTicket } : {}),
            ...(options.snapshotId !== undefined ? { snapshotId: options.snapshotId } : {}),
            ...(options.frameBinding ? { frameBinding: true } : {}),
          };
          stopBroker = Object.keys(limits).length
            ? (options.startBroker ?? serveAssetPort)(current.port1, gameId, buildId, limits)
            : (options.startBroker ?? serveAssetPort)(current.port1, gameId, buildId);
          resolveConnected(true);
        } catch {
          dispose();
        }
      };
      current.port1.onmessageerror = dispose;
      current.port1.start();
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(dispose, options.timeoutMs ?? HANDSHAKE_TIMEOUT_MS);
      frame.contentWindow.postMessage({ type: INIT }, '*', [current.port2]);
    } catch {
      dispose();
    }
  };
  frame.addEventListener('load', onLoad);
  timer = setTimeout(dispose, options.timeoutMs ?? HANDSHAKE_TIMEOUT_MS);
  return {
    proof,
    ready,
    connected,
    arm() {
      if (disposed || !initialLoaded || armed) throw new Error('frame is not ready to navigate');
      armed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(dispose, options.timeoutMs ?? NAVIGATION_TIMEOUT_MS);
    },
    dispose,
  };
}
