import { loadCatalog } from '@ogm/asset-cards';
import { prewarmThumbnails } from './prewarm-thumbnails.js';

// Run on the asset host after intake and before deploying, through the heavy slice. `--atlas-limit N` caps atlas rows.
const [root, flag, value] = process.argv.slice(2);
if (!root || (flag && (flag !== '--atlas-limit' || !/^\d+$/.test(value ?? ''))))
  throw new Error('usage: node warm-thumbnails.js <assets-root> [--atlas-limit N]');
const catalogue = await loadCatalog(root);
const result = await prewarmThumbnails(root, catalogue, flag ? { atlasLimit: Number(value) } : {});
process.stdout.write(
  `${result.processed} tiles, ${result.distinct} distinct, ${result.bytes} bytes, largest ${result.largest} bytes, ${result.skipped} skipped, ${result.failed} failed, stopped=${result.stopped}; cache: ${result.cache.files} files, ${result.cache.logicalBytes} logical bytes, ${result.cache.allocatedBytes} allocated bytes\n`,
);
if (result.failed) process.exitCode = 1;
