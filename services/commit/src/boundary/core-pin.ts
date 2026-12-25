import { ROOT_GAME_PATH } from '@ogm/contracts';
import {
  CORE_PIN_PATH,
  corePinProblem,
  isCorePinPath,
  readCorePinRecord,
} from '@ogm/game-repo-template/core-pin-record';

import { mapConcurrent } from '../concurrency.js';
import type { GitHubRequest, Repository } from '../types.js';
import { fetchBlob } from './blob-input.js';
import { verifiedLockfileMetadata } from './lockfile-metadata.js';
import { dependencyLockPath, ogmMetadataPath, type TreeEntry } from './overlay.js';
import type { BoundaryFile, BoundaryInput, BoundaryRule } from './types.js';

type Layout = Pick<BoundaryInput, 'gamePath' | 'ogmDir'>;

/** The host evidence a standalone game's vendored core and dependency lock are checked against. */
export type CoreEvidence = { corePins?: string | undefined; registryFetch?: typeof fetch | undefined };

export class RegistryUnavailableError extends Error {
  constructor() {
    super('npm registry unavailable for lockfile verification');
    this.name = 'RegistryUnavailableError';
  }
}

/** Only a standalone game vendors core, beside its package.json. An instance keeps it outside every game folder. */
function pinPath(layout: Layout, path: string): string | undefined {
  if (layout.gamePath !== ROOT_GAME_PATH) return undefined;
  const prefix = layout.ogmDir ? `${layout.ogmDir}/` : '';
  const relative = path.slice(prefix.length);
  return path.startsWith(prefix) && isCorePinPath(relative) ? relative : undefined;
}

/** A diff names only changed files, so a change to any part of the vendored core reads all of it from the head. */
export async function changedCoreFiles(
  options: Layout & {
    request: GitHubRequest;
    repository: Repository;
    tree: TreeEntry[] | undefined;
    changed: { filename: string; previous_filename?: string }[];
  },
): Promise<{ coreFiles?: BoundaryFile[] }> {
  const inPin = (path: string | undefined) => path !== undefined && pinPath(options, path) !== undefined;
  const touched = options.changed.some((file) => inPin(file.filename) || inPin(file.previous_filename));
  if (!options.tree || !touched) return {};
  const entries = options.tree.filter(({ type, path }) => type === 'blob' && inPin(path));
  return {
    coreFiles: await mapConcurrent(entries, 4, async ({ path, sha, mode }): Promise<BoundaryFile> => ({
      ...(await fetchBlob(options.request, options.repository, sha!, path!)),
      ...(mode === undefined ? {} : { mode }),
    })),
  };
}

/** Compare the whole vendored core with this host's own build of the pinned commit. */
export function withVerifiedCore(input: BoundaryInput, corePins: string | undefined): BoundaryInput {
  const files = (input.mode === 'tree' ? input.files : (input.coreFiles ?? [])).flatMap((file) => {
    const path = pinPath(input, file.path);
    return path === undefined ? [] : [{ ...file, path, repositoryPath: file.path }];
  });
  if (files.length === 0) return input;
  const pin = files.find(({ path }) => path === CORE_PIN_PATH);
  const record = corePins && pin ? readCorePinRecord(corePins, pin.sha256) : null;
  const corePinFailure = record
    ? corePinProblem(record, files)
    : 'this host has not built this core pin from core main; record it with gm games core-pin';
  if (!record || corePinFailure) return { ...input, corePinFailure };
  return {
    ...input,
    verifiedCoreFiles: new Set(files.map(({ repositoryPath }) => repositoryPath)),
    coreArchives: new Map(record.files.map(({ path, integrity }) => [path, integrity])),
  };
}

/** A vendored archive has no registry entry, so its lock entry is proven only by the host's own build of that file. */
export function provenCoreArchive({ coreArchives }: Pick<BoundaryInput, 'coreArchives'>) {
  return (key: string, entry: unknown): boolean => {
    const { resolution } = (entry ?? {}) as { resolution?: { integrity?: unknown; tarball?: unknown } };
    if (typeof resolution?.tarball !== 'string') return false;
    const path = /^file:(.+)$/u.exec(resolution.tarball)?.[1];
    return (
      path !== undefined &&
      key.endsWith(`@file:${path}`) &&
      Object.keys(resolution).length === 2 &&
      typeof resolution.integrity === 'string' &&
      coreArchives?.get(path) === resolution.integrity
    );
  };
}

/** A standalone game owns its whole dependency lock, so every entry must match the npm registry or the verified core. */
export async function withVerifiedLockfile(
  input: BoundaryInput,
  registryFetch: typeof fetch | undefined,
): Promise<BoundaryInput> {
  if (input.gamePath !== ROOT_GAME_PATH) return input;
  const lock = input.files.find(({ path }) => path === dependencyLockPath(input))?.content;
  if (lock === undefined) return input;
  const metadata = await verifiedLockfileMetadata('packages: {}\n', lock, registryFetch, provenCoreArchive(input));
  if (metadata.unavailable) throw new RegistryUnavailableError();
  return {
    ...input,
    scopedRootLockfile: metadata.complete,
    verifiedLockfileIntegrities: metadata.integrities,
    lockfilePackagesOverLimit: metadata.packagesOverLimit,
    publicLockfileEmailMatches: metadata.emailMatches,
  };
}

/** Evidence for a release or repository check. A tree has no base commit, so its lock is verified in full. */
export async function withCoreEvidence(input: BoundaryInput, evidence: CoreEvidence): Promise<BoundaryInput> {
  const verified = withVerifiedCore(input, evidence.corePins);
  return input.mode === 'tree' ? withVerifiedLockfile(verified, evidence.registryFetch) : verified;
}

/** A vendored core is accepted only as a whole and only from the host's record; no pull request can supply the proof. */
export const corePinRule: BoundaryRule = (input) => {
  const unverified = input.files.find(
    (file) =>
      file.status !== 'removed' && pinPath(input, file.path) !== undefined && !input.verifiedCoreFiles?.has(file.path),
  );
  if (!input.corePinFailure && !unverified) return [];
  return [
    {
      code: 'rights',
      path: ogmMetadataPath(input, CORE_PIN_PATH),
      detail: input.corePinFailure ?? 'the vendored core was not verified by the host',
    },
  ];
};
