import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { normalizeImportUrl } from '@ogm/contracts';
import { z } from 'zod';

import { CommandError } from '../command.js';
import { githubCredentialHelper, gitTransportEnvironment, type Environment } from './checkout.js';
import { isImportMetadataPath, MAX_METADATA_FILES, type SourceSnapshot } from './plan-recipe.js';

export { inferRecipe, type InferredRecipe, type RecipeSignals, type SourceSnapshot } from './plan-recipe.js';

type SourceIdentity = SourceSnapshot['source'];
const execute = promisify(execFile);
const sha = z.string().regex(/^[a-f0-9]{40}$/u);
const objectIdentity = z.object({ sha });
const repoMetadata = z.object({ id: z.number().int().positive(), full_name: z.string() });
const commitMetadata = objectIdentity.extend({ tree: objectIdentity });
const comparison = z.object({ merge_base_commit: objectIdentity, status: z.enum(['ahead', 'identical']) });
const treeEntry = objectIdentity.extend({
  path: z.string().min(1).max(500),
  type: z.enum(['tree', 'blob', 'commit']),
  mode: z.string(),
  size: z.number().int().nonnegative().optional(),
});
const treeMetadata = objectIdentity.extend({ truncated: z.boolean(), tree: z.array(treeEntry) });
const blobMetadata = objectIdentity.extend({ encoding: z.literal('base64'), content: z.string() });
type TreeEntry = z.infer<typeof treeEntry>;

const maxBlobBytes = 1024 * 1024;
const maxTreeEntries = 20_000;
const maxPointerCandidates = 120;
const batchSize = 6;

const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

export function isImportEvidencePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 500 &&
    !/^[a-z]:|\\/iu.test(path) &&
    !Array.from(path).some((character) => {
      const code = character.codePointAt(0)!;
      return code < 32 || code === 127;
    }) &&
    path.split('/').every((part) => part && !['.', '..', '.git'].includes(part.toLowerCase()))
  );
}

function regularFile(entry: TreeEntry): entry is TreeEntry & { size: number } {
  return entry.type === 'blob' && ['100644', '100755'].includes(entry.mode) && entry.size !== undefined;
}

function createGitHubReads(env: Environment) {
  const credentials = { ...gitTransportEnvironment(env), GH_PROMPT_DISABLED: '1' };
  return {
    async get(endpoint: string): Promise<unknown> {
      try {
        const { stdout } = await execute('gh', ['api', '--hostname', 'github.com', '--method', 'GET', endpoint], {
          env: credentials,
          timeout: 30_000,
          maxBuffer: 10 * maxBlobBytes,
        });
        return JSON.parse(stdout) as unknown;
      } catch {
        throw new CommandError('cannot read source evidence from GitHub');
      }
    },
    async refs(repository: string, includePinned: boolean): Promise<string> {
      try {
        const { stdout } = await execute(
          'git',
          [
            '-C',
            '/',
            ...githubCredentialHelper,
            'ls-remote',
            '--exit-code',
            `https://github.com/${repository}.git`,
            'HEAD',
            ...(includePinned ? ['refs/heads/*', 'refs/tags/*'] : []),
          ],
          {
            env: {
              ...credentials,
              GIT_CONFIG_NOSYSTEM: '1',
              GIT_CONFIG_GLOBAL: '/dev/null',
              GIT_ALLOW_PROTOCOL: 'https',
            },
            timeout: 30_000,
            maxBuffer: maxBlobBytes,
          },
        );
        return stdout;
      } catch {
        throw new CommandError('cannot read advertised source references');
      }
    },
  };
}

type GitHubReads = ReturnType<typeof createGitHubReads>;

async function advertisedRevision(reads: GitHubReads, repository: string, pinned?: string): Promise<string> {
  const refs = (await reads.refs(repository, Boolean(pinned)))
    .trim()
    .split('\n')
    .map((line) => line.split('\t'));
  const head = sha.safeParse(refs.find(([, ref]) => ref === 'HEAD')?.[0]);
  if (!head.success) throw new CommandError('source repository has no advertised HEAD');
  if (!pinned || refs.some(([revision]) => revision === pinned)) return pinned ?? head.data;

  // An earlier default-branch pin remains usable when HEAD advances without losing that commit.
  const result = comparison.safeParse(
    await reads.get(`repos/${repository}/compare/${pinned}...${head.data}?per_page=1`),
  );
  if (!result.success || result.data.merge_base_commit.sha !== pinned)
    throw new CommandError('source revision is not on an advertised reference');
  return pinned;
}

function readObjectBlob(reads: GitHubReads, endpoint: string) {
  const cache = new Map<string, Promise<Buffer>>();
  return (entry: TreeEntry): Promise<Buffer> => {
    if (!regularFile(entry) || entry.size > maxBlobBytes)
      throw new CommandError('source evidence is not a bounded regular Git blob');
    const existing = cache.get(entry.sha);
    if (existing) return existing;
    const read = reads.get(`${endpoint}/git/blobs/${entry.sha}`).then((value) => {
      const blob = blobMetadata.safeParse(value);
      if (!blob.success || blob.data.sha !== entry.sha)
        throw new CommandError('GitHub returned unexpected blob metadata');
      const bytes = Buffer.from(blob.data.content, 'base64');
      const actual = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
      if (bytes.length !== entry.size || entry.sha !== actual)
        throw new CommandError('GitHub blob integrity check failed');
      return bytes;
    });
    cache.set(entry.sha, read);
    return read;
  };
}

