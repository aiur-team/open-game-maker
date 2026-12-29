import { createHash } from 'node:crypto';
import { posix } from 'node:path';

import { LIBRARY_INVENTORY_FILE, MAX_LIBRARY_INVENTORY_BYTES } from '@ogm/asset-cards';
import { PRIVATE_CATALOGUE_TILE_MARKER } from '@ogm/contracts';
import type { GitHubRequest, Repository } from '../types.js';
import { BoundaryInputError } from './input-error.js';
import type { BoundaryFile } from './types.js';

type Blob = { content: string; encoding: string; size: number };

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

export function decodeBase64(content: string, encoding: string): Buffer {
  if (encoding !== 'base64') throw new BoundaryInputError('github blob encoding is not base64');
  return Buffer.from(content.replaceAll('\n', ''), 'base64');
}

export function binaryExtension(path: string): boolean {
  return BINARY_EXTENSIONS.has(posix.extname(path).slice(1).toLocaleLowerCase());
}

/** Whether these bytes at this path count as a binary file. */
export function binaryFile(path: string, content: Buffer): boolean {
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

export async function fetchBlob(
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
