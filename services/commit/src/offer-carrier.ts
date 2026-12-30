import { mkdtempSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { git, repositoryUrl, type GitAccess, type Place } from './copy-history.js';
import { excludedFromCopy } from './ops/game-folder.js';
import { isAutomation } from './ops/merge-files.js';
import type { GitHubIdentity } from './types.js';

/** What a copy started from. `noted` is what its first commit says when it came without the original's history. */
export type Ancestor = { shared: string } | { first: string; noted: { gameId: string; sha: string } };
type Bring = {
  branch: string;
  identity: GitHubIdentity;
  /** The commit it has to become in the original. */
  expected?: string | undefined;
  /** False to learn only which commit it would become. */
  push?: boolean | undefined;
};

export type OfferCarrier = {
  /** The last commit that the original's `main` and a commit of the copy share; undefined when there is none. */
  ancestor(copy: Place & { sha: string }, original: Place): Promise<Ancestor | undefined>;
  /**
   * Brings one commit of the copy into the original's repository, and nothing else: it is refused unless the original
   * has everything before it already and `identity` made it. The past of a copy may hold names, keys and paid files.
   * Gives the commit's id there. It differs for a commit with an `Onto`: that one gets the named commits of the
   * original as its parents, and what never travels as they have it.
   */
  bring(copy: Place & { sha: string }, original: Place, how: Bring): Promise<string>;
  drop(original: Place, branch: string): Promise<void>;
};

/**
 * Outside refs/heads and refs/tags: the commit may hold workflows of somebody else, and a push to a branch would run
 * them in the original's repository, with its secrets, before its owner has looked.
 */
export const offerRef = (branch: string) => `refs/ogm/${branch}`;

const FORKED_FROM = /^Forked-From: ([A-Za-z0-9_-]+)@([0-9a-f]{40})$/mu;
/** The commits of the original that an offer goes on top of, for a copy that lacks them. */
export const ontoLine = (parents: string[]) => `\nOnto: ${parents.join(' ')}`;
const ONTO = /\nOnto: ([0-9a-f]{40}(?: [0-9a-f]{40})*)$/u;

/** The same offer on top of the commits its message names. The same commit always becomes the same one. */
async function movedOnto(directory: string, sha: string): Promise<string> {
  const run = (...args: string[]) => git(directory, '', args);
  const raw = await run('cat-file', 'commit', sha);
  const parents = ONTO.exec(raw)?.[1]?.split(' ');
  if (!parents) return sha;
  const stays = async (commit: string) =>
    (await run('ls-tree', '-r', '-z', commit)).split('\0').flatMap((line) => {
      const [about, path = ''] = line.split('\t');
      const [mode, , blob] = about!.split(' ');
      return excludedFromCopy(path) || isAutomation(path) ? [{ path, entry: `${mode},${blob},${path}` }] : [];
    });
  const inParts = async (values: string[], change: (part: string[]) => string[]) => {
    for (let at = 0; at < values.length; at += 500)
      await run('--work-tree=.', 'update-index', ...change(values.slice(at, at + 500)));
  };
  await run('read-tree', sha);
  await inParts(
    (await stays(sha)).map(({ path }) => path),
    (paths) => ['--force-remove', '--', ...paths],
  );
  await inParts(
    (await stays(parents[0]!)).map(({ entry }) => entry),
    (entries) => ['--add', ...entries.flatMap((entry) => ['--cacheinfo', entry])],
  );
  const [head, ...message] = raw.replace(ONTO, '').split('\n\n');
  const people = head!.split('\n').filter((line) => /^(?:author|committer) /u.test(line));
  const lines = [`tree ${await run('write-tree')}`, ...parents.map((parent) => `parent ${parent}`), ...people];
  const file = join(directory, 'moved-commit');
  await writeFile(file, `${lines.join('\n')}\n\n${message.join('\n\n')}`);
  return run('hash-object', '-t', 'commit', '-w', file);
}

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
        const own = await roots(copy.sha);
        if (own.some((root) => shared.includes(root)))
          return { shared: await git(directory, '', ['merge-base', ours, copy.sha]) };
        const [first] = own;
        const [, gameId, sha] = FORKED_FROM.exec(await git(directory, '', ['log', '-1', '--format=%B', first!])) ?? [];
        return own.length === 1 && gameId && sha ? { first: first!, noted: { gameId, sha } } : undefined;
      }),
    bring: (copy, original, { branch, identity, expected, push = true }) =>
      inRepository(async (directory) => {
        const ours = 'refs/heads/main';
        await git(directory, await options.token(original.owner), [...fetch, url(original), `${ours}:${ours}`]);
        await git(directory, await options.token(copy.owner), [...fetch, url(copy), copy.sha]);
        const sha = await movedOnto(directory, copy.sha);
        const news = await git(directory, '', ['rev-list', sha, '--not', ours]);
        const people = await git(directory, '', ['log', '-1', '--format=%an <%ae>%n%cn <%ce>', sha]);
        const studio = `${identity.name} <${identity.email}>`;
        if (news !== sha || people !== `${studio}\n${studio}`)
          throw new Error('an offer is one commit of the studio on top of what the original has');
        if (expected !== undefined && sha !== expected) throw new Error('the copy no longer has the offer as it was');
        const pushed = ['push', '--quiet', url(original), `+${sha}:${offerRef(branch)}`];
        if (push) await git(directory, await options.token(original.owner), pushed);
        return sha;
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
