import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import type { BlobStore } from '@ogm/blob-store';
import {
  AssetsLockSchema,
  parseScenery,
  ROOT_GAME_PATH,
  SceneIdSchema,
  sceneSavePaths,
  SceneSettingsFile,
  SceneRevisionSchema,
  type AssetsLock,
  type SceneHead,
  type SceneRevision,
  type Scenery,
} from '@ogm/contracts';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { migrateScene, sha256Canonical } from '@ogm/design-log';
import type { Context } from 'hono';

import type { ApiBindings } from '../app/types.js';
import { libraryOriginal, requireOriginal } from '../asset-originals/policy.js';

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const runFile = promisify(execFile);

async function branchObject(root: string, ref: string): Promise<string> {
  const result = await runFile('git', ['-C', root, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
    timeout: 5_000,
  });
  const sha = result.stdout.trim();
  if (!/^[a-f0-9]{40,64}$/u.test(sha)) throw new Error('invalid branch');
  return sha;
}

export async function resolveSceneryCommit(checkout: string, gamePath: string, ref: string): Promise<string> {
  return branchObject(await gitGameRoot(checkout, gamePath), ref);
}

async function gitGameRoot(checkout: string, gamePath: string): Promise<string> {
  const base = await realpath(checkout);
  const top = (await runFile('git', ['-C', base, 'rev-parse', '--show-toplevel'], { timeout: 5_000 })).stdout.trim();
  if ((await realpath(top)) !== base) throw new Error('checkout is not a repository root');
  return contained(base, gamePath);
}

async function branchFile(root: string, sha: string, path: string): Promise<Buffer> {
  if (isAbsolute(path) || path.split('/').some((part) => part === '..' || part === '.'))
    throw new Error('invalid path');
  const prefix = (await runFile('git', ['-C', root, 'rev-parse', '--show-prefix'], { timeout: 5_000 })).stdout.trim();
  const result = await runFile('git', ['-C', root, 'show', `${sha}:${prefix}${path}`], {
    timeout: 5_000,
    maxBuffer: MAX_FILE_BYTES,
    encoding: 'buffer',
  });
  return result.stdout;
}

async function metadataFolderAt(root: string, sha: string): Promise<string> {
  const args = ['-C', root, 'ls-tree', '--name-only', sha, '--', 'ogm/gm.manifest.json'];
  return (await runFile('git', args, { timeout: 5_000 })).stdout.trim() ? 'ogm/' : '';
}

/** When the scene was last changed. No date when `git` is too slow to say: the file's own is the checkout's. */
async function sceneUpdatedAt(root: string, path: string): Promise<string | undefined> {
  const modified = (await stat(path)).mtime.toISOString();
  try {
    const args = ['-C', root];
    const status = await runFile('git', [...args, 'status', '--porcelain', '--', 'scenery.json'], { timeout: 5_000 });
    if (status.stdout.trim()) return modified;
    const log = await runFile('git', [...args, 'log', '-1', '--format=%cI', '--', 'scenery.json'], { timeout: 5_000 });
    const timestamp = Date.parse(log.stdout.trim());
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : modified;
  } catch (error) {
    return (error as { killed?: boolean }).killed ? undefined : modified;
  }
}

function inside(root: string, path: string): boolean {
  const part = relative(root, path);
  return part === '' || (!part.startsWith('..') && !isAbsolute(part));
}

export async function contained(root: string, path: string): Promise<string> {
  const base = await realpath(root);
  const target = await realpath(resolve(base, path));
  if (!inside(base, target)) throw new Error('file outside allowed directory');
  return target;
}

/** Read only the registered game's lock and scenery, never arbitrary checkout paths. */
export async function readGameLock(
  checkout: string,
  gamePath: string,
): Promise<{ root: string; metadata: string; lock: AssetsLock }> {
  const root = await contained(checkout, gamePath);
  /* The lock of an imported game names its files from the repository's root all the same. */
  const metadata = await metadataRoot(checkout, gamePath);
  const lockFile = await contained(metadata, 'assets.lock.json');
  const lock = AssetsLockSchema.parse(JSON.parse(await readFile(lockFile, 'utf8')));
  return { root, metadata, lock };
}

