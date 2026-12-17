import {
  OWNED_DATA_REQUEST,
  OWNED_DATA_RESULT,
  type OwnedDataFile,
  type OwnedDataResult,
} from '@ogm/contracts/owned-data';
import type { GameFrameOptions } from './frame.js';

/** App-owned approval of an audited, archived adapter. Never derive this from a game manifest. */
export interface OwnedDataFrameLaunch {
  approval: Readonly<{ gameId: string; buildId: string; packId: string; adapterIntegrity: string }>;
  /** Check that the current account, session and launch authorization still match the original selection. */
  isCurrent(): boolean;
  getFiles(packId: string, signal: AbortSignal): Promise<readonly OwnedDataFile[] | undefined>;
}

const BUILD_ID = /^[A-Za-z0-9_-]{1,64}$/u;
const GRANT = /^[A-Za-z0-9_-]{43,2048}$/u;
const PACK_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
const INTEGRITY = /^sha256-[A-Za-z0-9+/]{43}=$/u;
const NETWORK_ORIGIN = /^https?:\/\/(?:[a-z\d._-]+|\[[a-f\d:]+\])(?::\d{1,5})?$/u;
const TIMEOUT_MS = 30_000;

export function ownedDataBuildApproved(
  launch: OwnedDataFrameLaunch,
  gameId: string,
  buildId: string,
  grant: string | undefined,
  authenticated = false,
): boolean {
  return (
    BUILD_ID.test(gameId) &&
    BUILD_ID.test(buildId) &&
    (authenticated ? grant === undefined : grant !== undefined && GRANT.test(grant)) &&
    launch.approval.gameId === gameId &&
    launch.approval.buildId === buildId &&
    PACK_ID.test(launch.approval.packId) &&
    INTEGRITY.test(launch.approval.adapterIntegrity)
  );
}

export function ownedDataFrameAllowed(
  options: GameFrameOptions,
  authenticated: boolean,
  ownedData: OwnedDataFrameLaunch | undefined,
): boolean {
  return (
    !ownedData ||
    (options.offlineDocument === undefined &&
      !options.preview &&
      !options.live &&
      options.snapshotId === undefined &&
      options.mode === 'play' &&
      options.build === 'published' &&
      !options.replay &&
      !options.audioOutput &&
      !options.gateEntryAudio &&
      !(authenticated && options.wasmThreads) &&
      Object.keys(options.params ?? {}).length === 0 &&
      ownedDataBuildApproved(ownedData, options.gameId, options.buildId, options.draftGrant, authenticated))
  );
}

/** Let only the approved document request the selected pack through its own port. */
export function listenForOwnedData(
  iframe: HTMLIFrameElement,
  launch: OwnedDataFrameLaunch,
  timeoutMs = TIMEOUT_MS,
  onFailure?: () => void,
): { challenge: string; stop(): void } {
  const appWindow = iframe.ownerDocument.defaultView!;
  const challenge = appWindow.crypto.randomUUID().replaceAll('-', '');
  const aborter = new AbortController();
  const { packId } = launch.approval;

  let port: MessagePort | undefined;
  let requested = false;
  let transferTimer: ReturnType<typeof setTimeout> | undefined;
  const stopTransfer = () => {
    clearTimeout(transferTimer);
    aborter.abort();
    port?.close();
    port = undefined;
  };
  const stop = () => {
    stopTransfer();
    clearTimeout(timer);
    appWindow.removeEventListener('message', request);
  };
  const sendFiles = async (reply: MessagePort) => {
    let files: OwnedDataFile[] | undefined;
    try {
      if (launch.isCurrent()) {
        const stored = await launch.getFiles(packId, aborter.signal);
        // A File's source metadata is unnecessary in the engine. Keep only the pack-relative path and Blob.
        files = stored?.map(({ path, blob }) => ({ path, blob: blob.slice() }));
      }
      if (!launch.isCurrent()) files = undefined;
    } catch {
      files = undefined;
    }
    if (files === undefined && onFailure && !aborter.signal.aborted && iframe.isConnected) {
      stop();
      onFailure();
      return;
    }
    try {
      if (!aborter.signal.aborted && iframe.isConnected) {
        reply.postMessage({ type: OWNED_DATA_RESULT, files } satisfies OwnedDataResult);
      }
    } catch {
      // The peer may have closed the port while the local store was opening.
    } finally {
      if (onFailure) stopTransfer();
      else stop();
    }
  };
  const request = (event: MessageEvent) => {
    if (
      !iframe.isConnected ||
      event.source !== iframe.contentWindow ||
      event.origin !== 'null' ||
      event.data?.challenge !== challenge
    )
      return;
    if (onFailure && event.data?.type === 'ogm.owned-data.failed' && event.ports.length === 0) {
      stop();
      onFailure();
      return;
    }
    if (requested || event.data?.type !== OWNED_DATA_REQUEST || event.ports.length !== 1) return;
    // The receiving document supplied the port. A WindowProxy can survive a navigation, but its new document
    // does not inherit this endpoint or the challenge. Never send either files or a port to the WindowProxy.
    requested = true;
    if (!onFailure) appWindow.removeEventListener('message', request);
    port = event.ports[0]!;
    if (onFailure)
      transferTimer = setTimeout(() => {
        stop();
        onFailure();
      }, TIMEOUT_MS);
    void sendFiles(port);
  };
  const timer = setTimeout(stop, timeoutMs);
  appWindow.addEventListener('message', request);
  return { challenge, stop };
}

/** Install the app-authored opaque document without navigating it to a game-owned HTML entry. */
export function configureOwnedDataFrame(
  iframe: HTMLIFrameElement,
  source: URL,
  appOrigin: string,
  launch: OwnedDataFrameLaunch,
): () => void {
  if (!NETWORK_ORIGIN.test(appOrigin) || !NETWORK_ORIGIN.test(source.origin))
    throw new Error('Invalid owned-data origin');
  const { challenge, stop } = listenForOwnedData(iframe, launch);
  const { adapterIntegrity } = launch.approval;
  const assetBase = new URL('.', source).href;
  const adapter = new URL('ogm-owned-data-adapter.js', assetBase).href;
  const policy = [
    "default-src 'none'",
    `script-src '${adapterIntegrity}' 'wasm-unsafe-eval'`,
    `connect-src ${assetBase}`,
    'worker-src blob:',
    'img-src blob: data:',
    "style-src 'unsafe-inline'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  iframe.referrerPolicy = 'no-referrer';
  // Only validated IDs, hashes, UUIDs and restricted HTTP(S) origins enter this markup.
  iframe.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><body><script crossorigin="anonymous" referrerpolicy="no-referrer" integrity="${adapterIntegrity}" src="${adapter}" data-ogm-owned-data-challenge="${challenge}" data-ogm-owned-data-parent="${appOrigin}" data-ogm-owned-data-base="${assetBase}"></script>`;
  return stop;
}
