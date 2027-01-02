import { join } from 'node:path';

export const INDEX_PATH = join('index', 'cards.index.json');
export const CARD_INDEX_VERSION = 4;
/** The persisted search projection: rebuilt by `gm packs index`, or in the background once a search finds it stale. */
export const CATALOG_SNAPSHOT_PATH = join('index', 'catalog-search.sqlite');
