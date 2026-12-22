import { bindAssetFrame } from './asset-frame.js';
import type { Opening } from './asset-opening.js';
import { serveFrameRuntime } from './frame-runtime-store.js';

/** Navigate one fresh opaque iframe to the unprivileged games-host bootstrap. */
export function navigateAssetFrame(
  frame: HTMLIFrameElement,
  options: {
    gamesOrigin: string;
    gameId: string;
    buildId: string;
    params?: URLSearchParams;
    onProgress?: (opening: Opening) => void;
    previewTicket?: string;
    liveTicket?: string;
    snapshotId?: string;
    assetApiUrl?: (path: string) => string;
    assetCdnRoot?: string;
  },
): { connected: Promise<boolean>; dispose(): void } {
  const origin = new URL(options.gamesOrigin);
  if (
    !['http:', 'https:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new TypeError('invalid games origin');
  const destination = new URL(
    `/frame-bootstrap/${encodeURIComponent(options.gameId)}/${encodeURIComponent(options.buildId)}/index.html`,
    origin,
  );
  destination.search = options.params?.toString() ?? '';
  // The app hands the frame its kept runtime. A games host that predates this ignores the flag.
  destination.searchParams.set('appRuntime', '1');
  const binding = bindAssetFrame(frame, options.gameId, options.buildId, {
    frameBinding: true,
    ...(options.assetApiUrl ? { assetApiUrl: options.assetApiUrl } : {}),
    ...(options.assetCdnRoot ? { cdnRoot: options.assetCdnRoot } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    ...(options.previewTicket ? { previewTicket: options.previewTicket } : {}),
    ...(options.liveTicket ? { liveTicket: options.liveTicket } : {}),
    ...(options.snapshotId !== undefined ? { snapshotId: options.snapshotId } : {}),
  });
  const name = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  frame.name = `ogm_${name}`;
  const stopRuntime = serveFrameRuntime(frame, origin.origin, binding.proof, options.onProgress);
  void binding.connected.then((connected) => connected || stopRuntime());
  let disposed = false;
  void binding.ready.then((ready) => {
    if (!ready || disposed) return;
    try {
      binding.arm();
      const form = frame.ownerDocument.createElement('form');
      form.hidden = true;
      form.method = 'POST';
      form.action = destination.href;
      form.target = frame.name;
      // This POST carries transport data, not a user-facing form control.
      form.addEventListener('formdata', (event) => event.formData.append('proof', binding.proof));
      frame.ownerDocument.body.append(form);
      try {
        form.submit();
      } finally {
        form.remove();
      }
    } catch {
      binding.dispose();
    }
  });
  return {
    connected: binding.connected,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopRuntime();
      binding.dispose();
    },
  };
}
