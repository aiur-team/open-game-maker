import type { Release } from '@ogm/contracts/browser';

const majorRelease = (version: string) => /^(?:0|[1-9]\d*)\.0\.0$/u.test(version);

/** History is newest first. A major collects the releases after the preceding major. */
export function changelogReleases(history: Release[], index: number): Release[] {
  const selected = history[index];
  if (!selected) return [];
  if (!majorRelease(selected.version)) return [selected];
  const collected = [selected];
  for (const release of history.slice(index + 1)) {
    if (majorRelease(release.version)) break;
    collected.push(release);
  }
  return collected;
}
