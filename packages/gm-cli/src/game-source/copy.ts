import {
  copyFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { UsageError, type GmContext } from '../command.js';
import { splitGit } from '../game-split/git.js';

// A game's source on this computer, as `gm game open` made it (#4695): a git repository of its own that knows no other
// one. The source of the app is a commit in it, so the agent's work is what differs from that commit.

const StateSchema = z.object({
  v: z.literal(1),
  app: z.string(),
  gameId: z.string(),
  slug: z.string(),
  /** The commit of the game that the app gave, and the local commit with its files. */
  commit: z.string(),
  source: z.string(),
  /** The change this copy handed in last; the next one replaces it while it is open. */
  change: z.number().optional(),
});
export type CopyState = z.infer<typeof StateSchema>;

const AUTHOR = { NAME: 'Open Game Maker', EMAIL: 'gm@localhost' };
const IDENTITY = Object.fromEntries(
  Object.entries(AUTHOR).flatMap(([name, value]) => [
    [`GIT_AUTHOR_${name}`, value],
    [`GIT_COMMITTER_${name}`, value],
  ]),
);
/** Hooks and signing keys of the user are not for the commits that `gm` makes. */
export const QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false'];

export const gitIn = (ctx: GmContext, folder: string, own: Record<string, string> = {}) =>
  splitGit(folder, (ctx.env ?? {}) as NodeJS.ProcessEnv, { ...IDENTITY, GIT_DEFAULT_HASH: 'sha1', ...own });

export type Copy = CopyState & { root: string; gitDir: string; git: ReturnType<typeof gitIn> };

const STATE = 'ogm-source.json';

export function saveState(copy: Pick<Copy, 'gitDir'>, state: CopyState): void {
  const path = join(copy.gitDir, STATE);
  writeFileSync(`${path}.next`, `${JSON.stringify(StateSchema.parse(state))}\n`);
  renameSync(`${path}.next`, path);
}

/** The opened copy that holds `folder`, if one does. */
export function copyAt(ctx: GmContext, folder: string): Copy | undefined {
  if (!existsSync(folder)) return undefined;
  const at = gitIn(ctx, folder);
  if (!at.ok(['rev-parse', '--show-toplevel'])) return undefined;
  const root = realpathSync(at.text(['rev-parse', '--show-toplevel']));
  const gitDir = at.text(['rev-parse', '--absolute-git-dir']);
  const path = join(gitDir, STATE);
  if (!existsSync(path)) return undefined;
  const state = StateSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!state.success) throw new UsageError(`cannot read ${path}`, 'gm game open <game> --dir <a new folder>');
  return { ...state.data, root, gitDir, git: gitIn(ctx, root) };
}

/** Files that a merge left for the agent to put together. */
export const unmerged = ({ git }: Copy): string[] => [
  ...new Set(
    git
      .bytes(['ls-files', '-u', '-z'])
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .map((line) => line.slice(line.indexOf('\t') + 1)),
  ),
];

export function requireMerged(copy: Copy): void {
  const left = unmerged(copy);
  if (left.length > 0)
    throw new UsageError(
      `both sides changed ${left.join(', ')}`,
      'put the two versions together in each file, git add it, then run this again',
    );
}

export const mergeHead = ({ git }: Copy): string | undefined =>
  git.ok(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']) ? git.text(['rev-parse', 'MERGE_HEAD']) : undefined;

/** Whether the files here were made on the source the copy names. After a given-up merge they were not. */
export const onSource = (copy: Copy): boolean =>
  copy.git.ok(['merge-base', '--is-ancestor', copy.source, 'HEAD']) || mergeHead(copy) === copy.source;

export type Difference = { path: string; mode: string; sha: string; removed: boolean };

/** What the files in the folder change in the source, committed or not. The agent's own index stays as it is. */
export function differences(ctx: GmContext, copy: Copy): Difference[] {
  const index = join(copy.gitDir, 'ogm-index');
  const own = join(copy.gitDir, 'index');
  copyFileSync(own, index);
  /* Git reads a file again that is not older than its index. A newer copy would hide an edit made in that second. */
  const written = Math.floor(statSync(own).mtimeMs / 1000);
  utimesSync(index, written, written);
  const git = gitIn(ctx, copy.root, { GIT_INDEX_FILE: index });
  git.bytes(['add', '--all', '--', ':/']);
  const fields = git
    .bytes(['diff-index', '--cached', '-r', '-z', '--no-renames', copy.source])
    .toString('utf8')
    .split('\0');
  const found: Difference[] = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [, mode, , sha, status] = fields[at]!.split(' ');
    found.push({ path: fields[at + 1]!, mode: mode!, sha: sha!, removed: status === 'D' });
  }
  return found;
}

/** Where the folder of another game can fetch the work here from, as one commit on the source. */
export const WORK = 'refs/ogm/work';
/** Call it after `differences`, which reads the files of the folder. */
export function keepWork(ctx: GmContext, copy: Copy, title: string): void {
  const git = gitIn(ctx, copy.root, { GIT_INDEX_FILE: join(copy.gitDir, 'ogm-index') });
  const commit = git.text([...QUIET, 'commit-tree', git.text(['write-tree']), '-p', copy.source, '-m', title]);
  git.bytes(['update-ref', WORK, commit]);
}

/** The contents of git objects, in the order asked for. */
export function contentsOf({ git }: Copy, shas: string[]): Buffer[] {
  if (shas.length === 0) return [];
  const all = git.bytes(['cat-file', '--batch'], `${shas.join('\n')}\n`);
  let at = 0;
  return shas.map(() => {
    const end = all.indexOf(10, at);
    const size = Number(all.toString('utf8', at, end).split(' ')[2]);
    at = end + 1 + size + 1;
    return all.subarray(end + 1, end + 1 + size);
  });
}
