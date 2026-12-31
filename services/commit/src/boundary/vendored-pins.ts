import { gameSourcePrefix, ROOT_GAME_PATH } from '@ogm/contracts';
import { CORE_PIN } from '@ogm/game-repo-template/core-pin-record';
import { isPinPath, pinProblem, readPinRecord, type PinKind } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN, isCorePackageName } from '@ogm/game-repo-template/instance-pin-record';

import { mapConcurrent } from '../concurrency.js';
import { normalizeGamePath } from '../paths.js';
import type { GitHubRequest, Repository } from '../types.js';
import { fetchBlob } from './blob-input.js';
import { verifiedLockfileMetadata } from './lockfile-metadata.js';
import { dependencyLockPath, readCommitTree, type TreeEntry } from './overlay.js';
import type { BoundaryFile, BoundaryInput, BoundaryReason, BoundaryRule, UnrecordedPin } from './types.js';

type Layout = Pick<BoundaryInput, 'gamePath' | 'ogmDir'>;

/** The host evidence a game's vendored packages and a standalone game's dependency lock are checked against. */
export type CoreEvidence = {
  corePins?: string | undefined;
  instancePins?: string | undefined;
  registryFetch?: typeof fetch | undefined;
};

export class RegistryUnavailableError extends Error {
  constructor() {
    super('npm registry unavailable for lockfile verification');
    this.name = 'RegistryUnavailableError';
  }
}

const KINDS: readonly PinKind[] = [CORE_PIN, INSTANCE_PIN];
const UNRECORDED = {
  core: 'this host has not built this core pin from core main; record it with gm games core-pin',
  instance: 'this host has not built this instance pin from its repository main; record it with gm games instance-pin',
};

/**
 * The folder a kind is vendored in, beside the game's package.json. Only a standalone game vendors core: a shared
 * repository keeps it outside every game folder. Instance packages sit in the game's own folder in both.
 */
function pinPrefix(kind: PinKind, layout: Layout): string | undefined {
  if (layout.gamePath === ROOT_GAME_PATH) return layout.ogmDir ? `${layout.ogmDir}/` : '';
  if (layout.gamePath === undefined || kind === CORE_PIN) return undefined;
  return gameSourcePrefix(normalizeGamePath(layout.gamePath));
}

function pinPath(kind: PinKind, layout: Layout, path: string): string | undefined {
  const prefix = pinPrefix(kind, layout);
  if (prefix === undefined || !path.startsWith(prefix)) return undefined;
  const relative = path.slice(prefix.length);
  return isPinPath(kind, relative) ? relative : undefined;
}

/** A diff names only changed files, so a change to any vendored package reads all of them from the head. */
export async function changedPinFiles(
  options: Layout & {
    request: GitHubRequest;
    repository: Repository;
    /** The head's tree, when the caller has read it. */
    tree: TreeEntry[] | undefined;
    headSha: string;
    changed: { filename: string; previous_filename?: string }[];
  },
): Promise<{ pinFiles?: BoundaryFile[] }> {
  const inPin = (path: string | undefined) =>
    path !== undefined && KINDS.some((kind) => pinPath(kind, options, path) !== undefined);
  if (!options.changed.some((file) => inPin(file.filename) || inPin(file.previous_filename))) return {};
  const tree = options.tree ?? (await readCommitTree(options.request, options.repository, options.headSha));
  const entries = tree.filter(({ type, path }) => type === 'blob' && inPin(path));
  return {
    pinFiles: await mapConcurrent(entries, 4, async ({ path, sha, mode }): Promise<BoundaryFile> => ({
      ...(await fetchBlob(options.request, options.repository, sha!, path!)),
      ...(mode === undefined ? {} : { mode }),
    })),
  };
}

type Pins = {
  problems: BoundaryReason[];
  unrecorded: UnrecordedPin[];
  files: Map<string, string>;
  archives: Map<string, { integrity: string; name: string | undefined }>;
};

type PinFile = Record<string, { packages?: Record<string, { file?: string }> } | undefined>;

/** The package of each archive, as the host's own pin file lists them. */
function packageNames(kind: PinKind, pin: string): Map<string, string> {
  const packages = (JSON.parse(pin) as PinFile)[kind.name]?.packages ?? {};
  return new Map(Object.entries(packages).flatMap(([name, { file }]) => (file ? [[file, name]] : [])));
}

