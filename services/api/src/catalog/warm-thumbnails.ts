import { loadCatalog } from '@ogm/asset-cards';
import { prewarmThumbnails } from './prewarm-thumbnails.js';

// Run on the asset host before deploying. Atlas rows are virtual and are generated as they are viewed.
const root = process.argv[2];
if (!root) throw new Error('usage: node warm-thumbnails.js <assets-root>');
const catalogue = await loadCatalog(root);
const result = await prewarmThumbnails(root, catalogue);
process.stdout.write(
  `${result.processed} assets, ${result.distinct} distinct thumbnails, ${result.bytes} bytes, ${result.skipped} skipped, ${result.failed} failed, stopped=${result.stopped} (virtual atlas rows excluded); cache: ${result.cache.files} files, ${result.cache.logicalBytes} logical bytes, ${result.cache.allocatedBytes} allocated bytes\n`,
);
if (result.failed) process.exitCode = 1;
