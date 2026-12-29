/*
 * What `gm publish` does differently for code from outside the studio (#4698): a change that somebody handed in, and
 * every later build of a game that ever took one. Such code may do anything the sandbox lets it, so it gets the game's
 * folder and its dependencies and nothing else, and it never sees the original of a licensed asset.
 */
import { mkdirSync, rmSync } from 'node:fs';

import { AssetsLockSchema } from '@ogm/contracts';

import { CommandError } from './command.js';
import { readLock } from './lock.js';
import { publishBuildArgs } from './publish-build-args.js';
import { publishChildEnv } from './publish-sandbox.js';

/** The host's own commands for such a build: git runs no hook of the tree it checks out. */
export const closedChildEnv = (
  env: Record<string, string | undefined> | undefined,
): Record<string, string | undefined> => ({
  ...publishChildEnv(env),
  ...{ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/dev/null' },
});

/** Before anything of the game has run: from here on there is no original left that it could read. */
export function dropOriginals(staged: string, buildEnv: Record<string, string>): void {
  rmSync(staged, { recursive: true, force: true });
  mkdirSync(staged);
  /* Empty, not deleted: the host's own folders would show through. */
  for (const name of ['OGM_ASSETS_ROOT', 'OGM_PUBLISH_STAGED_ASSETS', 'OGM_BLOB_ROOT']) buildEnv[name] = '';
}

/**
 * An install that runs nothing of the game or of a package, and copies the packages: a hard link into the shared store
 * would let the game's build rewrite what every other game installs.
 */
export const closedInstallArgs = (npm: boolean): string[] =>
  npm ? ['--ignore-scripts'] : ['--ignore-scripts', '--ignore-pnpmfile', '--config.package-import-method=copy'];

/**
 * Takes the studio's own step out of a build script: `gm build assets --tier mobile && vite build` becomes the assets to
 * convert and what is left for the game to do. The studio's `gm` does the first part, so that the originals are gone
 * before anything of the game runs. A script that calls it in another way finds no originals and fails.
 */
export function splitAssetBuild(script: string): { assets: string[][]; rest: string } {
  const assets: string[][] = [];
  const rest = script.split('&&').filter((step) => {
    const found = /^\s*gm build assets((?:\s+[\w./,=-]+)*)\s*$/u.exec(step);
    if (found) assets.push(found[1]!.split(/\s+/u).filter(Boolean));
    return !found;
  });
  return { assets, rest: rest.join('&&').trim() };
}

/** The game's own part of its build, with the flags that `gm publish` gives every build. */
export function closedBuildArgs(script: string, standalone: boolean, npm: boolean): string[] {
  const { assets, rest } = splitAssetBuild(script);
  if (!assets.length) return publishBuildArgs(script, standalone, npm);
  const flags = npm ? [] : publishBuildArgs(rest, true, false).slice(2);
  const command = [rest || 'true', ...(rest ? flags : [])].join(' ');
  return npm ? ['exec', '--offline', '-c', command] : ['exec', 'sh', '-c', command];
}

/** One build for the outside, and what may be said about it to whoever handed the change in. */
export class OutsideWork {
  check = 'studio build';
  /** Whether what is said now comes from the studio alone; output of the game's code could carry anything it read. */
  safe = true;
  #said: string[] = [];

  constructor(
    readonly kind: 'preview' | 'publish',
    readonly upload: (archive: Buffer) => Promise<void>,
  ) {}

  /** The check under way, which gets the blame for a failure that names none. */
  at(check: string, safe: boolean): void {
    Object.assign(this, { check, safe });
    this.#said = [];
  }

  refused(check: string): void {
    this.check = check;
  }

  say(line: string): void {
    this.#said.push(line);
  }

  /** Why the build was refused, without a path of the host. Nothing once code of the game has run. */
  refusal(error?: unknown): { check: string; detail?: string } {
    const { check } = this;
    if (!this.safe) return { check };
    const text = [...this.#said, ...(error instanceof Error ? [error.message] : [])].join('\n');
    const detail = text
      .replace(/(?<![\w.])\/(?:[^\s/:;,'"]+\/)+/gu, '')
      .trim()
      .slice(0, 2_000);
    return { check, ...(detail ? { detail } : {}) };
  }
}

/**
 * A build holds most assets converted, but a font as the file it is, and a blob is named by its hash alone, with rights
 * that the game itself wrote down. So a change from outside cannot bring one along: its preview would hand out an
 * original of the library. What main lists already is in the released game.
 */
export async function assertNoNewOriginals(game: string, main: string): Promise<void> {
  const known = new Set<string>();
  try {
    for (const { sha256 } of AssetsLockSchema.parse(JSON.parse(main)).assets) known.add(sha256);
  } catch {
    /* A game without a list on main: everything is new. */
  }
  const lock = await readLock(game);
  const brought = (lock?.assets ?? []).filter(
    ({ source, path, sha256, rights }) =>
      !known.has(sha256) &&
      (source === 'blob' ||
        (source === 'library' && /\.(?:ttf|otf|woff2?)$/iu.test(path) && rights.redistribution !== 'free')),
  );
  if (brought.length)
    throw new CommandError(
      `the studio has to add these itself, as a preview would hand out the original: ${brought.map(({ id }) => id).join(', ')}`,
    );
}
