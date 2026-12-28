import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { env as hostEnv, kill, pid } from 'node:process';

import { CommandError, UsageError } from './command.js';
import { enclosingGame } from './layers.js';

/**
 * A folder in the checkout's git folder with one note for each link: no commit can hold it, an install does not remove
 * it, and it speaks for every game of the checkout, because games share installed packages.
 */
const NOTES = 'ogm-shared-links';
const KEPT = '.gm-installed';
/** Tells a linked copy from one that a later install put in its place. */
const MARK = '.gm-shared-link';
/** What a game imports. The tools that refuse below are not among them. */
const NAME = /^@(?:gm\/[a-z0-9][a-z0-9-]*|ogm\/(?:contracts|iframe-bridge))$/u;

/** The installed package and the game it was linked in, both from the root of the checkout, which may move. */
type Note = { name: string; from: string; folder: string; game: string };
type Manifest = Partial<Record<'dependencies' | 'optionalDependencies' | 'peerDependencies', Record<string, string>>>;

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const isFolder = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

function git(folder: string, ...args: string[]): string | null {
  try {
    /* A hook's git variables would name another repository. */
    const env = Object.fromEntries(Object.entries(hostEnv).filter(([name]) => !name.startsWith('GIT_')));
    const stdio: ['ignore', 'pipe', 'ignore'] = ['ignore', 'pipe', 'ignore'];
    return execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', env, stdio, maxBuffer: 1 << 28 }).trim();
  } catch {
    return null;
  }
}
const isIgnored = (root: string, path: string) => git(root, 'check-ignore', '--quiet', path) !== null;

/** Only a folder in no repository has no links; every other failure of git is one. A sandbox may mount an empty `.git`. */
function inRepository(folder: string): boolean {
  const git = join(folder, '.git');
  if (existsSync(git) && (!isFolder(git) || readdirSync(git).length > 0)) return true;
  return dirname(folder) !== folder && inRepository(dirname(folder));
}

type Checkout = { root: string; notes: string };
function checkoutOf(folder: string): Checkout | null {
  const [root, gitFolder] = git(folder, 'rev-parse', '--show-toplevel', '--absolute-git-dir')?.split('\n') ?? [];
  if (root && gitFolder) return { root: realpathSync(root), notes: join(gitFolder, NOTES) };
  if (inRepository(folder)) throw new CommandError(`git cannot read the checkout that holds ${folder}`);
  return null;
}

function readNotes({ notes }: Checkout): (Note & { file: string })[] {
  return (existsSync(notes) ? readdirSync(notes) : []).map((name) => {
    const file = join(notes, name);
    try {
      const note = readJson<Note>(file);
      if ([note.name, note.from, note.folder, note.game].every((value) => typeof value === 'string'))
        return { ...note, file };
    } catch {
      /* Reported below. */
    }
    throw new CommandError(`${file} is damaged; delete node_modules and every dist of this checkout, then ${notes}`);
  });
}

/** For every command that vouches for a game or makes something of it that leaves this machine. */
export function refuseSharedLinks(folder: string): void {
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return;
  const real = realpathSync(folder);
  const checkout = checkoutOf(real);
  const noted = checkout && existsSync(checkout.notes) ? readNotes(checkout).map(({ name }) => name) : null;
  const names = noted ?? [real, enclosingGame(real)].flatMap((game) => (game ? strayLinks(game) : []));
  if (noted || names.length)
    throw new UsageError(
      `${[...new Set(names)].join(', ') || 'a shared package'} is a local build in ${checkout?.root ?? real}, not the pinned version`,
      noted ? 'gm shared unlink' : 'delete node_modules and dist here, then pnpm install --offline',
    );
}

/** Linked copies that came here without their note, such as a node_modules copied into another worktree. */
function strayLinks(game: string): string[] {
  return ['@gm', '@ogm'].flatMap((scope) => {
    const folder = join(game, 'node_modules', scope);
    return (existsSync(folder) ? readdirSync(folder) : [])
      .filter((name) => existsSync(join(folder, name, MARK)))
      .map((name) => `${scope}/${name}`);
  });
}

