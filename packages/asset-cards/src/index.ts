export type { CardIndex, IndexError, ResolvedCard, Rights, SearchQuery } from './types.js';
export { catalogAudioSourceHash, catalogTaxonomy } from './catalog-taxonomy.js';
export { catalogStyleFamily } from './catalog-state.js';
export { cardTaxonomy } from './taxonomy-card.js';
export { generateIntakeWaveform, generateWaveform, isWaveformPeaks, WAVEFORM_BUCKETS } from './waveform.js';
export { catalogTaxonomyTree, type CatalogTaxonomyOptions } from './catalog-taxonomy-tree.js';
export { catalogTaxonomyPage, TaxonomyCursorExpired } from './catalog-taxonomy-page.js';
export type { TaxonomyBranch, TaxonomyPageAsset } from './catalog-taxonomy-page.js';
export { atlasRevision } from './atlas-taxonomy.js';
export { existingAtlasIds } from './atlas-batch.js';
export { TAXONOMY, classifyTaxonomy, taxonomyTree, taxonomyTreeBuilder } from './taxonomy.js';
export type { TaxonomyAssignment, TaxonomyEvidence, TaxonomyFilter, TaxonomyNode } from './taxonomy.js';
export { CATALOG_KINDS, catalogKind, type CatalogKind } from './catalog-kind.js';
export { catalogMedia, type CatalogMedia, type CatalogMediaRole } from './catalog-media.js';
export { loadCatalog } from './catalog-load.js';
export { CATALOG_SNAPSHOT_PATH, searchCatalogue, writeCatalogSnapshot, type CatalogHit } from './catalog-snapshot.js';
export { TOOLS_PACK_MANIFEST } from './tools-pack.js';
export {
  NO_USAGE,
  USED_IN_PATH,
  readUsedIn,
  usedInByAsset,
  writeUsedIn,
  type UsedInEntry,
  type UsedInGame,
  type UsedInIndex,
} from './used-in.js';
export {
  buildCatalog,
  searchCatalog,
  searchCatalogPage,
  scopeTags,
  toCatalogAsset,
  type CatalogAsset,
  type CatalogIndex,
  type CatalogPack,
  type CatalogPackInput,
  type CatalogQuery,
} from './catalog.js';
export { fallbackEditorPalette } from './editor-palette.js';
export { intersectRights, resolve } from './resolve.js';
export {
  CARD_INDEX_VERSION,
  INDEX_PATH,
  buildIndex,
  buildPackIndex,
  cardFileGroups,
  cardFiles,
  isStale,
  loadInspirationCard,
  loadIndex,
  writeIndex,
  type CardSource,
} from './build.js';
export { formatRow, info, kindsOf, passes, search, spreadTies, statusAllowed } from './search.js';
export { CatalogCursorExpired, decodeCatalogCursor } from './catalog-cursor.js';
export { facets } from './facets.js';
export { findCards } from './find-cards.js';
export { fontFamilies, type FontFace, type FontFamily } from './fonts.js';
export { COLLECTION_MAX, SHEET_MAX, labelOf, writeCollectionSheets, writeSheet } from './sheet.js';
export type { CollectionGroup } from './sheet.js';
export {
  COVERAGE_KEYS,
  FAMILIES_PATH,
  POV_IDS,
  STYLE_FAMILY_IDS,
  StyleFamiliesSchema,
  StyleFamilySchema,
  computeCoverage,
  curatedStyleFamily,
  matchesStyleFamily,
  familyFor,
  inFamily,
  isCreationChoice,
  loadFamilies,
  packOf,
  packsOfFamily,
  setFor,
  writeFamilies,
  type Coverage,
  type PovId,
  type StyleFamily,
  type StyleFamilyApi,
  type StyleFamilyId,
  type StyleSet,
  type StyleSetPack,
  type StyleSetTraits,
  type StyleShowcase,
  styleFamiliesRevision,
  styleSetForFamily,
} from './families.js';
export { coverageTable, recompute } from './families-coverage.js';
export { LICENSES, licenseFor, type LicenseRow } from './licenses.js';
export { PACK_TAGS_PATH, PackTagsSchema, loadPackTags, tagsOfPack, type PackTags } from './pack-tags.js';
export {
  ATLAS_COLLECTION_ID,
  ATLAS_GENERATION,
  ATLAS_PACK,
  ATLAS_VERSION,
  AtlasArrayReader,
  assertAtlasText,
  atlasCardById,
  atlasDatabasePath,
  atlasExtractedRoot,
  atlasSubjectTag,
  buildAtlasDatabase,
  cardById,
  isAtlasSpriteId,
  materializeAtlasSprite,
  readAtlasRgba,
  searchAtlas,
  searchAtlasPage,
  type AtlasDatabaseInput,
  type AtlasMaterialized,
  type AtlasRow,
  type AtlasStorageFile,
} from './atlas.js';
export {
  MAP_FEATURES,
  MAP_INDEX_PATH,
  MAP_LAYOUTS_DIR,
  buildMapIndex,
  featuresOf,
  layoutRow,
  loadMapLayout,
  loadMapIndex,
  writeMapLayouts,
  writeMapIndex,
  writeMapProjection,
  type LayoutRow,
  type LayoutSpecRow,
  type MapFeature,
  type MapIndex,
} from './maps.js';
export { editorLibrary, packLabel, tagOf, type LibrarySource } from './library.js';

