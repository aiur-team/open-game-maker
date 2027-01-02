import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The builds `ogm-web-preview` keeps beside `current`. */
export function keptBuilds(current) {
  const releases = dirname(current);
  let entries;
  try {
    entries = readdirSync(releases, { withFileTypes: true });
  } catch {
    return [];
  }
  // Include the earlier manual preview directory names. Pending stages start with .pending.
  return entries
    .filter((entry) => entry.isDirectory() && /^(?:build\.[0-9a-f]{12}\.[\w]+|[0-9a-f]{12})$/u.test(entry.name))
    .map((entry) => join(releases, entry.name));
}

const commitOf = (build) => {
  try {
    return JSON.parse(readFileSync(join(build, 'ogm-build.json'), 'utf8')).sha;
  } catch {
    return undefined;
  }
};

/**
 * The kept build that the cookie `ogm-preview-build=<commit>` names, so that a check can compare two versions on the
 * same address (#5052). Without the cookie it is undefined; a build that is not kept throws.
 */
export function askedBuild(current, cookie = '') {
  const commit = /(?:^|;\s*)ogm-preview-build=([^;]*)/u.exec(cookie)?.[1];
  if (commit === undefined) return undefined;
  // The served build first: a commit that was built twice is the newer one.
  const build = [current, ...keptBuilds(current)].find((kept) => commitOf(kept) === commit);
  if (!build) throw new Error('this build is not kept');
  return realpathSync(build);
}
