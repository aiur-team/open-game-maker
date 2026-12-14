import type { GameManifest } from './game.js';

type Requirements = NonNullable<GameManifest['wasmRuntime']>;
type Scope = {
  WebAssembly?: { validate(bytes: Uint8Array<ArrayBuffer>): boolean };
  crossOriginIsolated?: boolean;
  SharedArrayBuffer?: unknown;
  document?: {
    createElement(tag: 'canvas'): {
      getContext(id: 'webgl'): { getExtension(name: 'WEBGL_lose_context'): { loseContext(): void } | null } | null;
      getContext(id: 'webgl2'): { getExtension(name: 'WEBGL_lose_context'): { loseContext(): void } | null } | null;
    };
  };
};

// Small valid modules that each use the named instruction; validate never fetches the engine.
const PROBES: Record<NonNullable<Requirements['features']>[number], Uint8Array<ArrayBuffer>> = {
  simd: new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 22, 1, 20, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 11,
  ]),
  'bulk-memory': new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 3, 1, 0, 1, 10, 14, 1, 12, 0, 65, 0, 65, 0, 65, 0,
    252, 10, 0, 0, 11,
  ]),
};

// Shared memory and an atomic load, so isolation alone cannot produce a false positive.
const THREADS = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 4, 1, 3, 1, 1, 10, 11, 1, 9, 0, 65, 0, 254, 16, 2, 0,
  26, 11,
]);

/** Check again in the frame, where feature and isolation permissions can differ from the app's. */
export function missingWasmRequirement(
  requirements: Requirements,
  scope: Scope = globalThis,
  { checkIsolation = true } = {},
): string | undefined {
  if (typeof scope.WebAssembly?.validate !== 'function') return 'WebAssembly';
  for (const feature of requirements.features ?? []) {
    try {
      if (!PROBES[feature] || !scope.WebAssembly.validate(PROBES[feature])) return feature;
    } catch {
      return feature;
    }
  }
  if (requirements.threads) {
    try {
      if (
        (checkIsolation && (!scope.crossOriginIsolated || typeof scope.SharedArrayBuffer !== 'function')) ||
        !scope.WebAssembly.validate(THREADS)
      )
        return 'threads';
    } catch {
      return 'threads';
    }
  }
  if (requirements.webgl || requirements.webgl2) {
    try {
      const canvas = scope.document?.createElement('canvas');
      const context = requirements.webgl2
        ? canvas?.getContext('webgl2')
        : (canvas?.getContext('webgl') ?? canvas?.getContext('webgl2'));
      if (!context) return requirements.webgl2 ? 'webgl2' : 'webgl';
      context.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      return requirements.webgl2 ? 'webgl2' : 'webgl';
    }
  }
  return undefined;
}
