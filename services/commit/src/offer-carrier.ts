import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { git, repositoryUrl, type GitAccess, type Place } from './copy-history.js';

export type OfferCarrier = {
  /**
   * Brings a branch of the copy with its history into the original's repository, unless it only looks. False when the
   * two share no history: then nothing is brought.
   */
  bring(copy: Place, original: Place, branch: string, onlyLook: boolean): Promise<boolean>;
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
  return {
    bring: (copy, original, branch, onlyLook) =>
      inRepository(async (directory) => {
        const token = await options.token(original.owner);
        const fetch = ['fetch', '--quiet', '--no-tags'];
        await git(directory, token, [...fetch, url(original), 'refs/heads/main:refs/heads/main']);
        const source = `refs/heads/${branch}`;
        await git(directory, await options.token(copy.owner), [...fetch, url(copy), `${source}:${source}`]);
        /* `merge-base` fails without a word when there is none. */
        const roots = async (ref: string) =>
          (await git(directory, '', ['rev-list', '--max-parents=0', ref])).split('\n');
        const ours = await roots('refs/heads/main');
        if (!(await roots(source)).some((root) => ours.includes(root))) return false;
        if (!onlyLook) await git(directory, token, ['push', '--quiet', url(original), `${source}:${offerRef(branch)}`]);
        return true;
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
