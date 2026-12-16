import { createHash } from 'node:crypto';
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';

import { collectionParts, rightsForCard } from '@ogm/asset-cards/lock-entry';
import { cardById, type ResolvedCard } from '@ogm/asset-cards';
import type { LockEntry } from '@ogm/contracts';
import { FsBlobStore } from '@ogm/blob-store';

import { checkedPublishInventory, STAGED_INVENTORY_MARKER } from './asset-inventory.js';
import { planUsed } from './assets-export/plan.js';
import { sha256File } from './lock.js';
import { refusalsForCheck } from './rules.js';
import { MIME } from './commands/packs/index.js';
import { loadPublishIndex } from './publish-index-cache.js';
import { readPublishInventory } from './publish-inventory.js';

/** The error `gm publish` reports when staging fails; shared so CI checks print the same text. */
export function stagingError(error: unknown): string {
  return `cannot stage game assets: ${error instanceof Error ? error.message : String(error)}`;
}

/** Offline half of staging: every manifest publish stages parses with publish's schema. Null when it would stage. */
export async function checkPublishManifests(game: string): Promise<string | null> {
  try {
    await readPublishInventory(game);
    return null;
  } catch (error) {
    return stagingError(error);
  }
}

/** A host-trusted grant, derived independently of the game-controlled lock. */
export type PublishBlobGrant = { license: string; rights: LockEntry['rights'] };

/**
 * Compatibility for existing games: the current asset system stores no authoritative per-game blob grants.
 * This narrows the host access that existing builds already have to the lock's pinned hashes. The game-authored
 * rights are not independent ownership or licence evidence; per-game provenance is still required.
 */
export async function legacyBlobGrants(game: string): Promise<Map<string, PublishBlobGrant>> {
  const { lock } = await readPublishInventory(game);
  const grants = new Map<string, PublishBlobGrant>();
  for (const entry of lock?.assets ?? []) {
    if (entry.source !== 'blob') continue;
    for (const hash of [entry.sha256, ...(entry.files ?? []).map((file) => file.sha256)]) {
      const grant = { license: entry.license, rights: entry.rights };
      const prior = grants.get(hash);
      if (prior && JSON.stringify(prior) !== JSON.stringify(grant)) {
        throw new Error(`conflicting rights for blob ${hash}`);
      }
      grants.set(hash, grant);
    }
  }
  return grants;
}

async function writeCard(target: string, card: ResolvedCard): Promise<void> {
  const raw = Object.fromEntries(Object.entries(card).filter(([key]) => key !== 'resolved' && key !== 'library_root'));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(raw));
}

/** Copy only verified, in-game licensed lock entries into the game sandbox. */
export async function stagePublishAssets(
  game: string,
  destination: string,
  assetsRoot: string | null,
  blobRoot: string | null,
  visibility: 'public' | 'private' = 'public',
  authorizedBlobs: ReadonlyMap<string, PublishBlobGrant> = new Map(),
  cacheRoot: string | null = null,
  inventoryRoot = game,
): Promise<void> {
  const { lock } = await readPublishInventory(inventoryRoot);
  const inventoryDigest = await checkedPublishInventory(inventoryRoot, assetsRoot, lock?.assets ?? []);
  await mkdir(join(destination, 'packs'), { recursive: true });
  if (inventoryDigest) await writeFile(join(destination, STAGED_INVENTORY_MARKER), `${inventoryDigest}\n`);
  if (!lock || lock.assets.length === 0) return;
  const index = assetsRoot
    ? await loadPublishIndex(
        assetsRoot,
        lock.assets.map((entry) => entry.id),
        cacheRoot,
        basename(game),
      )
    : null;
  const cards = new Map<string, ResolvedCard>();
  const blobMimes = new Map<string, string>();
  for (const entry of lock.assets) {
    if (entry.source === 'blob') {
      for (const item of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
        const hash = item.sha256;
        blobMimes.set(hash, MIME[extname(item.path).toLowerCase()] ?? 'application/octet-stream');
        const grant = authorizedBlobs.get(hash);
        if (
          !grant ||
          grant.license !== entry.license ||
          grant.rights.audience !== entry.rights.audience ||
          grant.rights.redistribution !== entry.rights.redistribution ||
          grant.rights.attribution !== entry.rights.attribution ||
          [...grant.rights.uses].sort().join('\0') !== [...entry.rights.uses].sort().join('\0')
        ) {
          throw new Error(`blob ${entry.id} has no trusted per-game authorization`);
        }
      }
    }
    const card = index && assetsRoot ? cardById(assetsRoot, index, entry.id) : undefined;
    if (card) cards.set(card.id, card);
    const refusals = refusalsForCheck(
      entry,
      card,
      { exists: true, sha256: entry.sha256 },
      {
        publish: true,
        visibility,
        ...(lock.audience ? { audience: lock.audience } : {}),
        ...(card && index ? { currentRights: rightsForCard(card, index.collections) } : {}),
      },
    );
    if (refusals.length)
      throw new Error(
        `asset ${entry.id} cannot be used in a published build: ${refusals.map((item) => item.rule).join(', ')}`,
      );
  }
  // Stage only this game's pinned files, their cards, and the associated collection metadata.
  const plan = await planUsed([{ id: 'publish', dir: game, lock }], assetsRoot, blobRoot, index, true, false);
  if (plan.missing.length) throw new Error(`cannot stage assets: ${plan.missing.join('; ')}`);
  for (const card of cards.values()) {
    if (!card.collection) continue;
    const { slug } = collectionParts(card.id);
    const collection = index?.collections[card.collection];
    if (!collection) throw new Error(`missing collection for ${card.id}`);
    const pack = join(destination, 'packs', slug);
    await writeCard(join(pack, 'collection.card.json'), collection);
    const name = createHash('sha256').update(card.id).digest('hex');
    await writeCard(join(pack, 'cards', `${name}.card.json`), card);
  }
  const blobStore = blobRoot
    ? new FsBlobStore({ root: blobRoot, signingKey: 'unused', publicOrigin: 'http://127.0.0.1' })
    : null;
  for (const file of plan.files.filter((item) => item.ids.length > 0)) {
    const path = file.path.startsWith('library/')
      ? `packs/${file.path.slice('library/'.length)}`
      : `blob-store/blobs/sha256/${file.path.slice('blobs/'.length)}`;
    const target = join(destination, path);
    await mkdir(dirname(target), { recursive: true });
    await cp(file.file, target);
    if (file.sha256 && (await sha256File(target)) !== file.sha256)
      throw new Error(`asset changed while staging: ${file.ids.join(', ')}`);
    if (file.path.startsWith('blobs/')) {
      const hash = file.sha256;
      if (!hash || !authorizedBlobs.has(hash) || !blobStore) throw new Error('blob has no trusted authorization');
      const metadata = await blobStore.head(`sha256:${hash}`).catch(() => null);
      const bytes = (await stat(target)).size;
      const mime = metadata?.bytes === bytes ? metadata.mime : (blobMimes.get(hash) ?? 'application/octet-stream');
      await writeFile(`${target}.json`, JSON.stringify({ bytes, mime, createdAt: new Date(0).toISOString() }));
    }
  }
}
