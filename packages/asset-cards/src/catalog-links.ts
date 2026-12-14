import { lstat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import { safeStoreUrl, type CatalogIndex, type CatalogPackInput } from './catalog.js';

const manifest = z.object({
  vendor: z.string().optional(),
  source: z.object({ label: z.string().optional(), url: z.string().url().optional() }).optional(),
  versions: z.record(z.string(), z.object({ source: z.object({ official: z.string().url().optional() }).optional() })),
});

/** Store links come only from the manifest's official page, never from download metadata. */
export async function loadCatalogLinks(
  root: string,
  inputs: readonly CatalogPackInput[],
  catalogue: CatalogIndex,
): Promise<void> {
  const base = await realpath(root);
  const packs = new Map(catalogue.packs.map((pack) => [pack.id, pack]));
  let next = 0;
  const worker = async () => {
    while (next < inputs.length) {
      const input = inputs[next++]!;
      const pack = packs.get(input.id);
      if (!pack || pack.storeUrl || !input.version || !/^[a-z0-9][a-z0-9-]*$/.test(input.id)) continue;
      try {
        const path = join(base, 'packs', input.id, 'pack.json');
        const [info, resolved] = await Promise.all([lstat(path), realpath(path)]);
        if (!info.isFile() || info.isSymbolicLink() || path !== resolved) continue;
        const parsed = manifest.safeParse(JSON.parse(await readFile(path, 'utf8')));
        const vendorUrl =
          parsed.success &&
          parsed.data.source?.label &&
          (parsed.data.source.label === parsed.data.vendor || parsed.data.source.label === input.vendor)
            ? parsed.data.source.url
            : undefined;
        const url = parsed.success ? (parsed.data.versions[input.version]?.source?.official ?? vendorUrl) : undefined;
        if (url) pack.storeUrl = safeStoreUrl(url);
      } catch {
        /* A missing or invalid manifest has no verified store link. */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, inputs.length) }, worker));
  for (const asset of catalogue.assets) asset.pack.storeUrl = packs.get(asset.pack.id)?.storeUrl ?? null;
}
