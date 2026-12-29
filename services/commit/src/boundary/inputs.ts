import { createHash } from 'node:crypto';

import type { HostFileGrant } from '@ogm/asset-cards/host-grants';
import { AssetsLockSchema, PRIVATE_CATALOGUE_TILE_MARKER, gameSourcePrefix, type AssetsLock } from '@ogm/contracts';

import { mapConcurrent } from '../concurrency.js';
import { GitHubRequestError } from '../github-request.js';
import { normalizeGamePath } from '../paths.js';
import type { GitHubRequest, Repository, Visibility } from '../types.js';
import { baseInput, fileStatus } from './base-input.js';
import { binaryFile, type BlobFactCache, decodeBase64, fetchBlob } from './blob-input.js';
import { BoundaryInputError } from './input-error.js';
import { gameRelative } from './game-relative.js';
import { inventoryPath, selectedInventory } from './inventory-input.js';
import { inspectPinnedFiles } from './pinned-files.js';
import {
  detectOverlay,
  inlineTreeEntries,
  layoutChanged,
  ogmMetadataPath,
  readCommitTree,
  type TreeEntry,
} from './overlay.js';
import type { BoundaryActor, BoundaryFile, BoundaryInput } from './types.js';
import { changedPinFiles } from './vendored-pins.js';

export { BlobFactCache } from './blob-input.js';
export { BoundaryInputError } from './input-error.js';

type PullFile = { filename: string; status: string; sha: string; previous_filename?: string };
type Pull = { head: { sha: string }; base?: { sha: string }; draft: boolean };
type Content = { content: string; encoding: string };

export type PullSnapshot = { number: number; headSha: string; draft: boolean };

export async function pullChangedFiles(
  request: GitHubRequest,
  repository: Repository,
  prNumber: number,
): Promise<PullFile[]> {
  const files: PullFile[] = [];
  for (let page = 1; ; page += 1) {
    const response = await request<PullFile[]>('GET /repos/{owner}/{repo}/pulls/{pull_number}/files', {
      ...repository,
      repo: repository.name,
      pull_number: prNumber,
      per_page: 100,
      page,
    });
    files.push(...response.data);
    if (response.data.length < 100) return files;
  }
}

function parseLockfile(raw: string): AssetsLock {
  const parsed = AssetsLockSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new BoundaryInputError('assets.lock.json is invalid');
  for (const entry of parsed.data.assets) {
    entry.path = gameRelative(entry.path, undefined);
    for (const file of entry.files ?? []) file.path = gameRelative(file.path, undefined);
  }
  return parsed.data;
}

async function readLockfile(
  request: GitHubRequest,
  repository: Repository,
  ref: string,
  gamePath?: string,
  tree?: TreeEntry[],
): Promise<AssetsLock | null> {
  const ogmDir = tree && detectOverlay(tree, gamePath);
  const lockPath = ogmMetadataPath({ gamePath, ogmDir }, 'assets.lock.json');
  if (ogmDir) {
    const entry = tree!.find(({ path }) => path === lockPath);
    if (!entry?.sha) throw new BoundaryInputError('overlay lock is missing');
    const lock = await fetchBlob(request, repository, entry.sha, lockPath);
    if (lock.content === undefined) throw new BoundaryInputError('overlay lock is invalid');
    return parseLockfile(lock.content);
  }
  let response;
  try {
    response = await request<Content>('GET /repos/{owner}/{repo}/contents/{path}', {
      ...repository,
      repo: repository.name,
      path: lockPath,
      ref,
    });
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return null;
    throw error;
  }
  return parseLockfile(decodeBase64(response.data.content, response.data.encoding).toString('utf8'));
}

async function mergeBase(request: GitHubRequest, repository: Repository, base: string, head: string): Promise<string> {
  const result = await request<{ merge_base_commit?: { sha?: string } }>(
    'GET /repos/{owner}/{repo}/compare/{basehead}',
    { ...repository, repo: repository.name, basehead: `${base}...${head}` },
  );
  if (!result.data.merge_base_commit?.sha) throw new BoundaryInputError('pull request merge base is missing');
  return result.data.merge_base_commit.sha;
}

