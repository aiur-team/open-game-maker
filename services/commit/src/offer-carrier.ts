import { mkdtempSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { git, repositoryUrl, type GitAccess, type Place } from './copy-history.js';
import type { FileChange } from './ops/game-folder.js';
import { travels } from './ops/merge-files.js';
import type { GitHubIdentity } from './types.js';

/** What a copy started from. `noted` is what its first commit says when it came without the original's history. */
export type Ancestor = { shared: string } | { first: string; noted: { gameId: string; sha: string } };
/** An offer as the original gets it. */
export type Moved = {
  /** Its id there. */
  sha: string;
  /** The commit of the copy with the same files as the one that it goes on top of there. */
  start: string;
  /** All that differs from the commit of the original that it goes on top of. */
  changes: FileChange[];
};
type Bring = {
  identity: GitHubIdentity;
  /** The commit it has to become in the original. */
  expected?: string | undefined;
  /** Looks at it before anything reaches the original, and names the branch to put it on; without one it stays out. */
  to(moved: Moved): Promise<string | undefined>;
};

type Carry = {
  identity: GitHubIdentity;
  message: string;
  /** Commits that the repository it goes to has. */
  parents: string[];
  to: Bring['to'];
};

export type OfferCarrier = {
  /** The last commit that the original's `main` and a commit of the copy share; undefined when there is none. */
  ancestor(copy: Place & { sha: string }, original: Place): Promise<Ancestor | undefined>;
  /**
   * Brings one commit of the copy into the original's repository, and nothing else: it is refused unless the original
   * has everything before it already and `identity` made it. The past of a copy may hold names, keys and paid files.
   * Its id there differs for a commit with an `Onto`: that one gets the named commits of the original as its parents,
   * and what never travels as they have it. The copy's maker can write all of the copy, so what it changes is read off
   * the commit that the original gets.
   */
  bring(copy: Place & { sha: string }, original: Place, how: Bring): Promise<Moved>;
  /**
   * Writes one commit of the studio with the files of a commit in `from`, on top of commits of `into`, and brings only
   * that one there (#4996). What never travels stays as its first parent has it. The same always becomes the same commit.
   */
  carry(from: Place & { sha: string }, into: Place, how: Carry): Promise<Moved>;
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

/** The files of `sha`, with what never travels as `parent` has it: one tree. */
async function treeOnto(directory: string, sha: string, parent: string): Promise<string> {
  const run = (...args: string[]) => git(directory, '', args);
  const stays = async (commit: string) =>
    (await run('ls-tree', '-r', '-z', commit)).split('\0').flatMap((line) => {
      const [about, path = ''] = line.split('\t');
      const [mode, , blob] = about!.split(' ');
      return path && !travels(path) ? [{ path, entry: `${mode},${blob},${path}` }] : [];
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
    (await stays(parent)).map(({ entry }) => entry),
    (entries) => ['--add', ...entries.flatMap((entry) => ['--cacheinfo', entry])],
  );
  return run('write-tree');
}

type Written = { tree: string; parents: string[]; people: string[]; message: string };
async function writeCommit(directory: string, { tree, parents, people, message }: Written): Promise<string> {
  const lines = [`tree ${tree}`, ...parents.map((parent) => `parent ${parent}`), ...people];
  const file = join(directory, 'moved-commit');
  await writeFile(file, `${lines.join('\n')}\n\n${message}`);
  return git(directory, '', ['hash-object', '-t', 'commit', '-w', file]);
}

/** The same offer on top of the commits its message names. The same commit always becomes the same one. */
async function movedOnto(directory: string, sha: string): Promise<string> {
  const raw = await git(directory, '', ['cat-file', 'commit', sha]);
  const parents = ONTO.exec(raw)?.[1]?.split(' ');
  if (!parents) return sha;
  const tree = await treeOnto(directory, sha, parents[0]!);
  const [head, ...message] = raw.replace(ONTO, '').split('\n\n');
  const people = head!.split('\n').filter((line) => /^(?:author|committer) /u.test(line));
  return writeCommit(directory, { tree, parents, people, message: message.join('\n\n') });
}

async function changesBetween(directory: string, before: string, after: string): Promise<FileChange[]> {
  const args = ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', before, after];
  const parts = (await git(directory, '', args)).split('\0');
  const changes: FileChange[] = [];
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const [fromMode, mode, from, sha] = parts[at]!.replace(/^:/u, '').split(' ') as [string, string, string, string];
    const side = (its: string, blob: string) => (/^0+$/u.test(its) ? undefined : { mode: its, sha: blob });
    changes.push({ path: parts[at + 1]!, was: side(fromMode, from), is: side(mode, sha) });
  }
  return changes;
}

const parentsOf = async (directory: string, sha: string) =>
  (await git(directory, '', ['log', '-1', '--format=%P', sha])).split(' ').filter(Boolean);

/** What the offer changes, once its commits before it hold in both repositories the same files. */
async function changesOf(directory: string, here: string, there: string): Promise<Omit<Moved, 'sha'>> {
  const [starts, parents] = [await parentsOf(directory, here), await parentsOf(directory, there)];
  if (!parents.length || starts.length !== parents.length) throw new Error('an offer goes on top of a commit');
  for (const [at, parent] of parents.entries())
    if ((await changesBetween(directory, starts[at]!, parent)).some(({ path }) => travels(path)))
      throw new Error('the copy did not start from what the original has');
  return { start: starts[0]!, changes: await changesBetween(directory, parents[0]!, there) };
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
    bring: (copy, original, { identity, expected, to }) =>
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
        const moved = { sha, ...(await changesOf(directory, copy.sha, sha)) };
        const branch = await to(moved);
        const pushed = (name: string) => ['push', '--quiet', url(original), `+${sha}:${offerRef(name)}`];
        if (branch) await git(directory, await options.token(original.owner), pushed(branch));
        return moved;
      }),
    carry: (from, into, { identity, message, parents, to }) =>
      inRepository(async (directory) => {
        await git(directory, await options.token(into.owner), [...fetch, url(into), ...parents]);
        await git(directory, await options.token(from.owner), [...fetch, url(from), from.sha]);
        const start = parents[0]!;
        const at = await git(directory, '', ['log', '-1', '--format=%ct', from.sha]);
        const people = ['author', 'committer'].map((who) => `${who} ${identity.name} <${identity.email}> ${at} +0000`);
        const tree = await treeOnto(directory, from.sha, start);
        const sha = await writeCommit(directory, { tree, parents, people, message });
        const moved = { sha, start, changes: await changesBetween(directory, start, sha) };
        const branch = await to(moved);
        const pushed = ['push', '--quiet', url(into), `+${sha}:${offerRef(branch ?? '')}`];
        if (branch) await git(directory, await options.token(into.owner), pushed);
        return moved;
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
