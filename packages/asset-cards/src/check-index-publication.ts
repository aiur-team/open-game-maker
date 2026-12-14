import { statSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

import { CATALOG_SNAPSHOT_PATH, isCatalogSnapshotPublished } from './catalog-snapshot.js';
import { ID_INDEX_PATH, identityOf, indexStampsCurrent, isIdIndexPublished } from './id-index.js';
import { INDEX_PATH } from './index-constants.js';

/** Check a host publication without reading card JSON or scanning source files. */
async function publicationProblem(root: string, path: string): Promise<string | undefined> {
  if (path === ID_INDEX_PATH) {
    const json = statSync(join(root, INDEX_PATH), { throwIfNoEntry: false });
    if (!json || !isIdIndexPublished(root, identityOf(json)))
      return 'has an unsupported format or does not match index/cards.index.json';
    const sourcesCurrent = await indexStampsCurrent(root);
    if (sourcesCurrent === false) return 'predates changes to pack directories or collection cards';
    if (sourcesCurrent === undefined) return 'could not be verified against the source stamps';
    return;
  }
  if (path === CATALOG_SNAPSHOT_PATH) {
    if (!isCatalogSnapshotPublished(root)) return 'has an unsupported format or does not match index/cards.index.json';
    return;
  }
  throw new Error(`Unknown index publication: ${path}`);
}

const [root, path] = process.argv.slice(2);
if (!root || !path) throw new Error('Expected an asset root and an index publication path');
const problem = await publicationProblem(root, path);
if (problem) {
  process.stdout.write(`${problem}\n`);
  process.exitCode = 1;
}
