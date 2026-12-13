import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  assetManifestSchema,
  cachePlanSchema,
  type AssetManifest,
  type CachePlan,
  type Tier,
} from '@ogm/contracts/assets';

import { assertNoSymlinks } from '../commands/build/assets/files.js';

const assetUrlPattern = /\/a\/([a-f0-9]{64}\.[a-z0-9]+)\b/gu;
const assetNamePattern = /^\/a\/([a-f0-9]{64})\.([a-z0-9]+)$/u;
const textAssets = new Set(['css', 'gltf', 'html', 'js', 'json', 'svg', 'txt']);

export function localAssetReferences(source: string, files: ReadonlyMap<string, string>, prefix: string, path: string) {
  const local = source.replace(assetUrlPattern, (url, _name, offset: number) => {
    // A path embedded in another URL must never become a local URL by substitution.
    if (offset > 0 && /[A-Za-z0-9%_./:-]/u.test(source[offset - 1]!)) return url;
    const file = files.get(url);
    if (!file) throw new Error(`${path} references an asset outside the selected portable tier: ${url}`);
    return `${prefix}${file}`;
  });
  if (local.includes('/a/')) throw new Error(`${path} has an unresolved hosted asset reference`);
  return local;
}

export async function readPortableAssets(
  cwd: string,
  tier: Tier,
  locked: ReadonlySet<string>,
): Promise<{ names: Map<string, string>; files: Map<string, Buffer>; manifest: AssetManifest; plan: CachePlan }> {
  const root = join(cwd, 'public/assets');
  const read = async (path: string): Promise<unknown> => {
    await assertNoSymlinks(cwd, path);
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  };
  const manifest = assetManifestSchema.parse(await read(join(root, 'manifest.json')));
  const plan = cachePlanSchema.parse(await read(join(root, 'cache-plan.json')));
  if (!manifest.tiers.includes(tier) || !plan.tiers.includes(tier) || !plan.totals[tier]) {
    throw new Error(`The asset manifest and cache plan must both contain the ${tier} tier`);
  }
  const entries = plan.entries.filter((entry) => entry.tiers.includes(tier) || entry.tiers.includes('*'));
  const names = new Map<string, string>();
  const sources = new Map<string, Set<string>>();
  for (const entry of entries) {
    const file = assetNamePattern.exec(entry.url);
    if (!file || file[1] !== entry.sha256 || !Object.hasOwn(manifest.files, entry.url) || names.has(entry.url)) {
      throw new Error(`Invalid or duplicate portable asset in the cache plan: ${entry.url}`);
    }
    if (!entry.ids?.length || entry.ids.some((id) => !locked.has(id))) {
      throw new Error(`Portable asset has no approved source in the game lock: ${entry.url}`);
    }
    names.set(entry.url, `${file[1]}.${file[2]}`);
    sources.set(entry.url, new Set(entry.ids));
  }

  const files = new Map<string, Buffer>();
  const fileMetadata: typeof manifest.files = Object.create(null);
  for (const entry of entries) {
    const name = names.get(entry.url)!;
    const path = join(cwd, 'public/a', name);
    await assertNoSymlinks(cwd, path);
    const before = await readFile(path);
    const declared = manifest.files[entry.url]!;
    if (
      before.length !== entry.bytes ||
      before.length !== declared.bytes ||
      createHash('sha256').update(before).digest('hex') !== entry.sha256
    ) {
      throw new Error(`Portable asset differs from its generated inventory: ${name}`);
    }
    const after = textAssets.has(name.slice(name.lastIndexOf('.') + 1))
      ? Buffer.from(localAssetReferences(before.toString('utf8'), names, './', name))
      : before;
    files.set(name, after);
    fileMetadata[entry.url] = { ...declared, bytes: after.length };
  }

  const assets: typeof manifest.assets = Object.create(null);
  for (const [id, asset] of Object.entries(manifest.assets)) {
    const file = asset.file[tier] ?? asset.file['*'];
    if (!file) continue;
    if (!locked.has(id)) throw new Error(`Portable asset ${id} is not in the game lock`);
    const lod = asset.lod?.[tier];
    for (const url of [file, ...(lod ?? [])]) {
      if (!sources.get(url)?.has(id)) {
        throw new Error(`Portable asset ${id} does not own this file in the ${tier} cache plan: ${url}`);
      }
    }
    assets[id] = { ...asset, file: { [tier]: file }, lod: lod ? { [tier]: lod } : undefined };
  }

  const inventory = {
    ...manifest,
    tiers: [tier],
    files: fileMetadata,
    assets,
  };
  const json = localAssetReferences(JSON.stringify(inventory), names, '../files/', 'assets/manifest.json');
  const localManifest = assetManifestSchema.parse(JSON.parse(json) as unknown);
  return { names, files, manifest: localManifest, plan };
}
