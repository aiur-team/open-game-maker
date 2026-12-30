import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { git, repositoryUrl, type GitAccess, type Place } from './copy-history.js';

export type OfferCarrier = {
  /** The last commit that the original's `main` and a commit of the copy share; undefined when there is none. */
  ancestor(copy: Place & { sha: string }, original: Place): Promise<string | undefined>;
  /** Brings a branch of the copy with its history into the original's repository. */
  bring(copy: Place, original: Place, branch: string): Promise<void>;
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
    bring: (copy, original, branch) =>
      inRepository(async (directory) => {
        const source = `refs/heads/${branch}`;
        await git(directory, await options.token(copy.owner), [...fetch, url(copy), `${source}:${source}`]);
        const push = ['push', '--quiet', url(original), `${source}:${offerRef(branch)}`];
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
