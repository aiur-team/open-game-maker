import { ROOT_GAME_PATH } from '@ogm/contracts';

import { GitHubRequestError } from '../github-request.js';
import type { GitHubRequest, Repository } from '../types.js';
import { verifiedLockfileMetadata } from './lockfile-metadata.js';
import { scopedLockfile } from './lockfile-scope.js';
import { dependencyLockPath, ogmMetadataPath } from './overlay.js';
import type { BoundaryInput } from './types.js';
import { provenPinnedArchive, RegistryUnavailableError, withVerifiedLockfile } from './vendored-pins.js';

/** What a change of the dependency lock is checked against: the lock at its base, and the npm registry. */
export async function withChangedLockfile(
  input: BoundaryInput,
  options: {
    request: GitHubRequest;
    repository: Repository;
    gamePath: string;
    changed: { filename: string; status: string }[];
    /** Undefined when the pull request has moved on since the check began. */
    baseSha: () => Promise<string | undefined>;
    registryFetch: typeof fetch | undefined;
  },
): Promise<BoundaryInput> {
  const { request, repository, gamePath, changed, registryFetch } = options;
  const lockPath = dependencyLockPath(input);
  const packagePath = ogmMetadataPath(input, 'package.json');
  const lock = changed.find((file) => file.filename === lockPath);
  if (lock?.status === 'added') return withVerifiedLockfile(input, registryFetch);
  if (lock?.status !== 'modified' || !changed.some((file) => file.filename === packagePath)) return input;
  const ref = await options.baseSha();
  if (ref === undefined) return input;
  const original = await request<{ content: string; encoding: string }>('GET /repos/{owner}/{repo}/contents/{path}', {
    ...repository,
    repo: repository.name,
    path: lockPath,
    ref,
  }).catch((error: unknown) => {
    if (error instanceof GitHubRequestError && error.status === 404) return undefined;
    throw error;
  });
  const head = input.files.find((file) => file.path === lockPath)?.content;
  const manifest = input.files.find((file) => file.path === packagePath)?.content;
  if (original?.data.encoding !== 'base64' || head === undefined || manifest === undefined) return input;
  const base = Buffer.from(original.data.content.replaceAll('\n', ''), 'base64').toString('utf8');
  const scoped = scopedLockfile(
    base,
    head,
    gamePath === ROOT_GAME_PATH ? '.' : gamePath,
    manifest,
    /* A shared repository has no overrides of its own packages, so none may change. */
    gamePath === ROOT_GAME_PATH ? input.pinnedArchives : undefined,
  );
  if (!scoped) return { ...input, scopedRootLockfile: scoped };
  const metadata = await verifiedLockfileMetadata(base, head, registryFetch, provenPinnedArchive(input));
  if (metadata.unavailable) throw new RegistryUnavailableError();
  return {
    ...input,
    scopedRootLockfile: metadata.complete,
    verifiedLockfileIntegrities: metadata.integrities,
    lockfilePackagesOverLimit: metadata.packagesOverLimit,
    publicLockfileEmailMatches: metadata.emailMatches,
  };
}
