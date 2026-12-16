import { createHash } from 'node:crypto';
import { posix } from 'node:path';

import { LIBRARY_INVENTORY_FILE, MAX_LIBRARY_INVENTORY_BYTES } from '@ogm/asset-cards';
import {
  AssetsLockSchema,
  PRIVATE_CATALOGUE_TILE_MARKER,
  gameSourcePath,
  gameSourcePrefix,
  type AssetsLock,
} from '@ogm/contracts';

import { mapConcurrent } from '../concurrency.js';
import { GitHubRequestError } from '../github-request.js';
import { normalizeGamePath } from '../paths.js';
import type { GitHubRequest, Repository, Visibility } from '../types.js';
import { baseInput, fileStatus } from './base-input.js';
import { gameRelative } from './game-relative.js';
import { inventoryPath, selectedInventory } from './inventory-input.js';
import { inspectPinnedFiles } from './pinned-files.js';
import type { BoundaryActor, BoundaryFile, BoundaryInput } from './types.js';

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const BINARY_EXTENSIONS = new Set([
  'glb',
  'bin',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ktx2',
  'mp3',
  'ogg',
  'wav',
  'flac',
  'm4a',
  'aac',
  'ico',
  'ttf',
  'otf',
  'woff',
  'woff2',
]);

type PullFile = { filename: string; status: string; sha: string; previous_filename?: string };
type Pull = { head: { sha: string }; base?: { sha: string }; draft: boolean };
type Blob = { content: string; encoding: string; size: number };
type Content = { content: string; encoding: string };
type GitCommit = { tree: { sha: string } };
type TreeEntry = { path?: string; mode?: string; type?: string; sha?: string; size?: number };
type Tree = { truncated: boolean; tree: TreeEntry[] };

export type PullSnapshot = { number: number; headSha: string; draft: boolean };

export class BoundaryInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BoundaryInputError';
  }
}

function decodeBase64(content: string, encoding: string): Buffer {
  if (encoding !== 'base64') throw new BoundaryInputError('github blob encoding is not base64');
  return Buffer.from(content.replaceAll('\n', ''), 'base64');
}

function binaryExtension(path: string): boolean {
  return BINARY_EXTENSIONS.has(posix.extname(path).slice(1).toLocaleLowerCase());
}

function binaryFile(path: string, content: Buffer): boolean {
  return binaryExtension(path) || content.includes(0);
}

type BlobFacts = { bytes: number; sha256: string; nul: boolean; privateCatalogueTile?: boolean; text?: string };

// A git blob sha names its bytes, so the facts read from one never change. Release checks of a mostly unchanged game
// tree reuse them instead of refetching every blob and spending the App's hourly GitHub budget (#2360).
export class BlobFactCache {
  readonly #entries = new Map<string, BlobFacts>();
  readonly #maxBytes: number;
  #bytes = 0;

  constructor(maxBytes = 64 * 1024 * 1024) {
    this.#maxBytes = maxBytes;
  }

  static #cost(facts: BlobFacts): number {
    return 256 + (facts.text?.length ?? 0) * 2;
  }

  get(key: string): BlobFacts | undefined {
    const facts = this.#entries.get(key);
    if (facts === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, facts);
    return facts;
  }

  set(key: string, facts: BlobFacts): void {
    const cost = BlobFactCache.#cost(facts);
    if (cost > this.#maxBytes) return;
    const previous = this.#entries.get(key);
    if (previous !== undefined) {
      this.#bytes -= BlobFactCache.#cost(previous);
      this.#entries.delete(key);
    }
    this.#entries.set(key, facts);
    this.#bytes += cost;
    for (const [oldest, value] of this.#entries) {
      if (this.#bytes <= this.#maxBytes) break;
      this.#entries.delete(oldest);
      this.#bytes -= BlobFactCache.#cost(value);
    }
  }
}

const sharedBlobFacts = new BlobFactCache();

async function fetchBlob(
  request: GitHubRequest,
  repository: Repository,
  sha: string,
  path: string,
  cache: BlobFactCache = sharedBlobFacts,
): Promise<BoundaryFile> {
  const inventory = posix.basename(path) === LIBRARY_INVENTORY_FILE;
  const key =
    `${repository.owner}/${repository.name}@${sha}:${inventory ? 'inventory' : 'ordinary'}`.toLocaleLowerCase();
  let facts = cache.get(key);
  if (facts === undefined) {
    const response = await request<Blob>('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
      ...repository,
      repo: repository.name,
      file_sha: sha,
    });
    const raw = decodeBase64(response.data.content, response.data.encoding);
    const nul = raw.includes(0);
    facts = {
      bytes: response.data.size,
      sha256: createHash('sha256').update(raw).digest('hex'),
      nul,
      ...(raw.includes(PRIVATE_CATALOGUE_TILE_MARKER) ? { privateCatalogueTile: true } : {}),
      ...(raw.byteLength <= (inventory ? MAX_LIBRARY_INVENTORY_BYTES : MAX_TEXT_BYTES) && !nul
        ? { text: raw.toString('utf8') }
        : {}),
    };
    cache.set(key, facts);
  }
  const binary = binaryExtension(path) || facts.nul;
  return {
    path,
    status: 'modified',
    bytes: facts.bytes,
    sha256: facts.sha256,
    binary,
    ...(facts.privateCatalogueTile ? { privateCatalogueTile: true } : {}),
    ...(facts.text !== undefined && !binary ? { content: facts.text } : {}),
  };
}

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

