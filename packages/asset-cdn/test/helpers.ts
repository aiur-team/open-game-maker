import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PlanEntry } from '../src/publish.js';

export async function scratch(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'asset-cdn-'));
}

export const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** A private-mode build folder: assets under `a/<sha>.<ext>`, code at its source path, and the cache plan. */
export async function writeBuild(root: string, files: { asset?: string[]; code?: Record<string, string> }) {
  const entries: PlanEntry[] = [];
  await mkdir(join(root, 'a'), { recursive: true });
  await mkdir(join(root, 'assets'), { recursive: true });
  for (const text of files.asset ?? []) {
    const bytes = Buffer.from(text);
    const name = `${sha(bytes)}.png`;
    await writeFile(join(root, 'a', name), bytes);
    entries.push({ sha256: sha(bytes), url: `../a/${name}`, bytes: bytes.length });
  }
  for (const [path, text] of Object.entries(files.code ?? {})) {
    const bytes = Buffer.from(text);
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), bytes);
    entries.push({ sha256: sha(bytes), url: path, bytes: bytes.length, sourcePath: path });
  }
  await writeFile(join(root, 'assets', 'cache-plan.json'), JSON.stringify({ version: 1, entries }));
  return entries;
}