export { CATALOG_RIGHTS, matchesCatalogRights, type CatalogRightsFilter } from './catalog-rights.js';
export { isGamePack, packCameras, packSettings } from './pack-scene.js';

export { cooperativeSort } from './cooperative-sort.js';
export { loadIdIndex } from './id-index.js';
export { readIndexJson } from './index-json.js';
export { carryPreviewBlobs, readPreviewBlobs } from './preview-blobs.js';
export { backfillTaxonomyThumbnails } from './taxonomy-thumbnail-backfill.js';
export { taxonomyThumbnailEligibility } from './taxonomy-thumbnail-eligibility.js';
export { waveformCacheKey } from './waveform.js';
export {
  readTaxonomyThumbnail,
  readTaxonomyThumbnailManifest,
  TAXONOMY_THUMBNAIL_DIR,
  taxonomyThumbnailNodeKey,
  type TaxonomyThumbnail,
  type TaxonomyThumbnailManifest,
  writeThumbnailFile,
} from './taxonomy-thumbnail-store.js';

export { openPublishedCatalog, type CatalogSource, type PublishedCatalog } from './catalog-snapshot.js';
export { catalogScopeDetails } from './catalog-scope.js';
export { warmAtlasCounts } from './atlas-counts.js';
export { isVerifiedAssetSources, verifiedAssetSources } from './verified-sources.js';
export { verifiedProvenanceSources, type PinnedSource } from './provenance-sources.js';
export {
  CATALOGUE_PROVENANCE_SCHEMA,
  CATALOGUE_RECORD_FILE,
  catalogueFindings,
  catalogueProvenanceSchema,
  catalogueReuseRefusal,
  promotedEntries,
  promotedEntryRefusal,
  rightsExceed,
  type CatalogueProvenance,
} from './catalogue-reuse.js';
export {
  PROVENANCE_GRANTS_DIR,
  inheritProvenanceGrants,
  provenanceGrantsPath,
  readProvenanceGrants,
  type ProvenanceGrant,
  type ProvenanceOperation,
} from './provenance-grants.js';
export {
  BROKER_PRODUCER,
  provenanceEntries,
  provenanceRecordDigest,
  provenanceSourceIds,
  verifyProvenance,
  type ProvenanceAudience,
  type ProvenanceCheck,
  type ProvenanceFinding,
} from './provenance-verify.js';
export { inventoryHasPrivateData } from './inventory-snapshot-privacy.js';
export {
  LIBRARY_INVENTORY_FILE,
  MAX_LIBRARY_INVENTORY_BYTES,
  createLibraryInventory,
  parseLibraryInventory,
  uncoveredPacks,
  verifyLibraryInventory,
  isInventoryHostVerification,
  inventoryMatches,
  inventorySources,
  verifyInventoryHashes,
  type LibraryInventory,
  type InventoryHostVerification,
} from './inventory-snapshot.js';
export {
  freeLibraryHashes,
  libraryHashStatus,
  libraryMatches,
  verifyLibraryHashes,
  type LibraryVerification,
} from './vendored-inventory.js';
export { catalogPreviewImage, catalogTileImage } from './catalog-media.js';
export { browserThumbnailGroups, type BrowserThumbnailGroup } from './catalog-browser-representatives.js';
export { loadPackCatalog } from './catalog-load.js';
export { publishIndexSet } from './index-set.js';