function lockfilePath(gamePath?: string): string {
  return gamePath === undefined ? 'assets.lock.json' : gameSourcePath(normalizeGamePath(gamePath), 'assets.lock.json');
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
): Promise<AssetsLock | null> {
  let response;
  try {
    response = await request<Content>('GET /repos/{owner}/{repo}/contents/{path}', {
      ...repository,
      repo: repository.name,
      path: lockfilePath(gamePath),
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

export async function buildDiffInput(options: {
  request: GitHubRequest;
  repository: Repository;
  prNumber: number;
  pull?: PullSnapshot;
  actor?: BoundaryActor;
  blocklist: ReadonlySet<string> | null;
  profileNames: string[];
  gamePath?: string;
  promotion?: boolean;
  changed?: PullFile[];
}): Promise<{ headSha: string; input: BoundaryInput }> {
  let pull = options.pull;
  let baseSha: string | undefined;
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
  const files = (
    await mapConcurrent(changed, 8, async (changedFile): Promise<BoundaryFile[]> => {
      const status = fileStatus(changedFile.status);
      const removed = (path: string): BoundaryFile => ({
        path,
        status: 'removed',
        bytes: 0,
        sha256: '',
        binary: false,
      });
      if (status === 'removed') {
        return [removed(changedFile.filename)];
      }
      const file: BoundaryFile = {
        ...(await fetchBlob(options.request, options.repository, changedFile.sha, changedFile.filename)),
        status,
      };
      if (status !== 'renamed') return [file];
      if (!changedFile.previous_filename) throw new BoundaryInputError('renamed file has no previous path');
      return [removed(changedFile.previous_filename), file];
    })
  ).flat();
  const lockfile = await readLockfile(options.request, options.repository, pull.headSha, options.gamePath);
  const inventoryText = await selectedInventory({ ...options, files, ref: pull.headSha });
  const selectedLockPath = lockfilePath(options.gamePath);
  const lockChanged = changed.some(
    (file) => file.filename === selectedLockPath || file.previous_filename === selectedLockPath,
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
    const fork = await mergeBase(options.request, options.repository, baseSha, pull.headSha);
    baseLockfile = await readLockfile(options.request, options.repository, fork, options.gamePath);
  }
  const pinnedSnapshot = await inspectPinnedFiles({
    request: options.request,
    repository: options.repository,
    ref: pull.headSha,
    gamePath: options.gamePath,
    files,
    baseLockfile,
    lockfile,
    verifyChangedModes: true,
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
      profileNames: options.profileNames,
      visibility: options.repository.visibility,
      mode: 'diff',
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
  const commit = await options.request<GitCommit>('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
    ...options.repository,
    repo: options.repository.name,
    commit_sha: options.sha,
  });
  const response = await options.request<Tree>('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', {
    ...options.repository,
    repo: options.repository.name,
    tree_sha: commit.data.tree.sha,
    recursive: '1',
  });
  if (response.data.truncated) throw new BoundaryInputError('github tree response is truncated');

  const blobs = response.data.tree.filter(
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
  const selectedLockPath = lockfilePath(options.gamePath);
  const lockFile = files.find(({ path }) => path === selectedLockPath);
  const inventoryFile = files.find(({ path }) => path === inventoryPath(options.gamePath));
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
  const selectedLockPath = lockfilePath(options.gamePath);
  const changedLocks = options.files.filter(({ path }) => gameRelative(path, undefined) === selectedLockPath);
  if (changedLocks.length > 1) throw new BoundaryInputError('duplicate assets.lock.json changes');
  const changedLock = changedLocks[0];
  const baseLockfile = await readLockfile(options.request, options.repository, options.baseSha, options.gamePath);
  const lockfile = changedLock ? parseLockfile(changedLock.content) : baseLockfile;
  const changedInventories = files.filter(
    ({ path }) => gameRelative(path, undefined) === inventoryPath(options.gamePath),
  );
  if (changedInventories.length > 1) throw new BoundaryInputError('duplicate asset inventory changes');
  const inventoryText = await selectedInventory({ ...options, files, ref: options.baseSha });
  const pinnedSnapshot = changedLock
    ? await inspectPinnedFiles({
        request: options.request,
        repository: options.repository,
        ref: options.baseSha,
        gamePath: options.gamePath,
        files,
        baseLockfile,
        lockfile,
      })
    : undefined;
  return baseInput({
    actor: options.actor,
    blocklist: options.blocklist,
    draft: false,
    files,
    lockfile,
    ...(inventoryText === undefined ? {} : { inventoryText }),
    ...(changedLock ? { baseLockfile } : {}),
    ...pinnedSnapshot,
    profileNames: options.profileNames,
    visibility: options.repository.visibility,
    mode: 'diff',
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
  const lockFile = files.find(({ path }) => path === 'assets.lock.json');
  const inventories = files.filter(({ path }) => gameRelative(path, undefined) === LIBRARY_INVENTORY_FILE);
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
