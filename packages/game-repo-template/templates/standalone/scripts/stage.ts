import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { ShimStageFileV1, ShimStageV1 } from '@gm/sdk/shim-core/stage';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export type StageConfig = { root: string; out: string };

type Source = {
  ogmDir?: 'ogm';
  upstream: { revision: string; path: string; files: Record<string, string> };
};

async function readSource(root: string): Promise<Source> {
  return JSON.parse(await readFile(join(root, 'source.json'), 'utf8')) as Source;
}

function safePath(path: string): boolean {
  return (
    !path.includes('\0') &&
    !/[\\:]/u.test(path) &&
    path.split('/').every((part) => part && !['.', '..', '.git', '.gm', 'node_modules'].includes(part))
  );
}

// A fork may keep arbitrary upstream files beside ogm/. Refuse aliases and unpinned additions before staging.
async function overlayInputFiles(repo: string, directory: string): Promise<Set<string>> {
  if (!safePath(directory) || ['ogm', '.github', '.aiur'].includes(directory.split('/')[0]!.toLowerCase()))
    throw new Error(`${directory}: invalid upstream directory for an overlay`);
  let current = repo;
  for (const part of directory.split('/')) {
    current = join(current, part);
    if (!(await lstat(current)).isDirectory())
      throw new Error(`${directory}: upstream directory is not a real directory`);
  }
  const files = new Set<string>();
  const walk = async (relative: string) => {
    for (const entry of await readdir(join(repo, relative), { withFileTypes: true })) {
      const path = `${relative}/${entry.name}`;
      if (!safePath(path)) throw new Error(`${path}: invalid upstream path`);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files.add(path);
      else throw new Error(`${path}: upstream pins require regular files`);
    }
  };
  await walk(directory);
  return files;
}

async function clearOldOverlayFiles(root: string, out: string, directory: string) {
  // Only the generated subtree owned by this stage is disposable. A caller's own output directory is left intact.
  if (resolve(out) !== resolve(root, 'generated')) return;
  try {
    await overlayInputFiles(root, 'generated');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  await rm(join(out, directory), { recursive: true, force: true });
}

/** Copies the pinned upstream files into `out`, writing nothing unless every one of them matches. */
export const stage: ShimStageV1<StageConfig> = {
  family: 'standalone-fixture',
  protocolVersion: 1,
  async stage({ root, out }, pins) {
    const source = await readSource(root);
    if (source.ogmDir !== undefined && (source.ogmDir !== 'ogm' || basename(root) !== 'ogm'))
      throw new Error('invalid OGM directory in source.json');
    const overlay = source.ogmDir === 'ogm';
    const repoRoot = overlay ? dirname(root) : root;
    const directory = overlay ? source.upstream.path : 'upstream';
    const unpinned = overlay ? await overlayInputFiles(repoRoot, directory) : undefined;
    const verified: (ShimStageFileV1 & { bytes: Uint8Array })[] = [];
    for (const input of pins.inputs) {
      if (!safePath(input.path) || !input.path.startsWith(`${directory}/`))
        throw new Error(`${input.path} is outside ${directory}/`);
      if (unpinned && !unpinned.delete(input.path)) throw new Error(`${input.path}: missing or duplicate upstream pin`);
      const bytes = await readFile(join(repoRoot, input.path));
      if (sha256(bytes) !== input.sha256) throw new Error(`${input.path} does not match its pin`);
      verified.push({ ...input, bytes });
    }
    if (unpinned?.size) throw new Error(`${[...unpinned].sort()[0]}: upstream file is missing its pin`);
    if (overlay) await clearOldOverlayFiles(root, out, directory);
    for (const file of verified) {
      await mkdir(dirname(join(out, file.path)), { recursive: true });
      await writeFile(join(out, file.path), file.bytes);
    }
    return {
      upstreamVersion: pins.upstreamVersion,
      outputs: verified.map(({ path, sha256 }) => ({ path, sha256 })),
    };
  },
};

export async function sourcePins(root: string) {
  const { upstream } = await readSource(root);
  return {
    upstreamVersion: upstream.revision,
    inputs: Object.entries(upstream.files).map(([path, hash]) => ({ path, sha256: hash })),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  await stage.stage({ root, out: join(root, 'generated') }, await sourcePins(root));
}
