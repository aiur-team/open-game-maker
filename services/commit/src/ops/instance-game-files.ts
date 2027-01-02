import { createHash } from 'node:crypto';

import { scopedLockfile } from '../boundary/lockfile-scope.js';
import { mapConcurrent } from '../concurrency.js';
import { GitHubRequestError } from '../github-request.js';
import { refused } from '../result.js';
import type { TemplateFile } from '../template-source.js';
import type { CommitResult, GameRepository, GitHubRequest } from '../types.js';
import { addInstanceLockImporter, MissingInstanceResolutionError } from './instance-lockfile.js';
import { InstanceLockResolutionError, resolveInstanceLockImporter } from './instance-lock-resolve.js';
import { prepareInstanceTemplate, readInstanceCorePin, type InstanceCorePin } from './instance-template.js';
import { instanceCoreOverrides } from './instance-overrides.js';

export type InstanceBase = { request: GitHubRequest; repository: GameRepository; sha: string };

type Content = { encoding?: string; content?: string };

export async function readInstanceFile(base: InstanceBase, path: string): Promise<string> {
  const { request, repository, sha } = base;
  const { data } = await request<Content>('GET /repos/{owner}/{repo}/contents/{path}', {
    ...repository,
    repo: repository.name,
    path,
    ref: sha,
  });
  if (data.encoding !== 'base64' || typeof data.content !== 'string' || data.content.length > 3_000_000) {
    throw new Error(`instance ${path} is unavailable or too large`);
  }
  return Buffer.from(data.content, 'base64').toString('utf8');
}

/** The core commit new games of this repository get; undefined when it pins none that can be read. */
export async function instanceCoreSha(base: InstanceBase): Promise<string | undefined> {
  try {
    return readInstanceCorePin(await readInstanceFile(base, 'vendor/core.json')).sha;
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status !== 404) throw error;
    return undefined; // `instanceGameFiles` refuses a game that needs the pin.
  }
}

// A new core pin may have no importer yet. Download only the immutable set named by the pin, verify the bytes,
// and let pnpm resolve the template in isolation; the commit service never checks out or executes repository code.
async function readCoreArchives(
  base: InstanceBase,
  pin: InstanceCorePin,
): Promise<{ path: string; content: Uint8Array }[]> {
  const packages = Object.values(pin.packages);
  if (packages.reduce((sum, pkg) => sum + pkg.bytes, 0) > 128 * 1024 * 1024) {
    throw new Error('instance core archives exceed the resolution size limit');
  }
  const { request, repository, sha } = base;
  const { data: entries } = await request<{ path: string; sha: string; type: string; size: number }[]>(
    'GET /repos/{owner}/{repo}/contents/{path}',
    { ...repository, repo: repository.name, path: `vendor/core/${pin.sha.slice(0, 12)}`, ref: sha },
  );
  if (!Array.isArray(entries)) throw new Error('instance core archive directory is unavailable');
  return mapConcurrent(packages, 4, async (pkg) => {
    const entry = entries.find(({ path }) => path === pkg.file);
    if (entry?.type !== 'file' || entry.size !== pkg.bytes || !/^[0-9a-f]{40}$/u.test(entry.sha)) {
      throw new Error('instance core archive does not match its inventory');
    }
    const { data } = await request<Content>('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
      ...repository,
      repo: repository.name,
      file_sha: entry.sha,
    });
    if (data.encoding !== 'base64' || typeof data.content !== 'string' || data.content.length > pkg.bytes * 2) {
      throw new Error('instance core archive could not be read');
    }
    const content = Buffer.from(data.content, 'base64');
    const integrity = `sha512-${createHash('sha512').update(content).digest('base64')}`;
    if (content.length !== pkg.bytes || integrity !== pkg.integrity) {
      throw new Error('instance core archive integrity does not match its inventory');
    }
    return { path: pkg.file, content };
  });
}

export async function instanceGameFiles(
  base: InstanceBase,
  folder: string,
  slug: string,
  files: TemplateFile[],
): Promise<TemplateFile[] | CommitResult> {
  if (!files.some((file) => file.path === 'package.json')) {
    return files.map((file) => ({ ...file, path: `${folder}/${file.path}` }));
  }
  try {
    const [pinText, lock] = await Promise.all([
      readInstanceFile(base, 'vendor/core.json'),
      readInstanceFile(base, 'pnpm-lock.yaml'),
    ]);
    const pin = readInstanceCorePin(pinText);
    const prepared = prepareInstanceTemplate(files, slug, pin);
    const manifest = prepared.find((file) => file.path === 'package.json')!.content;
    let updatedLock: string;
    let comparisonLock = lock;
    const rootFiles: TemplateFile[] = [];
    try {
      updatedLock = addInstanceLockImporter(lock, folder, manifest);
    } catch (error) {
      if (!(error instanceof MissingInstanceResolutionError)) throw error;
      const [workspace, archives] = await Promise.all([
        readInstanceFile(base, 'pnpm-workspace.yaml'),
        readCoreArchives(base, pin),
      ]);
      const overrides = instanceCoreOverrides(workspace, lock, pin);
      comparisonLock = overrides.lock;
      if (overrides.workspace !== workspace) {
        rootFiles.push({ path: 'pnpm-workspace.yaml', content: overrides.workspace });
      }
      updatedLock = await resolveInstanceLockImporter(comparisonLock, folder, manifest, archives);
    }
    // Root changes do not pass through the game-folder tree scan. Apply the existing scoped lockfile check here
    // before any write, including on the fallback path. The old importers and their resolutions must remain intact.
    if (!scopedLockfile(comparisonLock, updatedLock, folder, manifest)) {
      return refused('denylist', 'instance lockfile update would change another game', 'pnpm-lock.yaml');
    }
    return [
      ...prepared
        .filter((file) => file.path !== 'pnpm-lock.yaml')
        .map((file) => ({ ...file, path: `${folder}/${file.path}` })),
      { path: 'pnpm-lock.yaml', content: updatedLock },
      ...rootFiles,
    ];
  } catch (error) {
    if (error instanceof InstanceLockResolutionError || (error instanceof GitHubRequestError && error.status !== 404))
      throw error;
    return refused('denylist', 'instance core pin or dependency lock could not be prepared');
  }
}
