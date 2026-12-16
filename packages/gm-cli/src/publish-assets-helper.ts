import { homedir } from 'node:os';
import { join } from 'node:path';

import { legacyBlobGrants, stagePublishAssets } from './publish-assets.js';
import { publishAssetManifests } from './publish-inventory.js';
import { stagePublishMetadata } from './stage-game-manifest.js';

// Executed by the trusted host hook, never from a game-provided binary or inside its sandbox.
const [game, destination, assetsRoot, blobRoot, visibility, mode, inventoryRoot] = process.argv.slice(2);
const standalone = mode === '--standalone';
if (
  !game ||
  !destination ||
  !assetsRoot ||
  (standalone ? blobRoot !== '' : !blobRoot) ||
  (visibility !== 'public' && visibility !== 'private') ||
  (mode !== undefined && mode !== '' && !standalone)
) {
  throw new Error('publish asset staging needs a game, destination, configured stores, and repository visibility');
}
// Stage assets from the same pinned manifests that the hook will include in the release archive.
if (inventoryRoot) stagePublishMetadata(game, inventoryRoot, publishAssetManifests, true);
const inventory = inventoryRoot ?? game;
await stagePublishAssets(
  game,
  destination,
  assetsRoot,
  blobRoot || null,
  visibility,
  standalone ? undefined : await legacyBlobGrants(inventory),
  join(homedir(), '.cache', 'ogm', 'assets', 'publish-index'),
  inventory,
);
