import { bindAssetFrame } from './asset-frame.js';

/** The games host's bootstrap page for one build. */
export function bootstrapUrl(options: {
  gamesOrigin: string;
  gameId: string;
  buildId: string;
  params?: URLSearchParams;
}): URL {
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
  return destination;
}

/** Name a frame that is not in the page yet: a form reaches it by name, and Chromium ignores a name set later. */
export function nameFrame(frame: HTMLIFrameElement): void {
  const name = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0'));
  frame.name = `ogm_${name.join('')}`;
}

/** Send a bound, named frame whose blank page has loaded to the bootstrap, with its proof in a POST body. */
export function openBootstrap(frame: HTMLIFrameElement, binding: { proof: string; arm(): void }, page: URL): void {
  binding.arm();
  const form = frame.ownerDocument.createElement('form');
  form.hidden = true;
  form.method = 'POST';
  form.action = page.href;
  form.target = frame.name;
  // This POST carries transport data, not a user-facing form control.
  form.addEventListener('formdata', (event) => event.formData.append('proof', binding.proof));
  frame.ownerDocument.body.append(form);
  try {
    form.submit();
  } finally {
    form.remove();
  }
}

/** Navigate one fresh opaque iframe to the unprivileged games-host bootstrap. */
export function navigateAssetFrame(
  frame: HTMLIFrameElement,
  options: {
    gamesOrigin: string;
    gameId: string;
    buildId: string;
    params?: URLSearchParams;
    onProgress?: () => void;
    previewTicket?: string;
    liveTicket?: string;
    snapshotId?: string;
    assetApiUrl?: (path: string) => string;
    assetCdnRoot?: string;
  },
): { connected: Promise<boolean>; dispose(): void } {
  const page = bootstrapUrl(options);
  const binding = bindAssetFrame(frame, options.gameId, options.buildId, {
    frameBinding: true,
    ...(options.assetApiUrl ? { assetApiUrl: options.assetApiUrl } : {}),
    ...(options.assetCdnRoot ? { cdnRoot: options.assetCdnRoot } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    ...(options.previewTicket ? { previewTicket: options.previewTicket } : {}),
    ...(options.liveTicket ? { liveTicket: options.liveTicket } : {}),
    ...(options.snapshotId !== undefined ? { snapshotId: options.snapshotId } : {}),
  });
  nameFrame(frame);
  let disposed = false;
  void binding.ready.then((ready) => {
    if (!ready || disposed) return;
    try {
      openBootstrap(frame, binding, page);
    } catch {
      binding.dispose();
    }
  });
  return {
    connected: binding.connected,
    dispose() {
      if (disposed) return;
      disposed = true;
      binding.dispose();
    },
  };
}