function comparePin(kind: PinKind, input: BoundaryInput, directory: string | undefined, pins: Pins): void {
  const files = (input.mode === 'tree' ? input.files : (input.pinFiles ?? [])).flatMap((file) => {
    const path = pinPath(kind, input, file.path);
    return path === undefined ? [] : [{ ...file, path, repositoryPath: file.path }];
  });
  if (files.length === 0) return;
  const refuse = (detail: string) =>
    pins.problems.push({ code: 'rights', path: `${pinPrefix(kind, input)}${kind.path}`, detail });
  if (kind === INSTANCE_PIN && input.visibility === 'public') {
    refuse('a public repository cannot hold packages of the private instance repository');
    return;
  }
  const pin = files.find(({ path }) => path === kind.path);
  const record = directory && pin ? readPinRecord(kind, directory, pin.sha256) : null;
  if (directory && pin && !record) pins.unrecorded.push({ name: kind.name, sha256: pin.sha256 });
  const problem = record ? pinProblem(kind, record, files) : UNRECORDED[kind.name];
  if (!record || problem) {
    refuse(problem ?? UNRECORDED[kind.name]);
    return;
  }
  for (const file of files) pins.files.set(file.repositoryPath, file.sha256);
  /* A lockfile names an archive from its own folder: the game's, or the root of a shared repository. */
  const prefix = input.gamePath === ROOT_GAME_PATH ? '' : pinPrefix(kind, input)!;
  const names = packageNames(kind, pin?.content ?? '{}');
  for (const { path, integrity } of record.files)
    pins.archives.set(prefix + path, { integrity, name: names.get(path) });
}

/** Compare every vendored package with this host's own build of the pinned commit. */
export function withVerifiedPins(input: BoundaryInput, evidence: CoreEvidence): BoundaryInput {
  const pins: Pins = { problems: [], unrecorded: [], files: new Map(), archives: new Map() };
  comparePin(CORE_PIN, input, evidence.corePins, pins);
  comparePin(INSTANCE_PIN, input, evidence.instancePins, pins);
  return {
    ...input,
    ...(pins.problems.length ? { pinProblems: pins.problems } : {}),
    ...(pins.unrecorded.length ? { unrecordedPins: pins.unrecorded } : {}),
    ...(pins.files.size ? { verifiedPinFiles: pins.files, pinnedArchives: pins.archives } : {}),
  };
}

/** Whether this host still has no record of one of these pins. */
export function pinsUnrecorded(pins: UnrecordedPin[], evidence: CoreEvidence): boolean {
  return pins.some(({ name, sha256 }) =>
    name === 'core'
      ? readPinRecord(CORE_PIN, evidence.corePins!, sha256) === null
      : readPinRecord(INSTANCE_PIN, evidence.instancePins!, sha256) === null,
  );
}

/** Whether these exact bytes at this path equal the host's own build. */
export function isVerifiedPinFile(
  input: Pick<BoundaryInput, 'verifiedPinFiles'>,
  file: Pick<BoundaryFile, 'path' | 'sha256'>,
): boolean {
  return input.verifiedPinFiles?.get(file.path) === file.sha256;
}

/** A vendored archive has no registry entry, so its lock entry is proven only by the host's own build of that file. */
export function provenPinnedArchive({ pinnedArchives }: Pick<BoundaryInput, 'pinnedArchives'>) {
  return (key: string, entry: unknown): boolean => {
    const { resolution } = (entry ?? {}) as { resolution?: { integrity?: unknown; tarball?: unknown } };
    if (typeof resolution?.tarball !== 'string') return false;
    const path = /^file:(.+)$/u.exec(resolution.tarball)?.[1];
    const archive = path === undefined ? undefined : pinnedArchives?.get(path);
    const name = key.slice(0, -`@file:${path}`.length);
    return (
      archive !== undefined &&
      key === `${name}@file:${path}` &&
      /* An archive the pin file does not name, such as a test kit, must not pass for one it could name. */
      (archive.name === undefined ? !isCorePackageName(name) : archive.name === name) &&
      Object.keys(resolution).length === 2 &&
      typeof resolution.integrity === 'string' &&
      archive.integrity === resolution.integrity
    );
  };
}

/** A standalone game owns its whole dependency lock, so every entry must match the npm registry or a verified archive. */
export async function withVerifiedLockfile(
  input: BoundaryInput,
  registryFetch: typeof fetch | undefined,
): Promise<BoundaryInput> {
  if (input.gamePath !== ROOT_GAME_PATH) return input;
  const lock = input.files.find(({ path }) => path === dependencyLockPath(input))?.content;
  if (lock === undefined) return input;
  const metadata = await verifiedLockfileMetadata('packages: {}\n', lock, registryFetch, provenPinnedArchive(input));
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
  const verified = withVerifiedPins(input, evidence);
  return input.mode === 'tree' ? withVerifiedLockfile(verified, evidence.registryFetch) : verified;
}

/** Vendored packages are accepted only as a whole and only from the host's record; no pull request supplies the proof. */
export const pinRule: BoundaryRule = (input) => {
  const problems = input.pinProblems ?? [];
  const unverified = KINDS.flatMap((kind): BoundaryReason[] => {
    const path = `${pinPrefix(kind, input) ?? ''}${kind.path}`;
    const found = input.files.some(
      (file) =>
        file.status !== 'removed' && pinPath(kind, input, file.path) !== undefined && !isVerifiedPinFile(input, file),
    );
    if (!found || problems.some((problem) => problem.path === path)) return [];
    return [{ code: 'rights', path, detail: `the vendored ${kind.name} was not verified by the host` }];
  });
  return [...problems, ...unverified];
};
