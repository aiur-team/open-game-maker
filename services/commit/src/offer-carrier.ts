import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { git, repositoryUrl, type GitAccess, type Place } from './copy-history.js';
import type { GitHubIdentity } from './types.js';

export type OfferCarrier = {
  /** The last commit that the original's `main` and a commit of the copy share; undefined when there is none. */
  ancestor(copy: Place & { sha: string }, original: Place): Promise<string | undefined>;
  /**
   * Brings one commit of the copy into the original's repository, and nothing else: it is refused unless the original
   * has everything before it already and `identity` made it. The past of a copy may hold names, keys and paid files.
   */
  bring(copy: Place & { sha: string }, original: Place, branch: string, identity: GitHubIdentity): Promise<void>;
  drop(original: Place, branch: string): Promise<void>;
};

/**
 * Outside refs/heads and refs/tags: the commit may hold workflows of somebody else, and a push to a branch would run
 * them in the original's repository, with its secrets, before its owner has looked.
 */
export const offerRef = (branch: string) => `refs/ogm/${branch}`;

export function offerCarrier(options: GitAccess): OfferCarrier {
  const { url = repositoryUrl, temporary = () => mkdtempSync(join(tmpdir(), 'ogm-offer-')) } = options;
  async function inRepository<T>(work: (directory: string) => Promise<T>): Promise<T> {
    const directory = temporary();
    try {
      await git(directory, '', ['init', '--quiet', '--bare']);
      return await work(directory);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  const fetch = ['fetch', '--quiet', '--no-tags'];
  return {
    ancestor: (copy, original) =>
      inRepository(async (directory) => {
        const ours = 'refs/heads/main';
        await git(directory, await options.token(original.owner), [...fetch, url(original), `${ours}:${ours}`]);
        await git(directory, await options.token(copy.owner), [...fetch, url(copy), copy.sha]);
        const roots = async (commit: string) =>
          (await git(directory, '', ['rev-list', '--max-parents=0', commit])).split('\n');
        const shared = await roots(ours);
        /* `merge-base` fails without a word when there is none, as it does when git itself goes wrong. */
        if (!(await roots(copy.sha)).some((root) => shared.includes(root))) return undefined;
        return git(directory, '', ['merge-base', ours, copy.sha]);
      }),
    bring: (copy, original, branch, identity) =>
      inRepository(async (directory) => {
        const ours = 'refs/heads/main';
        await git(directory, await options.token(original.owner), [...fetch, url(original), `${ours}:${ours}`]);
        await git(directory, await options.token(copy.owner), [...fetch, url(copy), copy.sha]);
        const news = await git(directory, '', ['rev-list', copy.sha, '--not', ours]);
        const people = await git(directory, '', ['log', '-1', '--format=%an <%ae>%n%cn <%ce>', copy.sha]);
        const studio = `${identity.name} <${identity.email}>`;
        if (news !== copy.sha || people !== `${studio}\n${studio}`)
          throw new Error('an offer is one commit of the studio on top of what the original has');
        const push = ['push', '--quiet', url(original), `+${copy.sha}:${offerRef(branch)}`];
        await git(directory, await options.token(original.owner), push);
      }),
    drop: (original, branch) =>
      inRepository(async (directory) => {
        const token = await options.token(original.owner);
        const ref = offerRef(branch);
        if (await git(directory, token, ['ls-remote', url(original), ref]))
          await git(directory, token, ['push', '--quiet', url(original), `:${ref}`]);
      }),
  };
}
