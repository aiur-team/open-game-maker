import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { gameSourcePath, normalizeImportUrl, ROOT_GAME_PATH } from '@ogm/contracts';
import type { Db } from '@ogm/db';

import type { GameRow } from '../games/games.js';
import { HttpError } from '../app/errors.js';
import { sceneCheckout } from '../scenes/identity.js';
import { withCheckoutSlot } from './checkout-limit.js';

const exec = promisify(execFile);
const shaPattern = /^[a-f0-9]{40}$/u;
const mainRef = 'refs/ogm/external-source/main';
const mainFetches = new Map<string, Promise<string>>();

async function git(root: string, ...args: string[]): Promise<string> {
  const result = await exec('git', ['-C', root, ...args], {
    timeout: 5_000,
    maxBuffer: 256 * 1024,
  });
  return result.stdout.trim();
}

/** Refresh only our ref. The shared game checkout also serves builds and other Git readers. */
async function fetchMainCommit(root: string): Promise<string> {
  const pending = mainFetches.get(root);
  if (pending) return pending;
  const fetch = exec(
    'git',
    [
      '-C',
      root,
      '-c',
      'credential.interactive=never',
      '-c',
      'core.hooksPath=/dev/null',
      'fetch',
      '--no-tags',
      '--no-prune',
      '--no-write-fetch-head',
      '--no-recurse-submodules',
      '--no-auto-maintenance',
      '--refmap=',
      'origin',
      `+refs/heads/main:${mainRef}`,
    ],
    { timeout: 15_000, maxBuffer: 256 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
  ).then(() => git(root, 'rev-parse', '--verify', '--end-of-options', `${mainRef}^{commit}`));
  mainFetches.set(root, fetch);
  try {
    return await fetch;
  } finally {
    mainFetches.delete(root);
  }
}

function exitCode(error: unknown, code: number): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function remoteRepository(remote: string): string | undefined {
  const match =
    /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z\d-]+\/[a-z\d._-]+)\/?$/iu.exec(
      remote,
    );
  return match?.[1]?.replace(/\.git$/iu, '').toLowerCase();
}

async function localRecord(base: string, repository: string): Promise<unknown> {
  const file = await open(join(base, '.git', 'ogm-import.json'), constants.O_RDONLY | constants.O_NOFOLLOW).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    },
  );
  if (!file) return undefined;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 128 * 1024) return undefined;
    const value: unknown = JSON.parse(await file.readFile('utf8'));
    if (!value || typeof value !== 'object' || !('fork' in value) || !('status' in value)) return undefined;
    const fork = value.fork;
    if (
      !fork ||
      typeof fork !== 'object' ||
      !('repository' in fork) ||
      typeof fork.repository !== 'string' ||
      fork.repository.toLowerCase() !== repository ||
      !['forked', 'building', 'built', 'failed'].includes(String(value.status))
    )
      return undefined;
    return value;
  } finally {
    await file.close();
  }
}

/** Read import provenance only from the registered checkout and its own repository. */
export async function committedImportSource(
  db: Db,
  game: GameRow,
): Promise<{ upstream: string; revision: string } | undefined> {
  const checkout = sceneCheckout(db, game);
  if (!checkout || !game.githubOwner || !game.githubRepo) return undefined;
  return withCheckoutSlot(async () => {
    try {
      const base = await realpath(checkout.checkout);
      if ((await realpath(await git(base, 'rev-parse', '--show-toplevel'))) !== base) return undefined;
      const standalone = checkout.path === ROOT_GAME_PATH;
      if (!standalone && !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/u.test(checkout.path)) return undefined;
      const origin = remoteRepository(await git(base, 'remote', 'get-url', 'origin'));
      const repository = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
      if (origin !== repository) return undefined;
      const head = standalone
        ? await git(base, 'rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}')
        : await fetchMainCommit(base);
      if (!shaPattern.test(head)) return undefined;
      const recipePath = gameSourcePath(checkout.path, 'ogm.import-recipe.json');
      const present = await git(base, 'ls-tree', '--name-only', '--full-tree', head, '--', recipePath);
      const recipe: unknown = present
        ? JSON.parse(await git(base, 'show', `${head}:${recipePath}`))
        : standalone
          ? await localRecord(base, repository)
          : undefined;
      if (!recipe || typeof recipe !== 'object' || !('upstream' in recipe)) return undefined;
      const source = recipe.upstream;
      if (!source || typeof source !== 'object' || !('repository' in source) || !('revision' in source))
        return undefined;
      if (
        typeof source.repository !== 'string' ||
        typeof source.revision !== 'string' ||
        !shaPattern.test(source.revision)
      )
        return undefined;
      let url: string;
      try {
        url = normalizeImportUrl(`https://github.com/${source.repository}/tree/${source.revision}`);
      } catch {
        return undefined;
      }
      const upstream = new URL(url).pathname.split('/').slice(1, 3).join('/');
      const ancestor = await git(base, 'merge-base', '--is-ancestor', source.revision, head)
        .then(() => true)
        .catch((error: unknown) => {
          if (exitCode(error, 1)) return false;
          throw error;
        });
      if (!ancestor) return undefined;
      return { upstream, revision: source.revision };
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw new HttpError(503, 'checkout_unavailable');
    }
  });
}
