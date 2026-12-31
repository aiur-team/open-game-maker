import type { Source } from './verified-sources.js';

export type InventoryRecord = {
  path: string;
  sha256: string;
  kind: 'asset' | 'metadata' | 'card';
  cardId?: string;
  atlas?: true;
};

export type AtlasInventoryRecord = Omit<InventoryRecord, 'atlas'> & { kind: 'asset' | 'card' };

export type InventoryContent = {
  version: 4;
  /** The library packs this covers. A file of any other pack is unknown to it. */
  packs: string[];
  sourceIds: string[];
  recordsSha256: string;
  hashes: string;
  atlasRecords: AtlasInventoryRecord[];
  sources: Source[];
};
