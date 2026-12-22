import { parseArgs } from 'node:util';
import { loadCatalog, loadPackCatalog } from '@ogm/asset-cards';
import { prewarmThumbnails } from './prewarm-thumbnails.js';

// Run on the asset host after intake, through the heavy slice. `--atlas-limit N` also warms the first N atlas rows.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { pack: { type: 'string' }, 'atlas-limit': { type: 'string' } },
});
const [root] = positionals;
const limit = values['atlas-limit'];
if (!root || positionals.length !== 1 || (limit !== undefined && !/^\d+$/.test(limit)))
  throw new Error('usage: node warm-thumbnails.js <assets-root> [--pack ID] [--atlas-limit N]');
const catalogue = values.pack === undefined ? await loadCatalog(root) : await loadPackCatalog(root, values.pack);
const result = await prewarmThumbnails(root, catalogue, {
  atlasLimit: limit === undefined ? undefined : Number(limit),
  skipCacheInventory: values.pack !== undefined,
});
const cache = result.cache
  ? `; cache: ${result.cache.files} files, ${result.cache.logicalBytes} logical bytes, ${result.cache.allocatedBytes} allocated bytes`
  : '';
process.stdout.write(
  `${result.processed} tiles, ${result.distinct} distinct, ${result.bytes} bytes, largest ${result.largest} bytes, ${result.skipped} skipped, ${result.failed} failed, stopped=${result.stopped}${cache}\n`,
);
if (result.failed) process.exitCode = 1;
