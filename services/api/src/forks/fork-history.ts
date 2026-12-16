import type { Release } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import { releaseCheck, releaseFailed } from '../releases/release-check-store.js';
import { listReleases } from '../releases/release-response.js';

type Feature = { text: string; version: string; description?: string };
export type ForkChanges = {
  versionsAhead: number | null;
  features: Feature[];
  featuresComplete: boolean;
  featuresScope: 'latest' | 'history';
};

function changesIn(release: Release): { features: Feature[]; initial: boolean } {
  const notes = release.changelog.items;
  const initial =
    notes.length > 0
      ? notes.every((note) => note.text === 'Initial game release')
      : release.changelog.summary === 'Initial game release';
  const features = notes
    .filter((note) => note.text !== 'Initial game release')
    .map((note): Feature => ({ text: note.text, version: release.version }));
  if (!features.length && !initial && !['Updates', 'Initial game release'].includes(release.changelog.summary)) {
    features.push({ text: release.changelog.summary, version: release.version });
  }
  return { features, initial };
}

/** The currently published notes are the only release details a player may see. */
export function latestForkChanges(release: Release | undefined): ForkChanges {
  if (!release || release.kind === 'rollback')
    return { versionsAhead: null, features: [], featuresComplete: false, featuresScope: 'latest' };
  const { features, initial } = changesIn(release);
  return {
    versionsAhead: release.seq === 1 && (initial || features.length > 0) ? (initial ? 0 : 1) : null,
    features,
    featuresComplete: release.seq === 1,
    featuresScope: 'latest',
  };
}

/** Follow the active state, including the release restored by a rollback. */
export function activeForkReleases(deps: AppDeps, gameId: string, current: Release): Release[] | undefined {
  try {
    const releases = new Map(listReleases(deps, gameId).map((release) => [release.id, release]));
    const chain: Release[] = [];
    const visited = new Set<string>();
    let release: Release | undefined = current;
    while (release) {
      if (visited.has(release.id) || visited.size >= 1000) return undefined;
      visited.add(release.id);
      if (releaseCheck(deps, release.buildId) === 'failed' || releaseFailed(deps, release.id)) return undefined;
      if (release.kind === 'publish') chain.push(release);
      const previousId = release.kind === 'rollback' ? release.restoresReleaseId : release.predecessorReleaseId;
      if (!previousId) {
        if (release.seq !== 1 || release.kind !== 'publish') return undefined;
        break;
      }
      const previous = releases.get(previousId);
      if (!previous || previous.seq >= release.seq) return undefined;
      release = previous;
    }
    return chain.reverse();
  } catch {
    return undefined;
  }
}

/** Only the fork's publisher may read all of its old release notes. */
export function forkReleaseHistory(deps: AppDeps, gameId: string, current: Release): ForkChanges | undefined {
  const releases = activeForkReleases(deps, gameId, current);
  if (!releases) return undefined;
  try {
    const parts = releases.map(changesIn);
    const first = parts[0];
    if (!first || (!first.initial && first.features.length === 0)) return undefined;
    return {
      versionsAhead: parts.length - (first.initial ? 1 : 0),
      features: parts.flatMap((part) => part.features),
      featuresComplete: false,
      featuresScope: 'history',
    };
  } catch {
    return undefined;
  }
}