function isRunning(owner: number): boolean {
  try {
    return kill(owner, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** One link or unlink at a time. A lock whose process is gone was left by an interruption. */
function lockCheckout({ notes }: Checkout): () => void {
  const lock = `${notes}.lock`;
  const take = () => {
    try {
      writeFileSync(lock, String(pid), { flag: 'wx' });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      return false;
    }
  };
  if (!take()) {
    const owner = Number(readFileSync(lock, 'utf8'));
    if (!(owner > 0) || isRunning(owner))
      throw new CommandError(
        `another gm shared command works on this checkout (process ${owner || 'unknown'}, ${lock})`,
      );
    rmSync(lock, { force: true });
    if (!take()) throw new CommandError('another gm shared command works on this checkout');
  }
  return () => rmSync(lock, { force: true });
}

/** An installed package may be replaced only inside this checkout's node_modules, where git sees nothing. */
function assertInstalled({ root }: Checkout, folder: string): void {
  const parent = dirname(folder);
  if (
    !folder.startsWith(root + sep) ||
    !folder.slice(root.length).includes(`${sep}node_modules${sep}`) ||
    (existsSync(parent) && realpathSync(parent) !== parent)
  )
    throw new UsageError(`${folder} is not a package installed in this checkout`, 'change it where it is');
  if (!isIgnored(root, folder))
    throw new UsageError(`git does not ignore ${folder}`, 'add node_modules/ to .gitignore');
}

function assertSameDependencies(name: string, built: Manifest, before: Manifest): void {
  /* Core's own packages are peers of one build; their versions differ in every build. */
  const all = ({ dependencies, optionalDependencies, peerDependencies }: Manifest) =>
    Object.entries({ ...peerDependencies, ...optionalDependencies, ...dependencies }).map(([dependency, version]) =>
      /^@o?gm\//u.test(dependency) ? dependency : `${dependency}@${version}`,
    );
  const known = new Set(all(before));
  const added = all(built).filter((dependency) => !known.has(dependency));
  if (added.length)
    throw new CommandError(
      `${name} now needs ${added.join(', ')}, which a link cannot install; merge it and pin it in the game instead`,
    );
}

/** Moves a folder out of the way before it is deleted, so that an interruption never leaves half a package in place. */
function discard(folder: string): void {
  if (!existsSync(folder)) return;
  const aside = mkdtempSync(join(dirname(folder), '.gm-discard-'));
  renameSync(folder, join(aside, 'old'));
  rmSync(aside, { recursive: true });
}

/** Every folder of the checkout that can hold a game, wherever it lies. */
function packageFolders(root: string): string[] {
  const listed = git(
    root,
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    ':(glob)**/package.json',
  );
  if (listed === null) throw new CommandError(`git cannot list the games of ${root}`);
  return [...new Set(['package.json', ...listed.split('\0').filter(Boolean)])]
    .map((path) => dirname(join(root, path)))
    .filter((folder) => isFolder(folder) && realpathSync(folder) === folder);
}

/** Vite keeps its own copy of a package for development. */
function forgetDevelopmentCopies(root: string): void {
  for (const folder of packageFolders(root)) {
    const copy = join(folder, 'node_modules', '.vite');
    if (isFolder(join(folder, 'node_modules')) && isFolder(copy)) rmSync(copy, { recursive: true });
  }
}

/**
 * Builds a package in a local checkout and puts the result where the game's installed one is, so the game and every
 * package beside it use one copy with the game's own engine. No tracked file changes.
 */
export async function linkShared(game: string, name: string, from: string): Promise<void> {
  if (!NAME.test(name)) throw new UsageError(`${name} is no shared package of a game`, 'name one as @gm/<name>');
  const checkout = checkoutOf(game);
  if (!checkout) throw new UsageError(`${game} is not in a git checkout`, 'run this in a checkout of the game');
  const path = join(game, 'node_modules', name);
  if (!existsSync(path)) throw new UsageError(`${name} is not installed in ${game}`, 'pnpm install --offline');
  const folder = realpathSync(path);
  assertInstalled(checkout, folder);
  const kept = `${folder}${KEPT}`;
  const release = lockCheckout(checkout);
  const isLinked = existsSync(join(folder, MARK));
  const scratch = mkdtempSync(join(dirname(folder), '.gm-link-'));
  try {
    const { stageLocalPackage } = await import('@ogm/game-repo-template/local-package');
    const built = await stageLocalPackage(from, name, scratch).catch((error: unknown) => {
      throw new CommandError(`nothing linked: ${error instanceof Error ? error.message : String(error)}`);
    });
    const pinned = readJson<Manifest>(join(isLinked ? kept : folder, 'package.json'));
    assertSameDependencies(name, readJson<Manifest>(join(built, 'package.json')), pinned);
    writeFileSync(join(built, MARK), '');
    /* First the note: whatever happens next, the checkout is refused until unlink has cleaned it. */
    const note: Note = {
      name,
      from,
      folder: relative(checkout.root, folder),
      game: relative(checkout.root, realpathSync(game)),
    };
    mkdirSync(checkout.notes, { recursive: true });
    const id = createHash('sha256').update(note.folder).digest('hex').slice(0, 32);
    writeFileSync(join(checkout.notes, `${id}.json`), `${JSON.stringify(note, null, 2)}\n`);
    if (isLinked) discard(folder);
    else {
      discard(kept);
      renameSync(folder, kept);
    }
    renameSync(built, folder);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    release();
  }
  forgetDevelopmentCopies(checkout.root);
}

/** Puts the pinned packages back and drops what may have been built with the linked ones. Returns what was linked. */
export function unlinkShared(folder: string): string[] {
  const checkout = checkoutOf(folder);
  if (!checkout || !existsSync(checkout.notes)) return [];
  const release = lockCheckout(checkout);
  try {
    return restore(checkout);
  } finally {
    release();
  }
}

function restore(checkout: Checkout): string[] {
  const notes = readNotes(checkout);
  for (const note of notes) {
    const linked = join(checkout.root, note.folder);
    const kept = `${linked}${KEPT}`;
    if (existsSync(linked) || existsSync(kept)) assertInstalled(checkout, linked);
    const isLinked = existsSync(join(linked, MARK));
    if (existsSync(join(kept, MARK)) || (isLinked && !isFolder(kept)))
      throw new CommandError(`the pinned ${note.name} is gone; delete node_modules, install again and repeat this`);
    if (!isFolder(kept)) continue;
    if (existsSync(linked) && !isLinked) discard(kept);
    else {
      discard(linked);
      renameSync(kept, linked);
    }
  }
  forgetDevelopmentCopies(checkout.root);
  const games = [...packageFolders(checkout.root), ...notes.map(({ game }) => join(checkout.root, game))];
  for (const build of new Set(games.map((game) => join(game, 'dist')))) {
    if (!lstatSync(build, { throwIfNoEntry: false })) continue;
    if (!isFolder(build) || !isIgnored(checkout.root, build))
      throw new CommandError(`${build} may hold the linked code; delete it and run gm shared unlink again`);
    rmSync(build, { recursive: true });
  }
  for (const { file } of notes) rmSync(file);
  rmdirSync(checkout.notes);
  return [...new Set(notes.map(({ name }) => name))];
}
