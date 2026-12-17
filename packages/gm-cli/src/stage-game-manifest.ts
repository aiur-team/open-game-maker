import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

import { LIBRARY_INVENTORY_FILE } from '@ogm/asset-cards';

import { CommandError } from './command.js';
import { hasForkMetadataFile } from './fork-build.js';
import { copyInventory } from './inventory-io.js';
import { publishAssetManifests } from './publish-inventory.js';

function readManifest(path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('manifest must be a JSON object');
  return value as Record<string, unknown>;
}

/** Keep source manifest fields while carrying the SDK's build-derived gallery declaration. */
export function stageGameManifest(source: string, target: string): void {
  if (!lstatSync(source).isFile()) throw new Error('manifest must be a regular file');
  let targetExists = true;
  try {
    if (!lstatSync(target).isFile()) throw new Error('manifest must be a regular file');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    targetExists = false;
  }
  const staged = readManifest(source);
  const built = targetExists ? readManifest(target) : undefined;
  delete staged.uiLibrary;
  if (typeof built?.uiLibrary === 'string') staged.uiLibrary = built.uiLibrary;
  writeFileSync(target, `${JSON.stringify(staged, null, 2)}\n`, { flag: targetExists ? 'w' : 'wx' });
}

/** Stage the repository metadata that governs delivery of a production snapshot. */
export function stagePublishMetadata(game: string, snapshot: string, files: readonly string[], standalone: boolean) {
  const root = realpathSync(snapshot);
  for (const file of files) {
    const source = join(game, file);
    const validateSource = standalone || publishAssetManifests.some((manifest) => manifest === file);
    if (validateSource ? !hasForkMetadataFile(game, file, 'publish') : !existsSync(source)) continue;
    const target = join(root, file);
    const parent = dirname(target);
    mkdirSync(parent, { recursive: true });
    if (realpathSync(parent) !== parent || lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new CommandError(`cannot snapshot linked metadata: ${file}`);
    if (file === LIBRARY_INVENTORY_FILE) copyInventory(source, target);
    else if (file === 'manifest.json') stageGameManifest(source, target);
    else cpSync(source, target, { verbatimSymlinks: true });
  }
}

/** Pin policy inputs before checking them and before running the game build. */
export function createPublishMetadataSnapshot(game: string, scratch: string, standalone: boolean): string {
  const snapshot = mkdtempSync(join(scratch, 'asset-manifests-'));
  stagePublishMetadata(game, snapshot, publishAssetManifests, standalone);
  return snapshot;
}
