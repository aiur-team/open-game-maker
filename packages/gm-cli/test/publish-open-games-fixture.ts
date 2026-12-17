import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { BoundaryVerdict } from '@ogm/contracts';

import { readGit } from '../../../services/commit/test/publish-gate/git-tree-fixture.js';
import { readGamePackage } from '../src/fork-build.js';
import { publishAssetManifests } from '../src/publish-inventory.js';
import { checkPublishScripts, checkPublishSource, checkPublishTestConfiguration } from '../src/publish-source-check.js';
import { isScannedSource } from '../src/references.js';
import { tempDir } from './helpers.js';

type TreeEntry = { path: string; mode: string; type: string; sha: string };
const manifests = new Set<string>([...publishAssetManifests, 'package.json']);

/** The public core CI has no host asset stores; check only committed source rules here. */
export async function committedSourceVerdict(
  checkout: string,
  slug: string,
  tree: TreeEntry[],
): Promise<BoundaryVerdict> {
  const prefix = `games/${slug}/`;
  const snapshot = join(tempDir('publish-compat-source-'), slug);
  mkdirSync(snapshot);
  for (const entry of tree) {
    if (!entry.path.startsWith(prefix)) continue;
    const path = entry.path.slice(prefix.length);
    if (entry.mode === '120000' && (path === 'src' || path.startsWith('src/'))) {
      return { allowed: false, reasons: [{ code: 'path', detail: 'linked publish source' }] };
    }
    if (!manifests.has(path) && path !== 'host-media' && path !== 'src' && !isScannedSource(path)) continue;
    if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) {
      return { allowed: false, reasons: [{ code: 'path', detail: 'invalid publish source entry' }] };
    }
    const target = join(snapshot, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readGit(checkout, 'cat-file', 'blob', entry.sha));
  }
  let refusal = await checkPublishSource(snapshot, false, 'public');
  if (!refusal) {
    const pkg = readGamePackage(snapshot, false);
    refusal =
      checkPublishScripts(pkg.scripts, `games/${slug}`) ??
      checkPublishTestConfiguration(pkg.scripts?.test ?? '', false, pkg.scripts?.['ogm:test-build']);
  }
  return refusal
    ? { allowed: false, reasons: [{ code: refusal.code, detail: refusal.detail }] }
    : { allowed: true, reasons: [] };
}
