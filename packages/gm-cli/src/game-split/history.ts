import { posix } from 'node:path';
import { CommandError } from '../command.js';
import type { SplitGit } from './git.js';

type Entry = { mode: string; type: string; sha: string; name: string };
type Tree = string | null;

const MEDIA = /\.(?:aac|avif|flac|gif|jpe?g|m4a|mov|mp3|mp4|ogg|png|wav|webm|webp)$/iu;

/** Review evidence stays in the old repository: any review/ folder at the top of the game or its docs, and doc media. */
function isEvidence(path: string): boolean {
  const [area, second, third] = path.split('/');
  if (area === 'review') return true;
  return area === 'docs' && (second === 'review' || third === 'review' || MEDIA.test(path));
}

/** Rewrites trees: the game's folder becomes the root, and the shared docs folder of the game stays docs/<slug>/. */
function treeRewriter(git: SplitGit, slug: string) {
  const memo = new Map<string, Tree>();
  const list = (tree: string): Entry[] =>
    git
      .bytes(['ls-tree', '-z', tree])
      .toString('latin1')
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const [, mode, type, sha, name] = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/u.exec(line)!;
        return { mode: mode!, type: type!, sha: sha!, name: name! };
      });
  const write = (entries: Entry[]): Tree =>
    entries.length
      ? git.text(
          ['mktree', '-z'],
          Buffer.from(
            entries.map(({ mode, type, sha, name }) => `${mode} ${type} ${sha}\t${name}\0`).join(''),
            'latin1',
          ),
        )
      : null;
  /** Only docs/ and the top level can hold evidence, so every other folder keeps its tree id unread. */
  const strip = (tree: string, prefix: string): Entry[] =>
    list(tree).flatMap((entry) => {
      const path = posix.join(prefix, entry.name);
      if (isEvidence(path)) return [];
      if (entry.type !== 'tree' || path.split('/')[0] !== 'docs') return [entry];
      const key = `${path}\0${entry.sha}`;
      if (!memo.has(key)) memo.set(key, write(strip(entry.sha, path)));
      const sha = memo.get(key);
      return sha ? [{ ...entry, sha }] : [];
    });
  const build = (game: Tree, docs: Tree): Tree => {
    const root = game ? strip(game, '') : [];
    const shared = docs ? write(strip(docs, `docs/${slug}`)) : null;
    if (!shared) return write(root);
    const own = root.find(({ name }) => name === 'docs');
    const inside = own?.type === 'tree' ? list(own.sha) : [];
    if (inside.some(({ name }) => name === slug))
      throw new CommandError(`games/${slug}/docs/${slug} and docs/${slug} would both become docs/${slug}`);
    const merged = write([...inside, { mode: '040000', type: 'tree', sha: shared, name: slug }])!;
    return write([
      ...root.filter((entry) => entry !== own),
      { mode: '040000', type: 'tree', sha: merged, name: 'docs' },
    ]);
  };
  return (game: Tree, docs: Tree): Tree => {
    const key = `${game}\0${docs}`;
    if (!memo.has(key)) memo.set(key, build(game, docs));
    return memo.get(key)!;
  };
}

/** Splits `cat-file --batch` output; the objects come back in the order asked. */
function* batch(output: Buffer): Generator<{ sha: string; body: Buffer }> {
  for (let offset = 0; offset < output.length;) {
    const end = output.indexOf(10, offset);
    const [sha, , size] = output.toString('latin1', offset, end).split(' ');
    const start = end + 1;
    yield { sha: sha!, body: output.subarray(start, start + Number(size)) };
    offset = start + Number(size) + 1;
  }
}

/** The same author, dates and message on a new tree. Signatures go: they no longer match. */
function rewrittenCommit(body: Buffer, tree: string, parents: readonly string[]): Buffer {
  const split = body.indexOf('\n\n');
  const headers = body
    .toString('latin1', 0, split)
    .replace(/\n /gu, '\0')
    .split('\n')
    .filter((line) => /^(?:author|committer|encoding) /u.test(line));
  return Buffer.concat([
    Buffer.from([`tree ${tree}`, ...parents.map((parent) => `parent ${parent}`), ...headers].join('\n'), 'latin1'),
    body.subarray(split),
  ]);
}

export type RewrittenHistory = {
  /** Every old commit → the last rewritten commit up to it that touched the game; null before the game existed. */
  commits: ReadonlyMap<string, string | null>;
  read: number;
  written: number;
};

/**
 * Rewrites the history of `heads` to one game. A commit that left the game as it was maps to its parent's result, so
 * a release made from another game's commit still finds its place. On the main line, `heads[0]`'s first parents, a merge
 * of a pull request that touched the game stays a merge: release notes read pull request titles there. Only the merge
 * that brought the game into the main line is gone, because nothing of the game came before it.
 */
export function rewriteHistory(git: SplitGit, slug: string, heads: readonly string[]): RewrittenHistory {
  const order = git
    .text(['rev-list', '--topo-order', '--reverse', '--parents', '--stdin'], `${heads.join('\n')}\n`)
    .split('\n')
    .map((line) => line.split(' '));
  const trees = git
    .text(['cat-file', '--batch-check'], order.map(([sha]) => `${sha}:games/${slug}\n${sha}:docs/${slug}\n`).join(''))
    .split('\n')
    .map((line) => /^([0-9a-f]{40}) tree /u.exec(line)?.[1] ?? null);
  const bodies = batch(git.bytes(['cat-file', '--batch'], order.map(([sha]) => `${sha}\n`).join('')));
  const mainline = new Set(git.text(['rev-list', '--first-parent', heads[0]!]).split('\n'));
  const rewriteTree = treeRewriter(git, slug);
  const empty = git.text(['mktree'], '');
  const commits = new Map<string, string | null>();
  const treeOf = new Map<string, string>();
  order.forEach(([sha, ...oldParents], index) => {
    const { body } = bodies.next().value as { body: Buffer };
    const tree = rewriteTree(trees[index * 2]!, trees[index * 2 + 1]!) ?? empty;
    const mapped = [
      ...new Set(oldParents.map((parent) => commits.get(parent)).filter((parent) => !!parent)),
    ] as string[];
    const contains = (parent: string) => (other: string) =>
      other === parent || git.ok(['merge-base', '--is-ancestor', other, parent]);
    const parents = mapped.filter((parent, at) => at === 0 || !contains(mapped[0]!)(parent));
    const unchanged = (parent: string) => treeOf.get(parent) === tree && parents.every(contains(parent));
    const merged = parents.length > 1 && mainline.has(sha!);
    const same = merged ? (treeOf.get(parents[0]!) === tree ? parents[0] : undefined) : parents.find(unchanged);
    if (same || (!parents.length && tree === empty)) {
      commits.set(sha!, same ?? null);
      return;
    }
    const written = git.text(['hash-object', '-t', 'commit', '-w', '--stdin'], rewrittenCommit(body, tree, parents));
    commits.set(sha!, written);
    treeOf.set(written, tree);
  });
  return { commits, read: order.length, written: treeOf.size };
}
