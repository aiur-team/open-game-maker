import { lockEntrySchema, type LockEntry } from '@ogm/contracts';
import { z } from 'zod';

import { libraryRoot, rightsForCard, type LockRights } from './lock-entry.js';
import { readProvenanceGrants } from './provenance-grants.js';
import { readBounded, verifiedProvenanceSources } from './provenance-sources.js';
import { provenanceSourceIds, verifyProvenance } from './provenance-verify.js';
import type { ResolvedCard } from './types.js';
import { loadVerifiedCard } from './verified-sources.js';

/**
 * Catalogue reuse of agent-made assets (#3220). `gm assets promote` copies a game's verified, granted output into the
 * generated library with this record beside it; the card's `generated.method` is `receipt` and its recipe path names
 * the record. Every later library read re-checks the record, so a stale revision, a revoked source or a withdrawn
 * `catalogue` grant stops reuse. Producers that add receipt fields (#3217–#3219) extend the receipt, not this record.
 */
export const CATALOGUE_PROVENANCE_SCHEMA = 'ogm.catalogue-provenance/1';
export const CATALOGUE_RECORD_FILE = 'provenance.json';

export const catalogueProvenanceSchema = z.strictObject({
  schema: z.literal(CATALOGUE_PROVENANCE_SCHEMA),
  /** The game folder whose grant file clears the asset. */
  game: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** The source game's lock entry as promoted: id, bytes, effective rights and provenance record. */
  entry: lockEntrySchema,
});
export type CatalogueProvenance = z.infer<typeof catalogueProvenanceSchema>;

const REDISTRIBUTION = ['none', 'in-build', 'free'] as const;

/** True when card rights are wider than the rights they derive from, or drop the credit those require. */
export function rightsExceed(card: LockRights, allowed: LockRights): boolean {
  return (
    card.uses.some((use) => !allowed.uses.includes(use)) ||
    (card.audience === 'public' && allowed.audience === 'private') ||
    REDISTRIBUTION.indexOf(card.redistribution) > REDISTRIBUTION.indexOf(allowed.redistribution) ||
    (allowed.attribution !== null && !(card.attribution ?? '').includes(allowed.attribution))
  );
}

/**
 * Why a game's agent-made lock entry cannot be offered as a raw reusable library asset; empty when it can. The record
 * must verify for the `catalogue` operation (bytes, digest, pins, source rights and lineage, and a host grant naming
 * `catalogue`), every input must be a library card another game can resolve, and the raw file must be redistributable.
 */
export async function catalogueFindings(
  assetsRoot: string,
  game: string,
  entry: LockEntry,
  visiting: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const record = entry.provenance;
  if (record === undefined) return ['has no provenance record, so it cannot be catalogued'];
  const local = record.receipt.inputs.filter((input) => !/^t[12]:/.test(input.id)).map((input) => input.id);
  if (local.length) return local.map((id) => `input ${id} exists only in ${game}, so another game cannot verify it`);
  if (entry.files?.length) return ['assets with companion files cannot be catalogued yet'];
  const fails: string[] = [];
  if (!entry.rights.uses.includes('in-game')) fails.push('its rights do not allow in-game use');
  if (entry.rights.redistribution === 'none') {
    fails.push('its rights allow it only inside its own game build, not as a raw reusable file');
  }
  const [sources, grants] = await Promise.all([
    verifiedProvenanceSources(assetsRoot, provenanceSourceIds([entry]), visiting),
    readProvenanceGrants(assetsRoot, game).catch(() => undefined),
  ]);
  const findings = verifyProvenance({
    game,
    entries: [entry],
    sources,
    grants,
    operation: 'catalogue',
    /* The grant must cover the audience the card hands on; card rights never exceed the entry's. */
    audience: entry.rights.audience,
  });
  return [...fails, ...findings.map((finding) => finding.detail)];
}

async function readRecord(assetsRoot: string, card: ResolvedCard, collection: ResolvedCard) {
  try {
    const text = await readBounded(libraryRoot(assetsRoot, card.id, collection), card.generated!.recipe.path);
    return catalogueProvenanceSchema.parse(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/**
 * The reuse gate for a promoted card: its record must still match the library bytes, the card's digest, rights,
 * licence and AI flag, and still pass `catalogueFindings`. Returns the refusal detail, or undefined to allow reuse.
 */
export async function catalogueReuseRefusal(
  assetsRoot: string,
  card: ResolvedCard,
  collection: ResolvedCard,
  primarySha256: string,
  visiting: ReadonlySet<string> = new Set(),
): Promise<string | undefined> {
  if (visiting.has(card.id)) return `cyclic catalogue provenance at ${card.id}`;
  const promoted = await readRecord(assetsRoot, card, collection);
  if (!promoted) return 'its catalogue provenance record is missing or invalid';
  const { entry } = promoted;
  const record = entry.provenance;
  if (record === undefined) return 'its catalogue provenance record has no receipt';
  if (primarySha256 !== entry.sha256) return 'its library file is not the promoted revision';
  if (card.generated?.recipe.parameters.record_digest !== record.digest) {
    return 'its card names another provenance record';
  }
  if (card.resolved.license !== entry.license) return 'its card licence differs from the promoted record';
  if (rightsExceed(rightsForCard(card, { [collection.id]: collection }), entry.rights)) {
    return 'its card rights exceed the promoted record or drop its credit';
  }
  if ((card.generation?.method === 'ai') !== record.receipt.ai_generated) {
    return 'its card AI-generated flag differs from the receipt';
  }
  const findings = await catalogueFindings(assetsRoot, promoted.game, entry, new Set(visiting).add(card.id));
  return findings.length ? `cannot be reused: ${findings.join('; ')}` : undefined;
}

/** Lock entries that reference a promoted agent-made card. */
export function promotedEntries(entries: readonly LockEntry[]): LockEntry[] {
  return entries.filter((entry) => /^t[12]:/.test(entry.id) && entry.meta?.generated?.method === 'receipt');
}

/**
 * Re-check a game's lock entry for a promoted card (#3220): the card must still verify and pass the reuse gate for the
 * locked bytes, so a withdrawn grant, a revoked source or a replaced revision fails check and publish too.
 */
export async function promotedEntryRefusal(assetsRoot: string, entry: LockEntry): Promise<string | undefined> {
  const verified = await loadVerifiedCard(assetsRoot, new Map(), entry.id);
  const collection = verified?.card.collection ? verified.index.collections[verified.card.collection] : undefined;
  if (!verified || !collection) return 'the asset library cannot verify this promoted card';
  if (verified.card.generated?.method !== 'receipt') return 'its card is no longer a promoted agent-made asset';
  return catalogueReuseRefusal(assetsRoot, verified.card, collection, entry.sha256);
}
