import { transformedIntegrityFor } from './asset-client.js';

const MAX_MODULE_BYTES = 16 * 1024 * 1024;
const MAX_GRAPH_BYTES = 64 * 1024 * 1024;
const MAX_MODULES = 2048;

type ModuleType = 'js' | 'json' | 'css' | 'wasm';
type Reader = { read(path: string, maximumBytes?: number): Promise<ArrayBuffer> };

export async function verifyIntegrity(bytes: ArrayBuffer, integrity: string, required = false): Promise<void> {
  if (!integrity && !required) return;
  const matches = [
    ...integrity.matchAll(/(?:^|\s)(sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})(?:\?[^\s]+)?(?=\s|$)/gu),
  ];
  if (!matches.length) throw new Error('Unsupported module integrity');
  const strongest = matches.some((match) => match[1] === 'sha512')
    ? 'sha512'
    : matches.some((match) => match[1] === 'sha384')
      ? 'sha384'
      : 'sha256';
  const transformed = transformedIntegrityFor(bytes);
  if (transformed && transformed !== 'identity') {
    const proof =
      /^sha256-([A-Za-z0-9+/]{43}=) sha384-([A-Za-z0-9+/]{64}) sha512-([A-Za-z0-9+/]{86}==);sha256-([A-Za-z0-9+/]{43}=)$/u.exec(
        transformed,
      );
    if (!proof) throw new Error('Invalid transformed integrity');
    const original = strongest === 'sha512' ? proof[3] : strongest === 'sha384' ? proof[2] : proof[1];
    if (!matches.some((match) => match[1] === strongest && match[2] === original))
      throw new Error('Module integrity mismatch');
    const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const encoded = btoa(Array.from(actual, (byte) => String.fromCharCode(byte)).join(''));
    if (encoded !== proof[4]) throw new Error('Module integrity mismatch');
    return;
  }
  const digest = new Uint8Array(await crypto.subtle.digest(strongest.toUpperCase().replace('SHA', 'SHA-'), bytes));
  const encoded = btoa(Array.from(digest, (byte) => String.fromCharCode(byte)).join(''));
  if (!matches.some((match) => match[1] === strongest && match[2] === encoded))
    throw new Error('Module integrity mismatch');
}

/** Restrict the module shim's resolution and source hooks to one authorized build. */
export function createModuleHooks(
  rootUrl: string,
  client: Reader,
  limits: { maxModuleBytes?: number; maxGraphBytes?: number; maxModules?: number } = {},
): {
  resolve(id: string, parent: string, defaultResolve: (id: string, parent: string) => string): string;
  source(
    url: string,
    options: RequestInit,
  ): Promise<{ url: string; type: ModuleType; source: string | WebAssembly.Module }>;
} {
  const root = new URL(rootUrl);
  if (
    !['https:', 'http:'].includes(root.protocol) ||
    !root.pathname.endsWith('/') ||
    root.search ||
    root.hash ||
    root.username ||
    root.password
  )
    throw new TypeError('invalid module root');
  const maxModuleBytes = limits.maxModuleBytes ?? MAX_MODULE_BYTES;
  const maxGraphBytes = limits.maxGraphBytes ?? MAX_GRAPH_BYTES;
  const maxModules = limits.maxModules ?? MAX_MODULES;
  if (
    !Number.isSafeInteger(maxModuleBytes) ||
    maxModuleBytes < 1 ||
    maxModuleBytes > MAX_MODULE_BYTES ||
    !Number.isSafeInteger(maxGraphBytes) ||
    maxGraphBytes < 1 ||
    maxGraphBytes > MAX_GRAPH_BYTES ||
    !Number.isSafeInteger(maxModules) ||
    maxModules < 1 ||
    maxModules > MAX_MODULES
  )
    throw new TypeError('invalid module limits');
  const seen = new Set<string>();
  const waiters: (() => void)[] = [];
  let active = 0;
  let totalBytes = 0;
  let reservedBytes = 0;
  let stopped = false;
  const wake = () => {
    for (const resolve of waiters.splice(0)) resolve();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    wake();
  };
  const enter = async (): Promise<number> => {
    for (;;) {
      if (stopped) throw new Error('module graph unavailable');
      const available = maxGraphBytes - totalBytes - reservedBytes;
      if (active < 4 && (available >= maxModuleBytes || (active === 0 && available > 0))) {
        const reservation = Math.min(available, maxModuleBytes);
        active += 1;
        reservedBytes += reservation;
        return reservation;
      }
      if (active === 0 && available <= 0) {
        stop();
        throw new Error('module graph too large');
      }
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
  };
  const leave = (reservation: number) => {
    active -= 1;
    reservedBytes -= reservation;
    wake();
  };
  const checked = (value: string) => {
    const url = new URL(value);
    const inBuild = url.pathname.startsWith(root.pathname);
    const shared = /^\/a\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(url.pathname);
    if (url.origin !== root.origin || (!inBuild && !shared) || url.username || url.password)
      throw new TypeError('module outside selected build');
    const parts = (inBuild ? url.pathname.slice(root.pathname.length) : url.pathname.slice(1))
      .split('/')
      .map(decodeURIComponent);
    if (parts.some((part) => !part || part === '.' || part === '..' || /[/\\]/u.test(part) || part.includes('\0')))
      throw new TypeError('invalid module path');
    return url;
  };
  return {
    resolve(id, parent, defaultResolve) {
      return checked(defaultResolve(id, parent)).href;
    },
    async source(value, options) {
      let reservation = 0;
      try {
        const url = checked(value);
        if (/\.css$/iu.test(url.pathname)) throw new Error('CSS module assets need authenticated rewriting');
        if (stopped) throw new Error('module graph unavailable');
        if (!seen.has(url.href) && seen.size >= maxModules) {
          stop();
          throw new Error('module graph too large');
        }
        seen.add(url.href);
        reservation = await enter();
        if (stopped) throw new Error('module graph unavailable');
        const path = url.pathname.startsWith(root.pathname)
          ? url.pathname.slice(root.pathname.length)
          : url.pathname.slice(1);
        const bytes = await client.read(path, reservation);
        if (stopped) throw new Error('module graph unavailable');
        if (bytes.byteLength > reservation) {
          stop();
          throw new Error('module graph too large');
        }
        totalBytes += bytes.byteLength;
        await verifyIntegrity(bytes, options.integrity ?? '');
        const type: ModuleType = /\.json$/iu.test(url.pathname)
          ? 'json'
          : /\.css$/iu.test(url.pathname)
            ? 'css'
            : /\.wasm$/iu.test(url.pathname)
              ? 'wasm'
              : 'js';
        const source =
          type === 'wasm' ? await WebAssembly.compile(bytes) : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return { url: url.href, type, source };
      } finally {
        if (reservation) leave(reservation);
      }
    },
  };
}
