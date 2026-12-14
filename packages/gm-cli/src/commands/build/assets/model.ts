import { dedup, meshopt, prune, resample, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

import { gltfIo, readyMeshopt, sceneBounds, setAssetLicense, textureMeasurements, triangles } from './gltf.js';
import { outputName } from './files.js';
import { licenseFor, manifestAsset, type BuildJob, type BuiltFileInfo, type FreshJobResult } from './types.js';
import type { Tier } from '@ogm/contracts';

const RECIPES: Record<Exclude<Tier, 'mini'>, Level> = {
  desktop: { ratio: 1, error: 0.0001, texture: 2_048 },
  mobile: { ratio: 0.5, error: 0.001, texture: 1_024 },
  low: { ratio: 0.25, error: 0.01, texture: 512 },
};

/** Below this many triangles a LOD saves almost nothing (gm-3d budgets). */
const LOD_MIN_TRIS = 1_000;
/** LOD1 keeps about a quarter of its tier's triangles, the share `check_glb.py --require-lod1` expects. */
const LOD1_SHARE = 0.25;

type Level = { ratio: number; error: number; texture: number };

async function buildLevel(
  job: BuildJob,
  level: Level,
): Promise<{ bytes: Buffer; info: BuiltFileInfo; skinned: boolean }> {
  const item = job.items[0]!;
  const io = gltfIo();
  const document = await io.read(item.source);
  const scene = document.getRoot().listScenes()[0];
  if (!scene) throw new Error(`${item.entry.id}: glTF has no scene`);
  const meshes = document.getRoot().listMeshes();
  if (meshes.length === 1) meshes[0]!.setName(item.entry.id);
  setAssetLicense(document, licenseFor(item.entry));
  await document.transform(dedup(), prune(), weld());
  if (level.ratio < 1) {
    await document.transform(
      simplify({ simplifier: MeshoptSimplifier, ratio: level.ratio, error: level.error, lockBorder: true }),
    );
  }
  if (document.getRoot().listTextures().length > 0) {
    await document.transform(
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [level.texture, level.texture],
        quality: 85,
      }),
    );
  }
  await document.transform(resample(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const measurement = await textureMeasurements(document);
  const bytes = Buffer.from(await io.writeBinary(document));
  return {
    bytes,
    info: {
      bytes: bytes.length,
      tris: triangles(document),
      gpuTexMB: measurement.gpuTexMB,
      maxTexture: measurement.maxTexture,
      decoders: ['meshopt'],
    },
    skinned: document.getRoot().listSkins().length > 0,
  };
}

export async function buildModel(job: BuildJob): Promise<FreshJobResult> {
  const tiers = job.tiers.filter((tier) => tier !== 'mini');
  if (tiers.length !== job.tiers.length) throw new Error('The mini tier does not support models');

  await readyMeshopt();
  const item = job.items[0]!;
  const files: Record<string, BuiltFileInfo> = {};
  const buffers: Record<string, Buffer> = {};
  const assetFiles: Partial<Record<Tier, string>> = {};
  const lod: Partial<Record<Tier, string[]>> = {};
  const sourceScene = (await gltfIo().read(item.source)).getRoot().listScenes()[0];
  if (!sourceScene) throw new Error(`${item.entry.id}: glTF has no scene`);
  const bounds = sceneBounds(sourceScene);

  const add = (built: { bytes: Buffer; info: BuiltFileInfo }): string => {
    const name = outputName(built.bytes, 'glb');
    files[name] = built.info;
    buffers[name] = built.bytes;
    return name;
  };
  for (const tier of tiers) {
    const recipe = RECIPES[tier];
    const base = await buildLevel(job, recipe);
    assetFiles[tier] = add(base);
    /* ponytail: skinned models get no LOD; a THREE.LOD of skinned levels needs one mixer per level. Add when a game needs it. */
    if (!job.lod || base.skinned || (base.info.tris ?? 0) < LOD_MIN_TRIS) continue;
    const lod1 = await buildLevel(job, { ...recipe, ratio: recipe.ratio * LOD1_SHARE, error: 0.01 });
    if ((lod1.info.tris ?? 0) < (base.info.tris ?? 0)) lod[tier] = [add(lod1)];
  }

  return {
    files,
    assets: {
      [item.entry.id]: manifestAsset(item, assetFiles, {
        mesh: item.entry.id,
        bounds,
        ...(Object.keys(lod).length > 0 ? { lod } : {}),
      }),
    },
    buffers,
  };
}
