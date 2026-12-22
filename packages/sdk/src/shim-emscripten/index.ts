import type { GameManifest } from '@ogm/contracts';

import { withShimManifestDefaults, type ShimAdapterV1, type ShimHostV1 } from '../shim-core/index.js';
import {
  emscriptenRuntimeConfigV1Schema,
  emscriptenPauseAction,
  type EmscriptenConfigV1,
  type EmscriptenPrebuiltConfigV1,
  type EmscriptenRuntimeConfigV1,
} from './config.js';
import { createEmscriptenExternalAdapter } from './external.js';
import { bootEmscripten, emscriptenCapabilities } from './runtime.js';

export type EmscriptenDirectConfigV1 = Omit<EmscriptenConfigV1, 'save'> & { save?: never };
export type EmscriptenRuntimeDirectConfigV1 =
  EmscriptenDirectConfigV1 | (Omit<EmscriptenPrebuiltConfigV1, 'save'> & { save?: never });

export const emscriptenAdapter = {
  family: 'emscripten',
  protocolVersion: 1,
  capabilities: emscriptenCapabilities,
  configureManifest(manifest: GameManifest, raw: EmscriptenRuntimeConfigV1) {
    const config = emscriptenRuntimeConfigV1Schema.parse(raw);
    const actions = Object.fromEntries(
      Object.entries(config.input).map(
        ([action, binding]) =>
          [
            action,
            binding.kind === 'pad-axis'
              ? 'axis'
              : binding.kind === 'pad-stick' || binding.kind === 'stick'
                ? 'stick'
                : 'button',
          ] as const,
      ),
    );
    return {
      ...withShimManifestDefaults(manifest, { actions: { ...actions, [emscriptenPauseAction]: 'button' } }),
      wasmRuntime: { ...manifest.wasmRuntime, family: 'emscripten' },
    };
  },
  boot(config: EmscriptenRuntimeDirectConfigV1, host: ShimHostV1<never>) {
    return bootEmscripten(config, host);
  },
} satisfies ShimAdapterV1<EmscriptenRuntimeDirectConfigV1, never, typeof emscriptenCapabilities>;

/** Use the configured manifest with bootExternalGame for the hosted lifecycle and optional persistent files. */
export function createEmscriptenGameAdapter(
  config: EmscriptenRuntimeConfigV1,
  manifest: GameManifest,
  boot = bootEmscripten,
) {
  const adapter = createEmscriptenExternalAdapter(config, boot);
  const unusedActions = Object.fromEntries(
    Object.keys(manifest.inputs.actions).map((action) => [action, () => undefined]),
  );
  adapter.input.bindings = { ...unusedActions, ...adapter.input.bindings };
  return adapter;
}

export {
  emscriptenConfigV1Schema,
  emscriptenRuntimeConfigV1Schema,
  type EmscriptenConfigV1,
  type EmscriptenPrebuiltConfigV1,
  type EmscriptenRuntimeConfigV1,
} from './config.js';
export type { EmscriptenRuntimeV1 } from './runtime.js';
