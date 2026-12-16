import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { normalizeImportUrl } from '@ogm/contracts';
import type { Db } from '@ogm/db';

import type { GameRow } from '../games/games.js';
import { HttpError } from '../app/errors.js';
import { sceneCheckout } from '../scenes/identity.js';
import { contained } from '../scenery/source.js';
import { withCheckoutSlot } from './checkout-limit.js';

const exec = promisify(execFile);
const shaPattern = /^[a-f0-9]{40}$/u;

async function git(root: string, ...args: string[]): Promise<string> {
  const result = await exec('git', ['-C', root, ...args], {
    timeout: 5_000,
    maxBuffer: 256 * 1024,
  });
  return result.stdout.trim();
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
  allowLocalRecord = false,
): Promise<{ upstream: string; revision: string } | undefined> {
  const checkout = sceneCheckout(db, game);
  if (!checkout || !game.githubOwner || !game.githubRepo) return undefined;
  return withCheckoutSlot(async () => {
    try {
      const base = await realpath(checkout.checkout);
      const root = await contained(base, checkout.path);
      if ((await realpath(await git(base, 'rev-parse', '--show-toplevel'))) !== base) return undefined;
      const origin = remoteRepository(await git(base, 'remote', 'get-url', 'origin'));
      const repository = `${game.githubOwner}/${game.githubRepo}`.toLowerCase();
      if (origin !== repository) return undefined;
      if (!allowLocalRecord) {
        const branch = await git(root, 'symbolic-ref', '--quiet', '--short', 'HEAD').catch((error: unknown) => {
          if (exitCode(error, 1)) return '';
          throw error;
        });
        if (branch !== 'main') return undefined;
      }
      const head = await git(root, 'rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}');
      if (!shaPattern.test(head)) return undefined;
      const prefix = await git(root, 'rev-parse', '--show-prefix');
      const recipePath = `${prefix}ogm.import-recipe.json`;
      const present = await git(base, 'ls-tree', '--name-only', '--full-tree', head, '--', recipePath);
      const recipe: unknown = present
        ? JSON.parse(await git(root, 'show', `${head}:${recipePath}`))
        : allowLocalRecord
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
      if (allowLocalRecord) {
        const ancestor = await git(root, 'merge-base', '--is-ancestor', source.revision, head)
          .then(() => true)
          .catch((error: unknown) => {
            if (exitCode(error, 1)) return false;
            throw error;
          });
        if (!ancestor) return undefined;
      }
      return { upstream, revision: source.revision };
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw new HttpError(503, 'checkout_unavailable');
    }
  });
}
