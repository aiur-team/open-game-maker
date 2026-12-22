import { mkdir } from 'node:fs/promises';

import { browserThumbnailGroups, openPublishedCatalog } from '@ogm/asset-cards';

import { prewarmBrowserThumbnails } from './prewarm-browser-thumbnails.js';

const [root, flag, cacheRoot, ...extra] = process.argv.slice(2);
if (!root || extra.length || (flag && (flag !== '--cache-root' || !cacheRoot)))
  throw new Error('usage: node warm-browser-thumbnails.js <assets-root> [--cache-root <staging-root>]');
const catalogue = openPublishedCatalog(root);
if (!catalogue?.snapshot.isCurrent())
  throw new Error('Rebuild the catalogue index before warming browser representatives');
if (cacheRoot) await mkdir(cacheRoot, { recursive: true, mode: 0o700 });
const groups = await browserThumbnailGroups(catalogue);
const result = await prewarmBrowserThumbnails(root, catalogue, groups, cacheRoot);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
