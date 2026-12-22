import type { GameManifest } from '@ogm/contracts/game';
import { POINTER_CONTROLS_CAPABILITY, TOUCH_CONTROLS_CAPABILITY, TOUCH_SURFACE_CAPABILITY } from '@ogm/contracts/input';

import type { SdkHostApi } from './host-api.js';

export function configureHostCapabilities(
  host: SdkHostApi,
  capabilities: string[],
  replayMode: boolean,
  inputs: GameManifest['inputs'],
  headless?: boolean,
): void {
  host.setCapabilities(
    replayMode ? capabilities.filter((capability) => capability !== 'host.textEntry') : capabilities,
  );
  const error = headless ? undefined : missingPointerControls(host.capabilities, inputs);
  if (error) throw error;
}

/**
 * Control sets that need host support when a game runs inside an interactive frame. An older host refuses the manifest
 * of a set it does not know, and the player would only see the start time out, so the game has to say it first.
 */
export function missingPointerControls(
  capabilities: ReadonlySet<string>,
  inputs: GameManifest['inputs'],
): Error | undefined {
  const sets = Object.values(inputs.controls ?? {});
  if (sets.some((set) => set.kind === 'pointer') && !capabilities.has(POINTER_CONTROLS_CAPABILITY))
    return new Error('This game requires an Open Game Maker host with pointer controls.');
  if (sets.some((set) => set.touchEvents) && !capabilities.has(TOUCH_CONTROLS_CAPABILITY))
    return new Error('This game requires an Open Game Maker host with touch contacts.');
  if (sets.some((set) => set.touchEvents && !set.pointer) && !capabilities.has(TOUCH_SURFACE_CAPABILITY))
    return new Error('This game needs a newer version of Open Game Maker. Reload and try again.');
  return undefined;
}
