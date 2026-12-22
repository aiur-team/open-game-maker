import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { scanReferences } from '../../../references.js';

async function assetFiles(cwd: string): Promise<string[]> {
  const root = join(cwd, 'assets');
  if (!existsSync(root)) return [];
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(cwd, join(entry.parentPath, entry.name)).replaceAll(sep, '/'))
    .sort();
}

export async function collectAssetReferences(cwd: string, artifact: boolean, prefix = '') {
  if (artifact) return { files: [], references: null };
  const files = await assetFiles(cwd);
  const references = await scanReferences(cwd);
  return { files: files.map((path) => `${prefix}${path}`), references };
}
