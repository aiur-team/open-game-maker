export const OFFLINE_EXPORT_KEY = '__gmOfflineExport';

export interface OfflineFrameIdentity {
  hostOrigin: string;
  nonce: string;
}

export function offlineHelloId(side: 'game' | 'host', nonce: string): string {
  return `offline-${side}-${nonce}`;
}

/** Only the opaque document assembled by the exporter opts into the offline handshake. */
export function readOfflineFrameIdentity(): OfflineFrameIdentity | undefined {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    window.parent === window ||
    document.URL !== 'about:srcdoc'
  )
    return;
  const value: unknown = Reflect.get(window, OFFLINE_EXPORT_KEY);
  if (typeof value !== 'object' || value === null || !('hostOrigin' in value) || !('nonce' in value)) return;
  const { hostOrigin, nonce } = value;
  if (typeof nonce !== 'string' || !/^[0-9a-f]{32}$/u.test(nonce) || typeof hostOrigin !== 'string') return;
  if (hostOrigin === 'null') return { hostOrigin, nonce };
  try {
    const origin = new URL(hostOrigin);
    if (['http:', 'https:'].includes(origin.protocol) && origin.origin === hostOrigin) return { hostOrigin, nonce };
  } catch {
    return;
  }
}
