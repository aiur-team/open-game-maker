import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import { z } from 'zod';

import type { CatalogAsset } from './catalog.js';

export const TAXONOMY_THUMBNAIL_DIR = 'private/catalogue-thumbnails/taxonomy-v1';
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const thumbnailSchema = z.object({
  kind: z.enum(['scene', 'grid']),
  digest: digestSchema,
  digest2x: digestSchema,
  assetIds: z.array(z.string().min(1)).min(1),
  rights: z.array(digestSchema).optional(),
  source: digestSchema,
});
const manifestSchema = z.object({ version: z.literal(1), nodes: z.record(z.string(), thumbnailSchema) });
export type TaxonomyThumbnail = z.infer<typeof thumbnailSchema>;
export type TaxonomyThumbnailManifest = z.infer<typeof manifestSchema>;

export const thumbnailHash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
export const taxonomyThumbnailNodeKey = (path: readonly string[]) => JSON.stringify(path);

export function thumbnailRightsKey({
  uses,
  audience,
  redistribution,
}: Pick<CatalogAsset['rights'], 'uses' | 'audience' | 'redistribution'>): string {
  return thumbnailHash(JSON.stringify([audience, redistribution, [...uses].sort()]));
}

export const missingThumbnailFile = (error: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

/** The library root may itself be a host-managed symlink. Children must resolve in place. */
export async function thumbnailFile(root: string, path: string) {
  if (!path || isAbsolute(path) || path.split(/[\\/]/u).includes('..')) return;
  const candidate = join(root, path);
  const local = relative(root, candidate);
  if (!local || local.startsWith(`..${sep}`) || isAbsolute(local)) return;
  try {
    const info = await lstat(candidate);
    if (info.isFile() && !info.isSymbolicLink() && (await realpath(candidate)) === candidate)
      return { path: candidate, info };
  } catch (error) {
    if (!missingThumbnailFile(error)) throw error;
  }
}

export async function taxonomyThumbnailDirectory(root: string): Promise<string> {
  let directory = await realpath(root);
  for (const part of TAXONOMY_THUMBNAIL_DIR.split('/')) {
    directory = join(directory, part);
    await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(directory)) !== directory)
      throw new Error('Unsafe taxonomy thumbnail cache directory');
  }
  return directory;
}

export async function writeThumbnailFile(path: string, bytes: string | Buffer): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

let manifestRead: { path: string; revision: string; value: Promise<TaxonomyThumbnailManifest> } | undefined;

export async function readTaxonomyThumbnailManifest(root: string): Promise<TaxonomyThumbnailManifest | undefined> {
  const file = await thumbnailFile(await realpath(root), `${TAXONOMY_THUMBNAIL_DIR}/manifest.json`);
  if (!file) return;
  const { ino, dev, mtimeMs, ctimeMs, size } = file.info;
  const revision = `${dev}:${ino}:${mtimeMs}:${ctimeMs}:${size}`;
  if (manifestRead?.path === file.path && manifestRead.revision === revision) return manifestRead.value;
  const value = readFile(file.path, 'utf8').then(
    (json) => manifestSchema.parse(JSON.parse(json)),
    (error: unknown) => {
      if (manifestRead?.value === value) manifestRead = undefined;
      throw error;
    },
  );
  manifestRead = { path: file.path, revision, value };
  return value;
}

export async function readTaxonomyThumbnail(root: string, digest: string): Promise<Buffer | undefined> {
  if (!digestSchema.safeParse(digest).success) return;
  const file = await thumbnailFile(await realpath(root), `${TAXONOMY_THUMBNAIL_DIR}/${digest}.webp`);
  if (!file || file.info.size > 2 * 1024 * 1024) return;
  const bytes = await readFile(file.path);
  if (bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER) && thumbnailHash(bytes) === digest) return bytes;
}
