import { ReleaseError } from './graph.js';
import { DEFAULT_REGISTRY, DEFAULT_SCOPE, destinationName, registryProfile } from './profile.js';
import { readPackument } from './publish.js';
import { isCorePackageName, releasedSpecifier, type CoreReleaseSet } from './release-set.js';
import { shortCoreSha } from './version.js';

const CORE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:-|\.)core\.(?:g(?=0\d{11}$))?([0-9a-f]{12})$/;
const INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/;

type PackageVersion = { version: string; integrity: string; publishedAt: number };

export type VerifiedRegistryRelease = {
  readonly sha: string;
  /** Keys are the source names in the recorded core package closure. */
  readonly versions: ReadonlyMap<string, string>;
  readonly integrities: ReadonlyMap<string, string>;
};

export type VerifiedRegistryBump = {
  readonly currentIntegrities: ReadonlyMap<string, string>;
  readonly target: VerifiedRegistryRelease;
};

export function standaloneRegistryPackages(set: CoreReleaseSet): Map<string, { destination: string; version: string }> {
  if (set.registry !== DEFAULT_REGISTRY || set.scope !== DEFAULT_SCOPE) {
    throw new ReleaseError('the standalone release set must use the approved public core registry and scope');
  }
  if (!set.packages['@gm/sdk'] || !set.packages['@ogm/contracts']) {
    throw new ReleaseError('the standalone release set is missing the SDK or contracts');
  }
  const profile = registryProfile({ registry: set.registry, scope: set.scope });
  const pin = shortCoreSha(set.sha);
  const packages = new Map<string, { destination: string; version: string }>();
  const destinations = new Set<string>();
  for (const [source, specifier] of Object.entries(set.packages)) {
    const destination = destinationName(source, profile);
    const version = specifier.slice(specifier.lastIndexOf('@') + 1);
    if (!isCorePackageName(source) || destinations.has(destination)) {
      throw new ReleaseError(`invalid or duplicate core destination for ${source}`);
    }
    if (CORE_VERSION.exec(version)?.[1] !== pin || releasedSpecifier(source, version, profile) !== specifier) {
      throw new ReleaseError(`${source} does not name an exact release of the recorded core commit`);
    }
    destinations.add(destination);
    packages.set(source, { destination, version });
  }
  return packages;
}

/** Select the latest complete release, never a lone dist-tag or an unpublished core HEAD. */
export async function latestRegistryRelease(input: {
  set: CoreReleaseSet;
  coreRepo: string;
  resolveCommit(shortSha: string): Promise<string | null>;
  fetchImpl?: typeof fetch;
}): Promise<VerifiedRegistryBump> {
  const { set } = input;
  const packages = standaloneRegistryPackages(set);
  const profile = registryProfile({ registry: set.registry, scope: set.scope });
  const repository = `git+https://github.com/${input.coreRepo.toLowerCase()}.git`;
  const catalogues = await Promise.all(
    [...packages].map(async ([source, item]) => {
      const packument = await readPackument({ profile, name: item.destination, fetchImpl: input.fetchImpl });
      const versions = new Map<string, PackageVersion | null>();
      for (const [version, metadata] of Object.entries(packument.versions ?? {})) {
        const sha = CORE_VERSION.exec(version)?.[1];
        const integrity = metadata?.dist?.integrity;
        const publishedAt = Date.parse(packument.time?.[version] ?? '');
        if (!sha || !integrity || !INTEGRITY.test(integrity) || !Number.isFinite(publishedAt)) continue;
        if (metadata.repository?.url?.toLowerCase() !== repository) continue;
        // Each package has exactly one version for a commit. A repack with a different base version is ambiguous.
        versions.set(sha, versions.has(sha) ? null : { version, integrity, publishedAt });
      }
      return { source, versions };
    }),
  );

  function complete(shortSha: string) {
    const versions = new Map<string, string>();
    const integrities = new Map<string, string>();
    let publishedAt = 0;
    for (const entry of catalogues) {
      const metadata = entry.versions.get(shortSha);
      if (!metadata) return undefined;
      versions.set(entry.source, metadata.version);
      integrities.set(entry.source, metadata.integrity);
      publishedAt = Math.max(publishedAt, metadata.publishedAt);
    }
    return { shortSha, publishedAt, versions, integrities };
  }

  const current = complete(shortCoreSha(set.sha));
  if (!current || [...packages].some(([source, item]) => current.versions.get(source) !== item.version)) {
    throw new ReleaseError('the recorded core commit has no complete verified registry release');
  }
  const currentSha = await input.resolveCommit(current.shortSha);
  if (currentSha?.toLowerCase() !== set.sha.toLowerCase()) {
    throw new ReleaseError('the published version suffix does not resolve to the recorded core commit');
  }
  const candidates = [...(catalogues[0]?.versions.keys() ?? [])]
    .flatMap((sha) => {
      const candidate = complete(sha);
      return candidate && candidate.publishedAt > current.publishedAt ? [candidate] : [];
    })
    .sort((a, b) => b.publishedAt - a.publishedAt || a.shortSha.localeCompare(b.shortSha));

  for (const { shortSha, versions, integrities } of candidates) {
    const sha = await input.resolveCommit(shortSha);
    if (sha && shortCoreSha(sha) === shortSha) {
      return { currentIntegrities: current.integrities, target: { sha: sha.toLowerCase(), versions, integrities } };
    }
  }
  return {
    currentIntegrities: current.integrities,
    target: { sha: set.sha, versions: current.versions, integrities: current.integrities },
  };
}
