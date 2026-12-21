export const ATLAS_PACK = 'angais-pixel-art-atlas';
export const ATLAS_VERSION = '1.4m';
export const ATLAS_COLLECTION_ID = `t1:${ATLAS_PACK}@${ATLAS_VERSION}`;
export const ATLAS_GENERATION = { method: 'ai' as const, tool: 'Krea 2 Turbo + pixel-art LoRA' };

export function atlasRowId(id: string): number | undefined {
  const prefix = `t1:${ATLAS_PACK}/sprites/`;
  const suffix = `@${ATLAS_VERSION}`;
  if (!id.startsWith(prefix) || !id.endsWith(suffix)) return undefined;
  const rowText = id.slice(prefix.length, -suffix.length);
  if (!/^\d+$/.test(rowText)) return undefined;
  const rowId = Number(rowText);
  return Number.isSafeInteger(rowId) && String(rowId) === rowText ? rowId : undefined;
}

export function isAtlasSpriteId(id: string): boolean {
  return atlasRowId(id) !== undefined;
}

/** Only numbered render-cache files are generated after the Atlas import inventory is recorded. */
export function isAtlasRenderedPath(path: string): boolean {
  const match = /^rendered\/(\d+)(?:@(?:2x|4x))?\.png$/u.exec(path);
  return !!match && atlasRowId(`t1:${ATLAS_PACK}/sprites/${match[1]}@${ATLAS_VERSION}`) !== undefined;
}

/** The search database built from the Atlas import, with its SQLite sidecars and count cache (atlas.ts). */
export function isAtlasDatabasePath(path: string): boolean {
  return /^atlas\.sqlite(?:-wal|-shm|\.counts\.json)?$/u.test(path);
}

/** Atlas sprites are generated outputs; other tier-1/2 IDs identify library assets. */
export function isLibraryVendor(id: string): boolean {
  return /^t[12]:/.test(id) && !isAtlasSpriteId(id);
}
