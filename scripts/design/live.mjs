/**
 * The live version of each published design (#3945). The host's regular check reports them on the branch below, since
 * reading an artifact needs a login.
 */
import { execFileSync } from 'node:child_process';

export const LIVE_BRANCH = 'design/live';

/** { artifact: version } as the host last saw them. */
export function liveVersions() {
  try {
    execFileSync('git', ['fetch', '-q', '--depth=1', 'origin', LIVE_BRANCH], { stdio: 'ignore', timeout: 60_000 });
    return JSON.parse(execFileSync('git', ['show', 'FETCH_HEAD:live.json'], { encoding: 'utf8' })).designs ?? {};
  } catch {
    return {}; /* nothing reported yet */
  }
}

const publishedAt = (version) => Number(/^(\d+)-/.exec(version ?? '')?.[1] ?? 0);

/** The designs whose live version is newer than the one in the repository. */
export function behind(sources, live) {
  return Object.entries(sources)
    .filter(([slug, source]) => source.design !== false && publishedAt(live[slug]) > publishedAt(source.version))
    .map(([slug, source]) => ({ slug, title: source.title, version: source.version, live: live[slug] }));
}
