import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function isUiDocumentPath(file: string): boolean {
  return /(?:^|\/)(?:design|ui|hud|menus?|screens?)(?:\/|[.\-_])/i.test(file);
}

/** Standalone imports may not have a Game Maker manifest. Instance and core repos have their own roots. */
export function hasGameMarker(root: string): boolean {
  return ['gm.manifest.json', 'src/manifest.ts', 'src/game.ts', 'design/ui-library.json'].some((file) =>
    existsSync(join(root, file)),
  );
}

export function isStandaloneGame(root: string): boolean {
  if (hasGameMarker(root)) return true;
  return (
    !existsSync(join(root, 'games')) &&
    !existsSync(join(root, 'apps', 'web', 'package.json')) &&
    !existsSync(join(root, 'packages', 'gm-cli', 'package.json'))
  );
}
