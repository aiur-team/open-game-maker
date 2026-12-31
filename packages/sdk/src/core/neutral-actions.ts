import type { GameManifest } from '@ogm/contracts/game';

/** Every action of the game let go. */
export function neutralActions(manifest: Pick<GameManifest, 'inputs'>) {
  return Object.fromEntries(
    Object.entries(manifest.inputs.actions).map(([name, kind]) => [
      name,
      kind === 'button' ? false : kind === 'axis' ? 0 : { x: 0, y: 0 },
    ]),
  );
}