async function readBlobs(entries: TreeEntry[], readBlob: (entry: TreeEntry) => Promise<Buffer>) {
  const blobs: [string, Buffer][] = [];
  for (let i = 0; i < entries.length; i += batchSize) {
    blobs.push(
      ...(await Promise.all(
        entries
          .slice(i, i + batchSize)
          .map(async (entry): Promise<[string, Buffer]> => [entry.path, await readBlob(entry)]),
      )),
    );
  }
  return blobs;
}

function unsupportedTree(entries: TreeEntry[]): boolean {
  const seen = new Set<string>();
  for (const entry of entries) {
    const path = entry.path.toLowerCase();
    if (
      !isImportEvidencePath(path) ||
      seen.has(path) ||
      path.endsWith('/.gitmodules') ||
      path === '.gitmodules' ||
      (entry.type !== 'tree' && !regularFile(entry))
    )
      return true;
    seen.add(path);
  }
  return false;
}

function unsafeBlob(path: string, bytes: Buffer): boolean {
  const text = bytes.toString('utf8');
  if (/^version https:\/\/(?:git-lfs|hawser)\.github\.com\/spec\/v1\r?\n/u.test(text)) return true;
  return (
    path.split('/').at(-1) === '.gitattributes' &&
    text.split('\n').some((line) => !line.trimStart().startsWith('#') && /(?:^|\s)[!-]?filter(?:[=\s]|$)/u.test(line))
  );
}

async function inspectTree(reads: GitHubReads, endpoint: string, source: SourceIdentity): Promise<SourceSnapshot> {
  const commit = commitMetadata.parse(await reads.get(`${endpoint}/git/commits/${source.revision}`));
  if (commit.sha !== source.revision) throw new CommandError('GitHub returned a different source revision');
  const tree = treeMetadata.parse(await reads.get(`${endpoint}/git/trees/${commit.tree.sha}?recursive=1`));
  if (tree.sha !== commit.tree.sha) throw new CommandError('GitHub returned a different source tree');
  const treeDigest = digest(`ogm-import-source-tree-v1\0${tree.sha}`);
  const unsupported: SourceSnapshot = {
    source,
    treeDigest,
    unsupported: true,
    files: {},
    evidenceDigests: {},
    async evidence() {
      return {};
    },
  };
  if (tree.truncated || tree.tree.length > maxTreeEntries || unsupportedTree(tree.tree)) return unsupported;

  const tracked = new Map(tree.tree.filter(regularFile).map((entry) => [entry.path, entry]));
  const inspect = [...tracked.values()].filter((entry) => isImportMetadataPath(entry.path));
  const attributes = [...tracked.values()].filter(({ path }) => path.split('/').at(-1) === '.gitattributes');
  const potentialLfs = [
    ...new Map(
      [...tracked.values()].filter(({ size }) => size >= 100 && size < 1024).map((entry) => [entry.sha, entry]),
    ).values(),
  ];
  if (
    inspect.length + attributes.length > MAX_METADATA_FILES ||
    potentialLfs.length > maxPointerCandidates ||
    [...inspect, ...attributes].some(({ size }) => size > maxBlobBytes)
  ) {
    return unsupported;
  }
  const readBlob = readObjectBlob(reads, endpoint);
  const metadata = await readBlobs(inspect, readBlob);
  const safetyFiles = await readBlobs([...attributes, ...potentialLfs], readBlob);
  return {
    source,
    treeDigest,
    unsupported: [...metadata, ...safetyFiles].some(([path, bytes]) => unsafeBlob(path, bytes)),
    files: Object.fromEntries(metadata.map(([path, bytes]) => [path, bytes.toString('utf8')])),
    evidenceDigests: Object.fromEntries(metadata.map(([path, bytes]) => [path, digest(bytes)])),
    async evidence(paths) {
      if (paths.length > MAX_METADATA_FILES) throw new CommandError('too many source evidence paths');
      const entries = paths
        .map((path) => tracked.get(path))
        .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined && entry.size <= maxBlobBytes);
      return Object.fromEntries((await readBlobs(entries, readBlob)).map(([path, bytes]) => [path, digest(bytes)]));
    },
  };
}

/** Read a bounded, pinned source tree without making a clone or executing repository code. */
export async function inspectSource(
  upstreamUrl: string,
  env: Environment,
  expected?: SourceIdentity,
): Promise<SourceSnapshot> {
  const [, owner, name, , explicit] = new URL(normalizeImportUrl(upstreamUrl)).pathname.split('/');
  const repository = `${owner}/${name}`;
  if (expected && (expected.repository !== repository || (explicit && explicit !== expected.revision)))
    throw new CommandError('source identity does not match the saved import');
  const endpoint = `repos/${repository}`;
  const reads = createGitHubReads(env);
  const info = repoMetadata.parse(await reads.get(endpoint));
  if (info.full_name.toLowerCase() !== repository || (expected && expected.id !== info.id))
    throw new CommandError('GitHub repository identity does not match the source URL');
  const revision = await advertisedRevision(reads, repository, expected?.revision ?? explicit);
  return inspectTree(reads, endpoint, { repository, id: info.id, revision });
}