async function diffFiles(
  request: GitHubRequest,
  repository: Repository,
  changed: PullFile[],
  tree?: TreeEntry[],
): Promise<BoundaryFile[]> {
  const headEntries = tree && new Map(tree.map((entry) => [entry.path, entry]));
  return (
    await mapConcurrent(changed, 8, async (changedFile): Promise<BoundaryFile[]> => {
      const status = fileStatus(changedFile.status);
      const removed = (path: string): BoundaryFile => {
        const entry = headEntries?.get(path);
        if (entry && entry.type !== 'tree')
          throw new BoundaryInputError('removed file is still present in the pull request head tree');
        return { path, status: 'removed', bytes: 0, sha256: '', binary: false };
      };
      if (status === 'removed') {
        return [removed(changedFile.filename)];
      }
      const entry = headEntries?.get(changedFile.filename);
      if (headEntries && (!entry || entry.sha !== changedFile.sha || entry.type !== 'blob')) {
        throw new BoundaryInputError('changed file does not match the pull request head tree');
      }
      const file: BoundaryFile = {
        ...(await fetchBlob(request, repository, changedFile.sha, changedFile.filename)),
        status,
        ...(entry?.mode === undefined ? {} : { mode: entry.mode }),
      };
      if (status !== 'renamed') return [file];
      if (!changedFile.previous_filename) throw new BoundaryInputError('renamed file has no previous path');
      return [removed(changedFile.previous_filename), file];
    })
  ).flat();
}

export async function buildDiffInput(options: {
  request: GitHubRequest;
  repository: Repository;
  prNumber: number;
  pull?: PullSnapshot;
  /** The parent of a commit that has no pull request yet. With `pull` and `changed`, no pull request is read. */
  parentSha?: string;
  actor?: BoundaryActor;
  blocklist: ReadonlySet<string> | null;
  profileNames: string[];
  gamePath?: string;
  promotion?: boolean;
  changed?: PullFile[];
  fileGrants?: HostFileGrant[] | undefined;
}): Promise<{ headSha: string; input: BoundaryInput }> {
  let pull = options.pull;
  let baseSha = options.parentSha;
  if (pull === undefined) {
    const response = await options.request<Pull>('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
      ...options.repository,
      repo: options.repository.name,
      pull_number: options.prNumber,
    });
    pull = {
      number: options.prNumber,
      headSha: response.data.head.sha,
      draft: response.data.draft,
    };
    baseSha = response.data.base?.sha;
  }
  const changed = options.changed ?? (await pullChangedFiles(options.request, options.repository, options.prNumber));
  const tree =
    options.gamePath === '' ? await readCommitTree(options.request, options.repository, pull.headSha) : undefined;
  const ogmDir = tree && detectOverlay(tree, options.gamePath);
  if (tree && options.parentSha === undefined) {
    const response = await options.request<Pull>('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
      ...options.repository,
      repo: options.repository.name,
      pull_number: options.prNumber,
    });
    if (response.data.head.sha !== pull.headSha) throw new BoundaryInputError('pull request head changed');
    baseSha = response.data.base?.sha;
  }
  const files = await diffFiles(options.request, options.repository, changed, tree);
  const lockfile = await readLockfile(options.request, options.repository, pull.headSha, options.gamePath, tree);
  const inventoryText = await selectedInventory({ ...options, files, ref: pull.headSha, ogmDir, tree });
  const selectedLockPath = ogmMetadataPath({ gamePath: options.gamePath, ogmDir }, 'assets.lock.json');
  const lockChanged = changed.some(
    (file) =>
      file.filename === selectedLockPath ||
      file.previous_filename === selectedLockPath ||
      (tree && (layoutChanged(file.filename) || layoutChanged(file.previous_filename))),
  );
  let baseLockfile: AssetsLock | null | undefined;
  if (lockChanged) {
    if (baseSha === undefined) {
      const response = await options.request<Pull>('GET /repos/{owner}/{repo}/pulls/{pull_number}', {
        ...options.repository,
        repo: options.repository.name,
        pull_number: options.prNumber,
      });
      if (response.data.head.sha !== pull.headSha) throw new BoundaryInputError('pull request head changed');
      baseSha = response.data.base?.sha;
    }
    if (baseSha === undefined) throw new BoundaryInputError('pull request base is missing');
    const fork = options.parentSha ?? (await mergeBase(options.request, options.repository, baseSha, pull.headSha));
    const baseTree = tree && (await readCommitTree(options.request, options.repository, fork));
    baseLockfile = await readLockfile(options.request, options.repository, fork, options.gamePath, baseTree);
  }
  const pinnedSnapshot = await inspectPinnedFiles({
    ...options,
    ref: pull.headSha,
    files,
    baseLockfile,
    lockfile,
    verifyChangedModes: true,
    tree,
  });
  return {
    headSha: pull.headSha,
    input: baseInput({
      actor: options.actor,
      blocklist: options.blocklist,
      draft: pull.draft,
      files,
      lockfile,
      ...(inventoryText === undefined ? {} : { inventoryText }),
      ...(baseLockfile === undefined ? {} : { baseLockfile }),
      ...pinnedSnapshot,
      ...(await changedPinFiles({ ...options, ogmDir, tree, changed, headSha: pull.headSha })),
      profileNames: options.profileNames,
      visibility: options.repository.visibility,
      mode: 'diff',
      fileGrants: options.fileGrants,
      ...(ogmDir === undefined ? {} : { ogmDir }),
      ...(options.gamePath === undefined ? {} : { gamePath: options.gamePath }),
      ...(options.promotion === true ? { promotion: true } : {}),
    }),
  };
}

