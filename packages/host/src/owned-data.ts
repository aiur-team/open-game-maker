import {
  OWNED_DATA_REQUEST,
  OWNED_DATA_RESULT,
  type OwnedDataFile,
  type OwnedDataResult,
} from '@ogm/contracts/owned-data';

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
): boolean {
  return (
    BUILD_ID.test(gameId) &&
    BUILD_ID.test(buildId) &&
    grant !== undefined &&
    GRANT.test(grant) &&
    launch.approval.gameId === gameId &&
    launch.approval.buildId === buildId &&
    PACK_ID.test(launch.approval.packId) &&
    INTEGRITY.test(launch.approval.adapterIntegrity)
  );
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
  const appWindow = iframe.ownerDocument.defaultView!;
  const challenge = appWindow.crypto.randomUUID();
  const aborter = new AbortController();
  const { packId, adapterIntegrity } = launch.approval;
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

  let port: MessagePort | undefined;
  const stop = () => {
    aborter.abort();
    clearTimeout(timer);
    appWindow.removeEventListener('message', request);
    port?.close();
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
    try {
      if (!aborter.signal.aborted && iframe.isConnected) {
        reply.postMessage({ type: OWNED_DATA_RESULT, files } satisfies OwnedDataResult);
      }
    } catch {
      // The peer may have closed the port while the local store was opening.
    } finally {
      stop();
    }
  };
  const request = (event: MessageEvent) => {
    if (
      !iframe.isConnected ||
      event.source !== iframe.contentWindow ||
      event.origin !== 'null' ||
      event.data?.type !== OWNED_DATA_REQUEST ||
      event.data?.challenge !== challenge ||
      event.ports.length !== 1
    )
      return;
    // The receiving document supplied the port. A WindowProxy can survive a navigation, but its new document
    // does not inherit this endpoint or the challenge. Never send either files or a port to the WindowProxy.
    appWindow.removeEventListener('message', request);
    port = event.ports[0]!;
    void sendFiles(port);
  };
  const timer = setTimeout(stop, TIMEOUT_MS);
  appWindow.addEventListener('message', request);
  iframe.referrerPolicy = 'no-referrer';
  // Only validated IDs, hashes, UUIDs and restricted HTTP(S) origins enter this markup.
  iframe.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><body><script crossorigin="anonymous" referrerpolicy="no-referrer" integrity="${adapterIntegrity}" src="${adapter}" data-ogm-owned-data-challenge="${challenge}" data-ogm-owned-data-parent="${appOrigin}" data-ogm-owned-data-base="${assetBase}"></script>`;
  return stop;
}
