import { extname, dirname } from 'node:path';

import { collectionParts } from '@ogm/asset-cards/lock-entry';
import type { AssetsLock, CacheEntryKind, Tier } from '@ogm/contracts';

import { MODEL_EXTENSIONS } from '../../../packs/identify.js';
import { entrySource, resolveEntry, type Locations } from '../../../resolve.js';
import { inspectGltf } from './gltf.js';
import { slugFromId } from './files.js';
import type { BuildFailure, BuildItem, BuildJob } from './types.js';

const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const AUDIO = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.aac']);
const FONT = new Set(['.ttf', '.otf', '.woff', '.woff2']);

function recipe(kind: BuildJob['kind'], tiers: Tier[], items: BuildItem[]): Record<string, unknown> {
  // Mini resolves sprite sheets by lock path even when the primary is the only input file.
  const miniImage = kind === 'image' && tiers.includes('mini');
  return {
    version: 2,
    kind,
    tiers,
    inputs: items.map((item) => ({
      id: item.entry.id,
      license: item.entry.license,
      rights: item.entry.rights,
      ...(miniImage ? { path: item.entry.path } : {}),
      ...(item.meta === undefined ? {} : { meta: item.meta }),
      ...(item.standIn ? { standIn: true } : {}),
    })),
    tools: { gltfTransform: '4.5.1', meshoptimizer: '1.3.0', sharp: '0.35.5', ffmpeg: 'libmp3lame-q4' },
    ...(kind === 'audio'
      ? {
          audioNormalization: items.some((item) => cacheKind(kind, item) === 'sfx')
            ? { algorithm: 'peak-v1', targetDbfs: -1.5, maxBoostDb: 24 }
            : { algorithm: 'loudnorm', targetLufs: -16, truePeakDb: -1.5 },
        }
      : {}),
  };
}

function cacheKind(kind: BuildJob['kind'], item: BuildItem): CacheEntryKind {
  if (kind === 'kit' || kind === 'model') return 'model';
  if (kind === 'font') return 'font';
  const hint = `${item.entry.id}/${item.entry.path}`.toLowerCase();
  if (kind === 'image') {
    return item.meta?.sprite !== undefined || /(?:^|[/_-])(?:sprite|sprites|tile|tiles|tileset)(?:$|[/_.-])/.test(hint)
      ? 'sprite'
      : 'texture';
  }
  if (/(?:^|[/_-])(?:voice|dialogue)(?:$|[/_.-])/.test(hint)) return 'voice';
  /* A lock entry in a `music` lazy group is music whatever its file is named: an editor-picked card (#2341) streams. */
  if (/^lazy:music(?:$|-)/.test(item.entry.phase ?? '')) return 'music';
  if (/(?:^|[/_-])(?:music|loop|loops|soundtrack)(?:$|[/_.-])/.test(hint)) return 'music';
  return 'sfx';
}

/**
 * Kits group by the folder a model sat in when `gm assets use` copied it to `assets/<kind>/<pack>/`; a library
 * reference keeps that grouping (and the kit file names) by using its pack instead of its folder inside the pack.
 */
function kitFolder(item: BuildItem): string {
  return entrySource(item.entry) === 'library'
    ? `library/${collectionParts(item.entry.id).slug}`
    : dirname(item.entry.path);
}

export async function planBuild(
  lock: AssetsLock,
  tiers: Tier[],
  cacheDir: string | null,
  locations: Locations,
  options: { lod?: boolean } = {},
): Promise<{ jobs: BuildJob[]; failures: BuildFailure[] }> {
  const jobs: BuildJob[] = [];
  const failures: BuildFailure[] = [];
  const modelItems: BuildItem[] = [];
  const modelTiers = tiers.filter((tier) => tier !== 'mini');

  for (const entry of lock.assets) {
    const extension = extname(entry.path).toLowerCase();
    if (modelTiers.length === 0 && MODEL_EXTENSIONS.has(extension.slice(1))) continue;
    const resolution = await resolveEntry(entry, locations);
    if (!resolution.ok) {
      failures.push({ id: entry.id, message: `${resolution.detail}. Try: ${resolution.fix}` });
      continue;
    }
    const source = resolution.primary;
    const meta = entry.meta;
    const standIn = resolution.standIn ? { standIn: true as const } : {};
    const item: BuildItem = { entry, source, ...(meta === undefined ? {} : { meta }), ...standIn };
    if (extension === '.glb') {
      try {
        const inspected = await inspectGltf(source, cacheDir);
        modelItems.push({ ...item, facts: inspected.facts, sourceHash: inspected.sourceHash });
      } catch (error) {
        failures.push({ id: entry.id, message: error instanceof Error ? error.message : String(error) });
      }
      continue;
    }
    const kind = IMAGE.has(extension) ? 'image' : AUDIO.has(extension) ? 'audio' : FONT.has(extension) ? 'font' : null;
    if (kind === null) {
      failures.push({ id: entry.id, message: `unsupported asset format ${extension || '(none)'}` });
      continue;
    }
    const pixelArt = kind === 'image' && lock.family === 'pixel-art';
    jobs.push({
      kind,
      cacheKind: cacheKind(kind, item),
      slug: slugFromId(entry.id),
      /* An image job encodes the sheets its card names beside the primary; other kinds build from one file. */
      items: [kind === 'image' ? { ...item, files: resolution.files } : item],
      tiers,
      /* `unscaled` changes the cache key so builds cached while pixel art was still downscaled are not reused. */
      recipe: { ...recipe(kind, tiers, [item]), ...(pixelArt ? { pixel_art: true, unscaled: true } : {}) },
      ...(pixelArt ? { pixelArt } : {}),
    });
  }

  const kitGroups = new Map<string, BuildItem[]>();
  for (const item of modelItems) {
    const meta = item.meta as { kit?: unknown; rig?: unknown } | undefined;
    const facts = item.facts!;
    const declaredKit = meta?.kit !== undefined;
    const eligible =
      !facts.animated &&
      (declaredKit ||
        (meta?.rig === undefined && !facts.rigged && facts.triangles < 5_000 && facts.textureKeys.length > 0));
    if (!eligible) {
      jobs.push({
        kind: 'model',
        cacheKind: 'model',
        slug: slugFromId(item.entry.id),
        items: [item],
        tiers: modelTiers,
        /* `lod` changes the cache key so a build cached without LOD files is not reused for --lod. */
        recipe: { ...recipe('model', modelTiers, [item]), ...(options.lod ? { lod: true } : {}) },
        ...(options.lod ? { lod: true } : {}),
      });
      continue;
    }
    const textureKey = declaredKit ? 'declared-kit' : facts.textureKeys.join(',');
    const groupKey = `${kitFolder(item)}\0${textureKey}\0${item.entry.phase ?? 'boot'}`;
    const group = kitGroups.get(groupKey) ?? [];
    group.push(item);
    kitGroups.set(groupKey, group);
  }
  for (const items of kitGroups.values()) {
    const sortedItems = [...items].sort((left, right) => left.entry.id.localeCompare(right.entry.id));
    jobs.push({
      kind: 'kit',
      cacheKind: 'model',
      slug: kitFolder(items[0]!).split('/').at(-1) ?? 'kit',
      items: sortedItems,
      tiers: modelTiers,
      recipe: recipe('kit', modelTiers, sortedItems),
    });
  }

  jobs.sort((left, right) => left.items[0]!.entry.id.localeCompare(right.items[0]!.entry.id));
  return { jobs, failures };
}