export async function buildTreeInput(options: {
  request: GitHubRequest;
  repository: Repository;
  sha: string;
  visibility?: Visibility;
  actor?: BoundaryActor;
  blocklist: ReadonlySet<string> | null;
  profileNames: string[];
  gamePath?: string;
  blobCache?: BlobFactCache;
}): Promise<BoundaryInput> {
  const tree = await readCommitTree(options.request, options.repository, options.sha);
  const ogmDir = detectOverlay(tree, options.gamePath);

  const blobs = tree.filter(
    (entry): entry is TreeEntry & Required<Pick<TreeEntry, 'path' | 'sha'>> =>
      entry.type === 'blob' &&
      entry.path !== undefined &&
      entry.sha !== undefined &&
      (options.gamePath === undefined || entry.path.startsWith(gameSourcePrefix(normalizeGamePath(options.gamePath)))),
  );
  const files = await mapConcurrent(blobs, 8, async (entry): Promise<BoundaryFile> => ({
    ...(await fetchBlob(options.request, options.repository, entry.sha, entry.path, options.blobCache)),
    status: 'added',
    mode: entry.mode,
  }));
  const lockFile = files.find(
    ({ path }) => path === ogmMetadataPath({ gamePath: options.gamePath, ogmDir }, 'assets.lock.json'),
  );
  const inventoryFile = files.find(({ path }) => path === inventoryPath(options.gamePath, ogmDir));
  let lockfile: AssetsLock | null = null;
  if (lockFile?.content !== undefined) {
    lockfile = parseLockfile(lockFile.content);
  }
  return baseInput({
    actor: options.actor,
    blocklist: options.blocklist,
    draft: false,
    files,
    lockfile,
    ...(inventoryFile
      ? { inventoryText: inventoryFile.mode === '120000' ? null : (inventoryFile.content ?? null) }
      : {}),
    profileNames: options.profileNames,
    visibility: options.visibility ?? options.repository.visibility,
    mode: 'tree',
    ...(ogmDir === undefined ? {} : { ogmDir }),
    ...(options.gamePath === undefined ? {} : { gamePath: options.gamePath }),
  });
}

