import type { GameManifest } from '@ogm/contracts/game';
import { POINTER_CONTROLS_CAPABILITY } from '@ogm/contracts/input';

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
  if (
    !headless &&
    inputs.controls?.gameplay?.kind === 'pointer' &&
    !host.capabilities.has(POINTER_CONTROLS_CAPABILITY)
  ) {
    throw new Error('This game requires an Open Game Maker host with pointer controls.');
  }
}
