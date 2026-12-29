import { Readable } from 'node:stream';

import { ROOT_GAME_PATH, type SourceManifest, type SourceOriginals } from '@ogm/contracts';
import { Parser } from 'tar';

import { decodeBase64 } from '../boundary/blob-input.js';
import { mainHead } from '../boundary/inputs.js';
import { detectOverlay, ogmMetadataPath } from '../boundary/overlay.js';
import { mapConcurrent } from '../concurrency.js';
import { readGameFolder, type FolderEntry } from '../ops/game-folder.js';
import { gitBlobSha } from '../ops/git-data.js';
import type { GameRepository, GitHubRequest } from '../types.js';
import { originalsWithheld } from './withheld.js';

/** The files of one source are held in memory while they are checked. */
const MAX_SOURCE_BYTES = 256 * 1024 * 1024;
/** Up to this many files are read by id. A shared repository's archive holds every other game too. */
const MAX_SINGLE_READS = 100;
const ARCHIVE_TIMEOUT_MS = 180_000;

export class SourceTooLargeError extends Error {}

type Blob = FolderEntry & { size: number };
type Target = { request: GitHubRequest; repository: GameRepository };

async function readBlob({ request, repository }: Target, sha: string): Promise<Buffer> {
  const blob = await request<{ content: string; encoding: string }>('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
    owner: repository.owner,
    repo: repository.name,
    file_sha: sha,
  });
  return decodeBase64(blob.data.content, blob.data.encoding);
}

/** Adds the files of `wanted` that one archive of the whole repository holds with exactly the bytes of the tree. */
async function readArchive(
  { request, repository }: Target,
  commit: string,
  wanted: Blob[],
  contents: Map<string, Buffer>,
): Promise<void> {
  const signal = AbortSignal.timeout(ARCHIVE_TIMEOUT_MS);
  const response = await request<ReadableStream>('GET /repos/{owner}/{repo}/tarball/{ref}', {
    owner: repository.owner,
    repo: repository.name,
    ref: commit,
    request: { parseSuccessResponseBody: false, signal },
  });
  const prefix = repository.path === ROOT_GAME_PATH ? '' : `${repository.path}/`;
  const byPath = new Map(wanted.map((entry) => [prefix + entry.path, entry]));
  const inRepository = (path: string) => path.slice(path.indexOf('/') + 1);
  const parser = new Parser({
    filter: (path, entry) => 'type' in entry && entry.type === 'File' && byPath.has(inRepository(path)),
    onReadEntry: (entry) => {
      const { sha, size } = byPath.get(inRepository(entry.path))!;
      if (entry.size !== size) return void entry.resume();
      const chunks: Buffer[] = [];
      entry.on('data', (chunk) => chunks.push(chunk));
      entry.on('end', () => {
        const bytes = Buffer.concat(chunks);
        if (gitBlobSha(bytes) === sha) contents.set(sha, bytes);
      });
    },
  });
  await new Promise<void>((resolve, reject) => {
    const body = Readable.fromWeb(response.data as Parameters<typeof Readable.fromWeb>[0], { signal });
    parser.on('end', () => resolve());
    parser.on('error', reject);
    body.on('error', reject);
    body.on('data', (chunk: Buffer) => {
      if (parser.write(chunk)) return;
      body.pause();
      parser.once('drain', () => body.resume());
    });
    body.on('end', () => parser.end());
  });
}

/** The game's files on main, and which of them stay here. Nothing in it names the repository. */
export async function gameSource(
  { request, repository }: Target,
  gameId: string,
  originals: SourceOriginals,
): Promise<{ manifest: SourceManifest; contents: Map<string, Buffer> }> {
  const target = { request, repository };
  const commit = await mainHead(request, repository);
  const { entries, truncated } = await readGameFolder({ request, repository, sha: commit, gamePath: repository.path });
  if (truncated) throw new SourceTooLargeError('the repository has too many files');
  /* A submodule is another repository. */
  const files = entries.filter((entry): entry is Blob => entry.type === 'blob' && entry.size !== undefined);

  const contents = new Map<string, Buffer>();
  let withheld: ReturnType<typeof originalsWithheld> = () => false;
  if (originals === 'free') {
    const ogmDir = detectOverlay(entries, repository.path);
    const lockPath = ogmMetadataPath({ gamePath: ROOT_GAME_PATH, ogmDir }, 'assets.lock.json');
    const lock = files.find(({ path }) => path === lockPath);
    if (lock) contents.set(lock.sha, await readBlob(target, lock.sha));
    withheld = originalsWithheld({
      lock: lock && contents.get(lock.sha)?.toString('utf8'),
      gamePath: repository.path,
      ogmDir,
    });
  }

  const kept = new Set(files.filter((file) => withheld(file)).map(({ path }) => path));
  const wanted = files.filter(({ path, sha }) => !kept.has(path) && !contents.has(sha));
  if (files.reduce((total, { path, size }) => total + (kept.has(path) ? 0 : size), 0) > MAX_SOURCE_BYTES)
    throw new SourceTooLargeError(`the source is larger than ${MAX_SOURCE_BYTES / 1024 / 1024} MiB`);
  if (wanted.length > MAX_SINGLE_READS) await readArchive(target, commit, wanted, contents);
  const left = [...new Set(wanted.map(({ sha }) => sha))].filter((sha) => !contents.has(sha));
  await mapConcurrent(left, 8, async (sha) => contents.set(sha, await readBlob(target, sha)));

  for (const file of files)
    if (!kept.has(file.path) && withheld({ ...file, bytes: contents.get(file.sha)! })) kept.add(file.path);
  const manifest: SourceManifest = {
    gameId,
    slug: repository.slug,
    commit,
    files: files.map(({ path, sha, mode, size }) => ({
      ...{ path, sha, mode, size },
      ...(kept.has(path) ? { withheld: true as const } : {}),
    })),
  };
  /* The same bytes may sit at a free path and at a withheld one; then they do not leave at all. */
  const keptBytes = new Set(files.filter(({ path }) => kept.has(path)).map(({ sha }) => sha));
  for (const sha of keptBytes) contents.delete(sha);
  for (const file of manifest.files) if (keptBytes.has(file.sha)) file.withheld = true;
  return { manifest, contents };
}
