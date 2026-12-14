import { homedir } from 'node:os';
import { join } from 'node:path';

import { legacyBlobGrants, stagePublishAssets } from './publish-assets.js';

// Executed by the trusted host hook, never from a game-provided binary or inside its sandbox.
const [game, destination, assetsRoot, blobRoot, visibility, mode] = process.argv.slice(2);
const standalone = mode === '--standalone';
if (
  !game ||
  !destination ||
  !assetsRoot ||
  (standalone ? blobRoot !== '' : !blobRoot) ||
  (visibility !== 'public' && visibility !== 'private') ||
  (mode !== undefined && !standalone)
) {
  throw new Error('publish asset staging needs a game, destination, configured stores, and repository visibility');
}
await stagePublishAssets(
  game,
  destination,
  assetsRoot,
  blobRoot || null,
  visibility,
  standalone ? undefined : await legacyBlobGrants(game),
  join(homedir(), '.cache', 'ogm', 'assets', 'publish-index'),
);
