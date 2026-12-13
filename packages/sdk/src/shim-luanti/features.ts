import type { GameManifest } from '@ogm/contracts/game';

/** Manifest fields for the pinned port. Initial heap size excludes other browser and worker memory. */
export const luantiManifestFields = {
  wasmRuntime: { family: 'emscripten', threads: true, webgl2: true } satisfies NonNullable<GameManifest['wasmRuntime']>,
  luantiRuntime: { jspi: true, offscreenCanvas: true, initialMemoryBytes: 2_013_265_920 },
} as const;

/** Browser features required by the pinned threaded Luanti build. */
export interface LuantiFeatures {
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  jspi: boolean;
  offscreenCanvas: boolean;
  webgl2: boolean;
}

/** Probe without taking a WebGL context from the game canvas. A successful probe is not a playability test. */
export function detectLuantiFeatures(scope: typeof globalThis = globalThis): LuantiFeatures {
  return {
    crossOriginIsolated: scope.crossOriginIsolated === true,
    sharedArrayBuffer: typeof scope.SharedArrayBuffer === 'function',
    jspi:
      typeof (scope.WebAssembly as (typeof WebAssembly & { Suspending?: unknown }) | undefined)?.Suspending ===
      'function',
    offscreenCanvas: typeof scope.OffscreenCanvas === 'function',
    webgl2: typeof scope.WebGL2RenderingContext === 'function',
  };
}

export function missingLuantiFeatures(features: LuantiFeatures): (keyof LuantiFeatures)[] {
  const required: (keyof LuantiFeatures)[] = [
    'crossOriginIsolated',
    'sharedArrayBuffer',
    'jspi',
    'offscreenCanvas',
    'webgl2',
  ];
  return required.filter((feature) => features[feature] !== true);
}

/** Check before creating the script element; unsupported engines may never call emloop_ready. */
export function loadLuantiRuntime<T>(features: LuantiFeatures, load: () => T): T {
  const missing = missingLuantiFeatures(features);
  if (missing.length) throw new Error(`Luanti requires: ${missing.join(', ')}`);
  return load();
}