export async function buildInlineDiffInput(options: {
  request: GitHubRequest;
  repository: Repository;
  baseSha: string;
  files: { path: string; content: string; mode?: string }[];
  actor?: BoundaryActor;
  blocklist: ReadonlySet<string> | null;
  profileNames: string[];
  gamePath?: string;
  promotion?: boolean;
}): Promise<BoundaryInput> {
  const files = inlineFiles(options.files);
  const tree =
    options.gamePath === '' ? await readCommitTree(options.request, options.repository, options.baseSha) : undefined;
  const ogmDir = tree && detectOverlay(inlineTreeEntries(files, tree), options.gamePath);
  const selectedLockPath = ogmMetadataPath({ gamePath: options.gamePath, ogmDir }, 'assets.lock.json');
  const changedLocks = options.files.filter(({ path }) => gameRelative(path, undefined) === selectedLockPath);
  if (changedLocks.length > 1) throw new BoundaryInputError('duplicate assets.lock.json changes');
  const changedLock = changedLocks[0];
  const baseLockfile = await readLockfile(options.request, options.repository, options.baseSha, options.gamePath, tree);
  const lockfile = changedLock ? parseLockfile(changedLock.content) : baseLockfile;
  const changedInventories = files.filter(
    ({ path }) => gameRelative(path, undefined) === inventoryPath(options.gamePath, ogmDir),
  );
  if (changedInventories.length > 1) throw new BoundaryInputError('duplicate asset inventory changes');
  const inventoryText = await selectedInventory({ ...options, files, ref: options.baseSha, ogmDir, tree });
  const pinnedSnapshot = changedLock
    ? await inspectPinnedFiles({
        request: options.request,
        repository: options.repository,
        ref: options.baseSha,
        gamePath: options.gamePath,
        files,
        baseLockfile,
        lockfile,
        tree,
      })
    : undefined;
  return baseInput({
    actor: options.actor,
    blocklist: options.blocklist,
    draft: false,
    files,
    exactFiles: true,
    lockfile,
    ...(inventoryText === undefined ? {} : { inventoryText }),
    ...(changedLock ? { baseLockfile } : {}),
    ...pinnedSnapshot,
    profileNames: options.profileNames,
    visibility: options.repository.visibility,
    mode: 'diff',
    ...(ogmDir === undefined ? {} : { ogmDir }),
    ...(options.gamePath === undefined ? {} : { gamePath: options.gamePath }),
    ...(options.promotion === true ? { promotion: true } : {}),
  });
}

function inlineFiles(source: { path: string; content: string; mode?: string }[]): BoundaryFile[] {
  return source.map(({ path, content, mode }): BoundaryFile => {
    const raw = Buffer.from(content);
    const binary = binaryFile(path, raw);
    return {
      path,
      status: 'modified',
      bytes: raw.byteLength,
      sha256: createHash('sha256').update(raw).digest('hex'),
      binary,
      ...(raw.includes(PRIVATE_CATALOGUE_TILE_MARKER) ? { privateCatalogueTile: true } : {}),
      ...(binary ? {} : { content }),
      ...(mode === undefined ? {} : { mode }),
    };
  });
}

export function buildInlineTreeInput(options: {
  files: { path: string; content: string; mode?: string }[];
  actor?: BoundaryActor;
  blocklist: ReadonlySet<string> | null;
  profileNames: string[];
  visibility: Visibility;
}): BoundaryInput {
  const files = inlineFiles(options.files).map((file) => ({ ...file, status: 'added' as const }));
  const ogmDir = detectOverlay(inlineTreeEntries(files));
  const lockFile = files.find(({ path }) => path === ogmMetadataPath({ ogmDir }, 'assets.lock.json'));
  const inventories = files.filter(({ path }) => gameRelative(path, undefined) === inventoryPath(undefined, ogmDir));
  if (inventories.length > 1) throw new BoundaryInputError('duplicate asset inventory files');
  const inventoryFile = inventories[0];
  let lockfile: AssetsLock | null = null;
  if (lockFile?.content !== undefined) {
    lockfile = parseLockfile(lockFile.content);
  }
  return baseInput({
    actor: options.actor,
    blocklist: options.blocklist,
    draft: false,
    files,
    lockfile,
    ...(inventoryFile
      ? { inventoryText: inventoryFile.mode === '120000' ? null : (inventoryFile.content ?? null) }
      : {}),
    profileNames: options.profileNames,
    visibility: options.visibility,
    mode: 'tree',
    ...(ogmDir === undefined ? {} : { ogmDir }),
  });
}

export async function mainHead(request: GitHubRequest, repository: Repository): Promise<string> {
  const response = await request<{ object: { sha: string } }>('GET /repos/{owner}/{repo}/git/ref/{ref}', {
    ...repository,
    repo: repository.name,
    ref: 'heads/main',
  });
  return response.data.object.sha;
}