export async function readScenerySource(
  checkout: string,
  gamePath: string,
  includeUpdatedAt = true,
  ref?: string,
): Promise<{ root: string; lock: AssetsLock; scene: Scenery; updatedAt?: string; commit?: string }> {
  if (ref) {
    const root = await gitGameRoot(checkout, gamePath);
    const commit = await branchObject(root, ref);
    const folder = gamePath === ROOT_GAME_PATH ? await metadataFolderAt(root, commit) : '';
    const lock = AssetsLockSchema.parse(
      JSON.parse((await branchFile(root, commit, `${folder}assets.lock.json`)).toString('utf8')),
    );
    let sceneFile: Buffer | undefined;
    try {
      sceneFile = await branchFile(root, commit, `${folder}scenery.json`);
    } catch (error) {
      const stderr = (error as { stderr?: Buffer | string }).stderr;
      if (!stderr || !String(stderr).includes('does not exist in')) throw error;
      sceneFile = undefined;
    }
    const data: unknown = sceneFile
      ? JSON.parse(sceneFile.toString('utf8'))
      : {
          version: 1,
          items: [],
          terrain: [],
          lighting: 'warm-forest',
          camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
        };
    return { root, lock, scene: parseScenery(data, lock.assets), commit };
  }
  const { root, metadata, lock } = await readGameLock(checkout, gamePath);
  let data: unknown;
  let updatedAt: string | undefined;
  try {
    const path = await contained(metadata, 'scenery.json');
    data = JSON.parse(await readFile(path, 'utf8'));
    if (includeUpdatedAt) updatedAt = await sceneUpdatedAt(metadata, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    data = {
      version: 1,
      items: [],
      terrain: [],
      lighting: 'warm-forest',
      camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
    };
  }
  return { root, lock, scene: parseScenery(data, lock.assets), ...(updatedAt ? { updatedAt } : {}) };
}

export type SceneSummary = {
  id: string;
  rev: number;
  /** Who wrote the head revision. */
  author: string;
  updatedAt: string;
  /** The ticket whose agent wrote revision 1; absent when a creator started the scene. */
  ticket?: string;
  /** Each agent ticket that wrote a revision, with the latest revision it wrote: what its review card opens. */
  agents: Record<string, number>;
  /** Content identity for a repository head, used by runtime enumeration. */
  hash?: string;
};
/** A scene that only the repository has yet. */
export type CommittedScene = SceneSummary & { settings?: SceneSettingsFile };

/** A scene's list entry from its committed log (revisions 1..rev in order). */
export function sceneSummary(id: string, log: readonly SceneRevision[]): SceneSummary {
  const last = log.at(-1)!;
  const agents: Record<string, number> = {};
  for (const revision of log) {
    if (revision.author.startsWith('agent:')) agents[revision.author.slice('agent:'.length)] = revision.rev;
  }
  const first = log[0]!.author;
  return {
    id,
    rev: last.rev,
    author: last.author,
    updatedAt: last.createdAt,
    ...(first.startsWith('agent:') ? { ticket: first.slice('agent:'.length) } : {}),
    agents,
  };
}
export type SceneFiles = { head: SceneHead; log: SceneRevision[]; settings?: SceneSettingsFile };

async function readSettingsIn(dir: string, id: string): Promise<string | undefined> {
  const path = join(dir, '..', sceneSavePaths(id).settings);
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  return readFile(await contained(dir, path), 'utf8');
}

/** The committed files of one scene; undefined for another game's scene and one nobody has saved. */
export async function parseSceneFiles(
  id: string,
  read: { head: () => Promise<string>; log: () => Promise<string>; settings: () => Promise<string | undefined> },
  game?: string | ReadonlySet<string>,
): Promise<SceneFiles | undefined> {
  const head = JSON.parse(await read.head()) as { rev?: unknown; doc?: unknown };
  const rev = head.rev;
  if (rev === 0) return undefined;
  if (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 1) throw new Error('invalid scene revision');
  const doc = migrateScene(head.doc).doc;
  if (typeof game === 'string' ? doc.game !== game : game !== undefined && !game.has(doc.game)) return undefined;
  if (doc.scene !== id) throw new Error('scene document does not match its filename');
  const lines = (await read.log())
    .split('\n')
    .filter((line) => line.trim())
    .slice(0, rev);
  const log = lines.map((line) => SceneRevisionSchema.parse(JSON.parse(line)));
  if (log.length !== rev || log.some((revision, index) => revision.rev !== index + 1))
    throw new Error('incomplete scene revision history');
  const settings = await read.settings();
  return {
    head: { rev, doc },
    log,
    ...(settings === undefined ? {} : { settings: SceneSettingsFile.parse(JSON.parse(settings)) }),
  };
}

/** One scene's committed head and log, read the way `gm scene pull` reads them; undefined when pull would refuse it. */
async function readSceneIn(
  dir: string,
  id: string,
  game?: string | ReadonlySet<string>,
  strict = false,
): Promise<SceneFiles | undefined> {
  if (!SceneIdSchema.safeParse(id).success) return undefined;
  const text = async (name: string) => readFile(await contained(dir, name), 'utf8');
  try {
    return await parseSceneFiles(
      id,
      {
        head: () => text(`${id}.scene.json`),
        log: () => text(`${id}.revs.jsonl`),
        settings: () => readSettingsIn(dir, id),
      },
      game,
    );
  } catch (error) {
    if (strict) throw error;
    return undefined;
  }
}

/** An imported game keeps them in `ogm/`, with the other files we add to it. */
async function metadataRoot(checkout: string, gamePath: string): Promise<string> {
  const root = await contained(checkout, gamePath);
  return (gamePath === ROOT_GAME_PATH && overlayDirectory(root)) || root;
}

async function scenesDir(checkout: string, gamePath: string): Promise<string | undefined> {
  const root = await metadataRoot(checkout, gamePath);
  try {
    await lstat(join(root, 'scenes'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  // Resolve separately so a dangling or escaping symlink is unavailable, not an absent directory.
  return contained(root, 'scenes');
}

/** A scene document committed in the game's checkout (`scenes/<scene>.scene.json` and its log), if `gm scene pull` would accept it. */
export async function readSceneFiles(
  checkout: string,
  gamePath: string,
  id: string,
  options: { gameSlugs?: ReadonlySet<string>; strict?: boolean } = {},
): Promise<SceneFiles | undefined> {
  const dir = await scenesDir(checkout, gamePath);
  if (!dir || (options.strict && !(await sceneFilesExist(checkout, gamePath, id)))) return undefined;
  return readSceneIn(dir, id, options.gameSlugs, options.strict);
}

/** Reserve even invalid or incomplete repository scenes; creating over one would hide its history. */
export async function sceneFilesExist(checkout: string, gamePath: string, id: string): Promise<boolean> {
  if (!SceneIdSchema.safeParse(id).success) throw new Error('invalid scene id');
  const root = await metadataRoot(checkout, gamePath);
  try {
    await lstat(join(root, 'scenes'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  // A dangling or escaping symlink is unavailable, not an empty scene directory.
  const dir = await contained(root, 'scenes');
  for (const suffix of ['scene.json', 'revs.jsonl']) {
    try {
      await lstat(join(dir, `${id}.${suffix}`));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return false;
}

/**
 * The game's scene documents (`scenes/<scene>.scene.json` heads, #1207), each with who wrote its head revision. Each is
 * read the way `gm scene pull` reads it: the head holds a valid document for that scene, and its log holds revisions
 * 1..rev in order (lines after `rev` never committed). Invalid scenes are left out unless strict validation is enabled.
 */
export async function listSceneDocs(
  checkout: string,
  gamePath: string,
  game?: string | ReadonlySet<string>,
  exclude: ReadonlySet<string> = new Set(),
  withHash = false,
  strict = false,
): Promise<CommittedScene[]> {
  const dir = await scenesDir(checkout, gamePath);
  if (!dir) return [];
  const scenes: CommittedScene[] = [];
  for (const name of (await readdir(dir)).sort()) {
    if (!name.endsWith('.scene.json')) continue;
    const id = name.slice(0, -'.scene.json'.length);
    if (exclude.has(id)) continue;
    const files = await readSceneIn(dir, id, game, strict);
    if (!files) continue;
    const { settings } = files;
    const summary = { ...sceneSummary(id, files.log), ...(settings && { settings }) };
    scenes.push(withHash ? { ...summary, hash: sha256Canonical(files.head.doc) } : summary);
  }
  return scenes;
}

/** Resolve a lock-owned file, enforcing the recorded hash and directory boundary. */
export async function readSceneryFile(options: {
  root: string;
  lock: AssetsLock;
  assetId: string;
  path: string;
  assetsRoot?: string;
  blobStore: BlobStore;
  commit?: string;
}): Promise<Uint8Array> {
  const entry = options.lock.assets.find((candidate) => candidate.id === options.assetId);
  if (!entry) throw new Error('asset not locked');
  const file = [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])].find(
    (candidate) => candidate.path === options.path,
  );
  if (!file) throw new Error('file not locked');
  let bytes: Uint8Array;
  if (entry.source === 'blob') {
    const opened = await options.blobStore.open(`sha256:${file.sha256}`);
    if (!opened || opened.ref.bytes > MAX_FILE_BYTES) throw new Error('locked file unavailable');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of opened.stream) {
      const part = Buffer.from(chunk as Uint8Array);
      size += part.length;
      if (size > MAX_FILE_BYTES) throw new Error('locked file too large');
      chunks.push(part);
    }
    bytes = Buffer.concat(chunks);
  } else {
    let root = options.root;
    if (entry.source === 'library') {
      if (!options.assetsRoot) throw new Error('asset library unavailable');
      const match = /^t[12]:([^/]+)\/.*@([^@]+)$/.exec(entry.id);
      if (!match) throw new Error('invalid library asset');
      const slug = match[1]!;
      const version = match[2]!;
      const collectionId = entry.id.replace(/\/.*@/, '@');
      const index = await readPublishedCards(options.assetsRoot, { ids: [collectionId] });
      const collection = index?.collections[collectionId];
      const manifest = collection?.collection_info?.pack_manifest?.replace(/^assets-local\//, '');
      const candidates = [
        ...(manifest ? [join(options.assetsRoot, dirname(manifest), version, 'extracted')] : []),
        join(options.assetsRoot, 'packs', slug, version, 'extracted'),
        join(options.assetsRoot, 'inspiration', slug, version, 'extracted'),
      ];
      let found: string | undefined;
      for (const candidate of candidates) {
        try {
          found = await contained(options.assetsRoot, candidate);
          break;
        } catch {
          /* Try the next library location. */
        }
      }
      if (!found) throw new Error('asset library unavailable');
      root = found;
    }
    if (options.commit && entry.source !== 'library') bytes = await branchFile(root, options.commit, file.path);
    else {
      const path = await contained(root, file.path);
      if ((await stat(path)).size > MAX_FILE_BYTES) throw new Error('locked file too large');
      bytes = await readFile(path);
    }
    if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('locked file too large');
  }
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error('locked file hash mismatch');
  return bytes;
}

/**
 * What the library says today of a file in a game's lock. The lock is a file its makers can edit, so it alone never
 * makes a library asset free to pass on. A library file that the named asset does not have, or whose asset the library
 * does not know, is closed: it could be any file of the pack.
 */
async function lockedOriginal(
  assetsRoot: string | undefined,
  { id, rights, source }: AssetsLock['assets'][number],
  path: string,
) {
  const index = assetsRoot ? await readPublishedCards(assetsRoot, { ids: [id] }) : undefined;
  const card = index?.cards.find((candidate) => candidate.id === id);
  if (source === 'library' && !card?.source?.files.some((file) => file.path === path))
    return { redistribution: undefined, statuses: ['quarantined'] };
  if (!card) return { redistribution: id.startsWith('t3:') ? rights.redistribution : undefined };
  const library = libraryOriginal(card, index!.collections);
  return rights.redistribution === 'free' ? library : { ...library, redistribution: rights.redistribution };
}

/** Asked before a file named by a game's lock leaves through the editor's scenery route. */
export async function requireLockedOriginal(
  c: Context<ApiBindings>,
  assetsRoot: string | undefined,
  entry: AssetsLock['assets'][number],
  path: string,
): Promise<void> {
  requireOriginal(c, await lockedOriginal(assetsRoot, entry, path), true);
}
