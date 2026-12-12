import { statSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { CATALOG_SNAPSHOT_PATH, isCatalogSnapshotPublished } from './catalog-snapshot.js';
import { ID_INDEX_PATH, identityOf, isIdIndexPublished } from './id-index.js';
import { INDEX_PATH } from './index-constants.js';

/** Check a host publication without reading card JSON or scanning source files. */
function isPublished(root: string, path: string): boolean {
  if (path === ID_INDEX_PATH) {
    const json = statSync(join(root, INDEX_PATH), { throwIfNoEntry: false });
    return json !== undefined && isIdIndexPublished(root, identityOf(json));
  }
  if (path === CATALOG_SNAPSHOT_PATH) return isCatalogSnapshotPublished(root);
  throw new Error(`Unknown index publication: ${path}`);
}

const [root, path] = process.argv.slice(2);
if (!root || !path) throw new Error('Expected an asset root and an index publication path');
process.exitCode = isPublished(root, path) ? 0 : 1;
