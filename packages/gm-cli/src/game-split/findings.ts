import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { libraryMatches } from '@ogm/asset-cards';
import { explicitSecret } from '@ogm/commit/local-boundary';
import type { SplitGit } from './git.js';

export type Finding = { path: string; detail: string };

const CODE = /\.(?:[cm]?[jt]sx?|json|py|sh|html|css|lua|ya?ml)$/iu;
const RELATIVE = /(['"`])((?:\.\.?\/)*\.\.\/[^'"`\n]*)\1/gu;
/* Scripts and settings name paths without quotes of their own. */
const SETTINGS = /^(?:package|tsconfig[\w.-]*)\.json$/u;
const UNQUOTED = /()((?:\.\.\/)+[^\s'"]*)/gu;
/* The core pin and the lockfile. */
const GENERATED = /^(?:pnpm-lock\.yaml|vendor\/.*|\.aiur\/.*)$/u;

export type TreeFile = { mode: string; path: string; sha: string; size: number };

export function treeFiles(git: SplitGit, ref: string): TreeFile[] {
  return git
    .bytes(['ls-tree', '-r', '-l', '-z', ref])
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [, mode, sha, size, path] = /^(\d+) \w+ ([0-9a-f]+) +(\d+|-)\t([\s\S]+)$/u.exec(line)!;
      return { mode: mode!, sha: sha!, size: Number(size) || 0, path: path! };
    });
}

/** Paths in the game's code that lead out of its folder, and ones that spell out its old place in the shared repo. */
export function outsideReferences(
  git: SplitGit,
  ref: string,
  slug: string,
): { outside: Finding[]; oldPaths: Finding[] } {
  const outside: Finding[] = [];
  const oldPaths: Finding[] = [];
  const oldPath = new RegExp(`(?:games|docs)/${slug}/[\\w./-]*`, 'u');
  const leaves = (path: string, target: string) => posix.join(posix.dirname(path), target).startsWith('..');
  for (const { mode, path, sha } of treeFiles(git, ref)) {
    if (mode === '120000') {
      const target = git.text(['cat-file', 'blob', sha]);
      if (target.startsWith('/') || leaves(path, target)) outside.push({ path, detail: `a link to ${target}` });
      continue;
    }
    if (!CODE.test(path) || GENERATED.test(path) || path.startsWith('docs/')) continue;
    git
      .bytes(['cat-file', 'blob', sha])
      .toString('utf8')
      .split('\n')
      .forEach((line, index) => {
        const place = `${path}:${index + 1}`;
        /* `new URL('../', import.meta.resolve('pkg'))` walks up a package, not this repository. */
        for (const [, , target] of line.includes('import.meta.resolve(')
          ? []
          : line.matchAll(SETTINGS.test(path) ? UNQUOTED : RELATIVE))
          /* The core pin replaces the shared vendor/core. */
          if (leaves(path, target!) && !/^[./]+\/vendor\/core\//u.test(target!))
            outside.push({ path: place, detail: target! });
        const old = path.endsWith('.json') ? undefined : oldPath.exec(line)?.[0];
        if (old && !old.startsWith(`docs/${slug}/`)) oldPaths.push({ path: place, detail: old });
      });
  }
  return { outside, oldPaths };
}

/** Secrets and pack files anywhere in the new history. The history is what a private repository would now also hold. */
export async function historyFindings(git: SplitGit, assetsRoot: string | null) {
  const named = new Map<string, string>();
  for (const line of git.text(['rev-list', '--objects', '--all']).split('\n')) {
    const at = line.indexOf(' ');
    if (at > 0 && at < line.length - 1) named.set(line.slice(0, at), line.slice(at + 1));
  }
  const types = git.text(['cat-file', '--batch-check=%(objectname) %(objecttype)'], [...named.keys(), ''].join('\n'));
  const blobs = types.split('\n').flatMap((line) => (line.endsWith(' blob') ? [line.split(' ')[0]!] : []));
  const secrets: Finding[] = git
    .bytes(['log', '--all', '--format=%H%n%an%n%cn%n%B%x00'])
    .toString('utf8')
    .split('\0')
    .filter(explicitSecret)
    .map((entry) => ({ path: `commit ${entry.trim().slice(0, 12)}`, detail: 'a credential in the commit message' }));
  const binaries = new Map<string, { path: string; size: number }>();
  for (const sha of blobs) {
    const path = named.get(sha)!;
    const content = git.bytes(['cat-file', 'blob', sha]);
    if (content.includes(0)) {
      if (!path.startsWith('vendor/core/'))
        binaries.set(createHash('sha256').update(content).digest('hex'), { path, size: content.length });
    } else if (explicitSecret(content.toString('utf8')))
      secrets.push({ path, detail: `a credential in blob ${sha.slice(0, 12)}` });
  }
  if (!assetsRoot) return { secrets, packFiles: null };
  const sizes = new Set([...binaries.values()].map(({ size }) => size));
  /* Every installed file is compared; the empty set only skips checking the catalogue's own counts. */
  const matches = binaries.size
    ? await libraryMatches(assetsRoot, new Set(binaries.keys()), sizes, [], new Set())
    : new Set<string>();
  const packFiles = [...matches].map((hash) => ({
    path: binaries.get(hash)!.path,
    detail: `the same bytes as a library file (sha256 ${hash.slice(0, 12)})`,
  }));
  return { secrets, packFiles };
}
