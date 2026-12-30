import { existsSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { renderInstanceTemplate } from '@ogm/game-repo-template';

import { requireCredential } from '../account/client.js';
import { plain } from '../account/sign-in.js';
import { gameId } from '../account/tickets.js';
import { EXIT, UsageError, type GmContext } from '../command.js';
import { isEmptyDirectory } from '../filesystem.js';
import { CORE, readCore, vendorCore } from '../start-game.js';
import { copyAt, gitIn, mergeHead, onSource, QUIET, requireMerged, saveState, unmerged, type Copy } from './copy.js';
import { commitSource, downloadSource, withheldPaths, type Source } from './source.js';

/** What tools and people leave in a game's folder. A game in a shared repository has its ignore rules outside of it. */
const LEFT_OUT = [
  'node_modules/',
  '.pnpm-store/',
  'dist/',
  'assets-local/',
  'shots/',
  'test-results/',
  '.gm/',
  '*.tsbuildinfo',
  '.DS_Store',
  '.env',
  '.env.*',
  '!.env.example',
  ...['.claude', '.codex', '.agents'].map((client) => `${client}/skills/gm-*`),
];
const LOCKS = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock'];
const WORKSPACE = ['.npmrc', 'package.json', 'pnpm-workspace.yaml', 'tsconfig.base.json'];

/** A game whose lockfile and workflows are not in its folder shares its repository, which has them, with other games. */
function sharesRepository({ manifest: { files } }: Source): boolean {
  const has = (path: string) => files.some((file) => file.path === path);
  return has('package.json') && !LOCKS.some(has) && !files.some(({ path }) => path.startsWith('.github/'));
}

/** The folder around such a game, as the studio has one, so that it installs, builds and tests here. */
function writeWorkspace(folder: string, coreDir: string): void {
  const core = existsSync(join(coreDir, 'core.json')) ? readCore(coreDir) : undefined;
  for (const { path, content } of renderInstanceTemplate().files) {
    if (!WORKSPACE.includes(path)) continue;
    const overrides = Object.entries(core?.packages ?? {}).map(([name, { file }]) => [name, `file:${file}`]);
    const text =
      path === 'package.json'
        ? `${JSON.stringify({ ...JSON.parse(content), pnpm: { overrides: Object.fromEntries(overrides) } }, null, 2)}\n`
        : content;
    writeFileSync(join(folder, path), text);
  }
  if (core) vendorCore(coreDir, core, folder);
}

function writeGame(ctx: GmContext, root: string, app: string, source: Source): void {
  mkdirSync(root, { recursive: true });
  const git = gitIn(ctx, root);
  git.bytes(['init', '--quiet', '--initial-branch=main', '--template=', '.']);
  const gitDir = join(root, '.git');
  mkdirSync(join(gitDir, 'info'), { recursive: true });
  writeFileSync(join(gitDir, 'info/exclude'), `${LEFT_OUT.join('\n')}\n`);
  /* Every file is handed back with the bytes it came with, whatever this computer's git would do to it. */
  writeFileSync(join(gitDir, 'info/attributes'), '* -text -ident -filter !working-tree-encoding\n');
  const { gameId, slug, commit } = source.manifest;
  const made = commitSource(ctx, { root, gitDir }, source);
  git.bytes([...QUIET, 'reset', '--quiet', '--hard', made]);
  saveState({ gitDir }, { v: 1, app, gameId, slug, commit, source: made });
}

/** A copy belongs to the app it came from; another app may have another game by the same name. */
export function requireSameApp(ctx: GmContext, { app }: Copy): void {
  const current = requireCredential(ctx).app;
  if (current !== app)
    throw new UsageError(`this source is from ${app}, and you are signed in at ${current}`, 'gm logout, then gm login');
}

function tellWithheld(ctx: GmContext, { manifest }: Source): void {
  const paths = withheldPaths(manifest);
  if (paths.length === 0) return;
  const shown = paths.slice(0, ctx.limit).map(plain).join(', ');
  const more = paths.length > ctx.limit ? ` and ${paths.length - ctx.limit} more` : '';
  ctx.out(`stay at the studio by their licence, so they are missing here: ${shown}${more}`);
}

/** Puts the work in the copy on the game as it is on main now. */
async function catchUp(ctx: GmContext, copy: Copy): Promise<number> {
  requireSameApp(ctx, copy);
  requireMerged(copy);
  const source = await downloadSource(ctx, copy.gameId);
  const { commit, slug } = source.manifest;
  const now: Copy = { ...copy, commit, slug };
  if (commit !== copy.commit) {
    now.source = commitSource(ctx, copy, source, copy.source);
    saveState(copy, now);
  }
  const answer = (state: 'current' | 'moved' | 'conflict', files: string[] = []) => {
    if (ctx.json) ctx.out(JSON.stringify({ state, folder: copy.root, commit, conflicts: files }));
    ctx.emit('game.open', { state });
  };
  if (onSource(now)) {
    answer('current');
    if (!ctx.json) ctx.out(`${plain(slug)} in ${copy.root} is on main as it is now (${commit.slice(0, 12)})`);
    return EXIT.ok;
  }
  const { git } = copy;
  if (mergeHead(copy) !== undefined || git.text(['status', '--porcelain', '--untracked-files=normal']) !== '') {
    git.bytes(['add', '--all', '--', ':/']);
    git.bytes([...QUIET, 'commit', '--quiet', '--no-verify', '--allow-empty', '-m', 'Work before main moved']);
  }
  const message = `Catch up with main at ${commit.slice(0, 12)}`;
  let conflicts: string[] = [];
  try {
    git.bytes([
      ...QUIET,
      'merge',
      '--quiet',
      '--ff',
      '--commit',
      '--no-edit',
      '--no-verify',
      '-m',
      message,
      now.source,
    ]);
  } catch (error) {
    conflicts = unmerged(copy);
    if (conflicts.length === 0) throw error;
  }
  answer(conflicts.length > 0 ? 'conflict' : 'moved', conflicts);
  if (ctx.json) return conflicts.length > 0 ? EXIT.failed : EXIT.ok;
  ctx.out(`main moved; your work in ${copy.root} is now on ${commit.slice(0, 12)}, and is kept in git there`);
  tellWithheld(ctx, source);
  if (conflicts.length === 0) {
    ctx.out('next: test the game again, then gm change submit');
    return EXIT.ok;
  }
  ctx.out(`changed on both sides, with both versions marked in the file: ${conflicts.map(plain).join(', ')}`);
  ctx.out('next: put the two versions together in each, git add it, test the game, then gm change submit');
  return EXIT.failed;
}

export type OpenOptions = { core?: string };

/** `gm game open`: the source of a game here, or, where it is open already, the way to catch up with main. */
export async function openGame(
  ctx: GmContext,
  args: string[],
  flags: Record<string, unknown>,
  { core = CORE }: OpenOptions = {},
): Promise<number> {
  const [name] = args;
  if (args.length > 1) throw new UsageError('gm game open takes one game', 'gm whoami lists your games');
  if (!gitIn(ctx, ctx.cwd).ok(['--version']))
    throw new UsageError('gm game open needs git', 'install it from https://git-scm.com');
  const { app } = requireCredential(ctx);
  const here = copyAt(ctx, ctx.cwd);
  if (!name) {
    if (here) return catchUp(ctx, here);
    throw new UsageError('which game? this folder holds none that gm opened', 'gm whoami, then gm game open <game>');
  }
  const id = await gameId(ctx, name);
  if (here?.gameId === id && flags.dir === undefined) return catchUp(ctx, here);

  const folder = resolve(ctx.cwd, typeof flags.dir === 'string' ? flags.dir : name);
  if (existsSync(folder) && !isEmptyDirectory(folder)) {
    const opened = [folder, join(folder, 'games', name)]
      .map((path) => copyAt(ctx, path))
      .find((copy) => copy?.gameId === id);
    if (opened) return catchUp(ctx, opened);
    throw new UsageError(`${folder} is not empty`, `gm game open ${name} --dir <a new folder>`);
  }
  const source = await downloadSource(ctx, id);
  const shared = sharesRepository(source);
  const inside = shared ? join('games', name) : '.';
  mkdirSync(dirname(folder), { recursive: true });
  const staging = mkdtempSync(join(dirname(folder), '.gm-open-'));
  try {
    if (shared) writeWorkspace(staging, core);
    writeGame(ctx, join(staging, inside), app, source);
    if (existsSync(folder)) rmdirSync(folder);
    renameSync(staging, folder);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }

  const root = join(folder, inside);
  const { manifest } = source;
  ctx.emit('game.open', { state: 'opened', files: manifest.files.length });
  if (ctx.json) {
    ctx.out(
      JSON.stringify({ state: 'opened', folder: root, commit: manifest.commit, withheld: withheldPaths(manifest) }),
    );
    return EXIT.ok;
  }
  ctx.out(`opened ${plain(manifest.slug)} at ${manifest.commit.slice(0, 12)} in ${root}`);
  tellWithheld(ctx, source);
  if (shared) {
    ctx.out('this game shares its repository; the folder around it is only for this computer and is never handed in');
    if (!existsSync(join(core, 'core.json')))
      ctx.out('this gm carries no game packages, so pnpm install needs a registry that has them');
  }
  ctx.out('next:');
  for (const step of [`cd ${relative(ctx.cwd, root) || '.'}`, 'pnpm install', 'pnpm test', 'pnpm dev'])
    ctx.out(`  ${step}`);
  ctx.out('  gm change submit --title "<what changed>"');
  ctx.out('read: gm skills show gm-editor');
  return EXIT.ok;
}
