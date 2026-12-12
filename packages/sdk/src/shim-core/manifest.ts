import type { GameManifest } from '@ogm/contracts';

export type ShimManifestDefaultsV1 = Partial<Pick<GameManifest['inputs'], 'actions' | 'controls'>> &
  Pick<GameManifest, 'controlBindings'>;

/** Keep the shim's action IDs and kinds, with game-owned controls and keyboard overrides. */
export function withShimManifestDefaults(manifest: GameManifest, defaults: ShimManifestDefaultsV1): GameManifest {
  const { actions, controls } = defaults;
  return {
    ...manifest,
    inputs: {
      ...manifest.inputs,
      ...(actions ? { actions: { ...manifest.inputs.actions, ...actions } } : {}),
      ...(controls ? { controls: { ...controls, ...manifest.inputs.controls } } : {}),
    },
    ...(defaults.controlBindings
      ? { controlBindings: { ...defaults.controlBindings, ...manifest.controlBindings } }
      : {}),
  };
}
