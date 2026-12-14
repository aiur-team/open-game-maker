import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { CatalogPackInput } from './catalog.js';

export const TOOLS_PACK = 'ogm-tools';
export const TOOLS_PACK_MANIFEST = join('packs', TOOLS_PACK, 'pack.json');

/** The local tools pack can exist before it is listed in the library catalogue. */
export async function readToolsPack(root: string): Promise<CatalogPackInput | undefined> {
  let manifest: unknown;
  try {
    manifest = JSON.parse(await readFile(join(root, TOOLS_PACK_MANIFEST), 'utf8'));
  } catch {
    return undefined;
  }
  if (!manifest || typeof manifest !== 'object') return undefined;
  const { id, title, vendor, license, artist, styles, subpacks } = manifest as Record<string, unknown>;
  if (id !== TOOLS_PACK) return undefined;
  const string = (value: unknown) => (typeof value === 'string' ? value : undefined);
  const strings = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
  return {
    id,
    title: string(title),
    vendor: string(vendor),
    license: string(license),
    artist: string(artist),
    styles: strings(styles),
    subpacks: strings(subpacks),
  };
}
