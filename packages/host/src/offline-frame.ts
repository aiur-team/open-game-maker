export const OFFLINE_CONTENT_ORIGIN = 'https://ogm-offline.invalid';

export type OfflineFiles = Record<string, { contentType: string; base64: string }>;

/** Serves only files in the archive. A miss never falls through to the browser's network transport. */
export function installOfflineResources(files: OfflineFiles): void {
  const base = new URL(document.baseURI);
  const fetchBlob = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input), base);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const signal = init?.signal ?? request?.signal;
    signal?.throwIfAborted();
    if (method !== 'GET' && method !== 'HEAD') {
      throw new TypeError(`Offline export cannot load ${url.href}`);
    }
    // Decoders can turn packaged bytes into object URLs. The browser checks their storage partition.
    if (url.protocol === 'blob:' && url.origin === 'null') return fetchBlob(input, init);
    if (url.origin !== OFFLINE_CONTENT_ORIGIN) throw new TypeError(`Offline export cannot load ${url.href}`);
    let path: string | undefined;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      // Malformed URL escapes cannot name a packaged file.
    }
    const file = path !== undefined && Object.hasOwn(files, path) ? files[path] : undefined;
    if (!file) return new Response(null, { status: 404, statusText: 'File is not in this export' });
    const bytes = method === 'HEAD' ? null : Uint8Array.from(atob(file.base64), (byte) => byte.charCodeAt(0));
    return new Response(bytes, { headers: { 'Content-Type': file.contentType } });
  };
}
