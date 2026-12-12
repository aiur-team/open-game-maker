import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

import { loadIndex } from './build.js';
import { loadCatalog } from './catalog-load.js';
import type { CatalogPackInput } from './catalog.js';
import { lockFile } from './index-lock.js';
import { taxonomyThumbnailEligibility } from './taxonomy-thumbnail-eligibility.js';
import {
  encodeTaxonomyThumbnail,
  renderThumbnailGrid,
  renderThumbnailScene,
  taxonomyThumbnailTiles,
} from './taxonomy-thumbnail-render.js';
import { taxonomyThumbnailCandidates, taxonomyThumbnailChoices } from './taxonomy-thumbnail-selection.js';
import {
  readTaxonomyThumbnail,
  readTaxonomyThumbnailManifest,
  TAXONOMY_THUMBNAIL_DIR,
  taxonomyThumbnailDirectory,
  taxonomyThumbnailNodeKey,
  thumbnailFile,
  thumbnailHash,
  writeThumbnailFile,
  type TaxonomyThumbnailManifest,
} from './taxonomy-thumbnail-store.js';

const scenesSchema = z.object({
  version: z.literal(1),
  scenes: z.array(
    z.object({
      node: z.array(z.string().min(1)).min(1).max(5),
      capture: z.string().regex(/^[a-z0-9][a-z0-9._-]*\.(?:png|jpe?g|webp)$/iu),
      assetIds: z.array(z.string().min(1)).min(1),
    }),
  ),
});

async function readScenes(root: string) {
  const file = await thumbnailFile(root, `${TAXONOMY_THUMBNAIL_DIR}/scenes.json`);
  const scenes = file ? scenesSchema.parse(JSON.parse(await readFile(file.path, 'utf8'))).scenes : [];
  const byNode = new Map<string, (typeof scenes)[number]>();
  for (const scene of scenes) {
    const key = taxonomyThumbnailNodeKey(scene.node);
    if (byNode.has(key)) throw new Error(`Multiple registered captures for taxonomy node ${key}`);
    byNode.set(key, scene);
  }
  return byNode;
}

/** Rebuild the cached artwork from current catalogue data and local capture registrations. */
export async function backfillTaxonomyThumbnails(root: string, options: { pack?: CatalogPackInput } = {}) {
  const base = await realpath(root);
  const directory = await taxonomyThumbnailDirectory(base);
  const release = await lockFile(join(directory, '.backfill.lock'));
  if (!release) throw new Error('Could not acquire the taxonomy thumbnail backfill lock (requires flock)');
  const tiles = taxonomyThumbnailTiles(base);
  try {
    const [catalogue, scenes, previous] = await Promise.all([
      loadIndex(base).then((cards) => loadCatalog(base, cards, undefined, undefined, options.pack)),
      readScenes(base),
      readTaxonomyThumbnailManifest(base).catch((error: unknown) => {
        if (error instanceof SyntaxError || error instanceof z.ZodError) return undefined;
        throw error;
      }),
    ]);
    const groups = await taxonomyThumbnailCandidates(catalogue);
    const sceneEligible = await taxonomyThumbnailEligibility(catalogue, scenes.values());
    const manifest: TaxonomyThumbnailManifest = { version: 1, nodes: {} };
    const result = { nodes: groups.size, scenes: 0, grids: 0, missing: [] as string[][], reused: 0 };
    for (const key of [...groups.keys()].sort()) {
      const { path, candidates } = groups.get(key)!;
      const scene = scenes.get(key);
      let pixel = path[0] === 'visual' && path[1] === 'pixel-art';
      const capture =
        scene &&
        sceneEligible(key, { kind: 'scene', assetIds: scene.assetIds }) &&
        (await renderThumbnailScene(base, `${TAXONOMY_THUMBNAIL_DIR}/captures/${scene.capture}`, pixel).catch(
          () => undefined,
        ));
      const kind = capture ? 'scene' : 'grid';
      const cells: Buffer[] = [];
      const cellHashes = new Set<string>();
      const assetIds = capture ? [...new Set(scene!.assetIds)].sort() : [];
      if (!capture) {
        let allPixelArt = true;
        const choices = taxonomyThumbnailChoices(candidates);
        let next = choices.next();
        while (!next.done) {
          const candidate = next.value;
          const cell = await tiles.get(candidate);
          const hash = cell && thumbnailHash(cell);
          const accepted = !!(hash && !cellHashes.has(hash));
          if (cell && hash && accepted) {
            cells.push(cell);
            cellHashes.add(hash);
            assetIds.push(candidate.id);
            allPixelArt &&= candidate.pixelArt;
          }
          next = choices.next(accepted);
        }
        if (!cells.length) {
          result.missing.push(path);
          continue;
        }
        pixel ||= allPixelArt;
      }
      const source = thumbnailHash(
        JSON.stringify([1, kind, pixel, assetIds, capture ? [thumbnailHash(capture)] : [...cellHashes]]),
      );
      const old = previous?.nodes[key];
      if (
        old?.source === source &&
        (await readTaxonomyThumbnail(base, old.digest)) &&
        (await readTaxonomyThumbnail(base, old.digest2x))
      ) {
        manifest.nodes[key] = old;
        result.reused++;
      } else {
        const [normal, large] = await encodeTaxonomyThumbnail(capture || (await renderThumbnailGrid(cells)), pixel);
        const digest = thumbnailHash(normal);
        const digest2x = thumbnailHash(large);
        for (const [hash, bytes] of [
          [digest, normal],
          [digest2x, large],
        ] as const) {
          if (!(await readTaxonomyThumbnail(base, hash)))
            await writeThumbnailFile(join(directory, `${hash}.webp`), bytes);
        }
        manifest.nodes[key] = { kind, digest, digest2x, assetIds, source };
      }
      if (kind === 'scene') result.scenes++;
      else result.grids++;
    }
    if (JSON.stringify(previous) !== JSON.stringify(manifest))
      await writeThumbnailFile(join(directory, 'manifest.json'), `${JSON.stringify(manifest)}\n`);
    return result;
  } finally {
    try {
      await tiles.close();
    } finally {
      release();
    }
  }
}
