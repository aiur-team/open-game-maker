import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { git, repositoryUrl, type Place } from './copy-history.js';

export type StudioCheckout = { path: string; commit: string };
export type StudioCheckouts = (gameId: string, place: Place) => Promise<StudioCheckout>;

/** Nothing in a game's repository may run here, or lead out of the checkout. */
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false', '-c', 'gc.auto=0'];

/**
 * Keeps `main` of games in a repository of their own checked out in the studio, beside the commits of their versions. The
 * editor reads their files there. The instance's shared repository has its own checkout.
 */
export function studioCheckouts(options: {
  dataDirectory: string;
  token(owner: string): Promise<string>;
  url?: (place: Place) => string;
}): StudioCheckouts {
  const directory = join(options.dataDirectory, 'commit', 'checkouts');
  const url = options.url ?? repositoryUrl;
  const running = new Map<string, Promise<StudioCheckout>>();

  async function update(gameId: string, place: Place): Promise<StudioCheckout> {
    const path = join(directory, gameId);
    const token = await options.token(place.owner);
    const fetchMain = async (at: string) => {
      const refs = ['main', 'branch/*'].map((name) => `+refs/heads/${name}:refs/remotes/origin/${name}`);
      await git(at, token, [...SAFE, 'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', url(place), ...refs]);
      const commit = await git(at, token, ['rev-parse', '--verify', 'refs/remotes/origin/main^{commit}']);
      const head = await git(at, token, ['rev-parse', '--verify', '--quiet', 'HEAD']).catch(() => undefined);
      if (head !== commit) await git(at, token, [...SAFE, 'checkout', '--quiet', '--force', '--detach', commit]);
      return commit;
    };
    if (existsSync(path)) return { path, commit: await fetchMain(path) };
    /* It gets its place only once it is whole. */
    const started = `${path}.new`;
    await rm(started, { recursive: true, force: true });
    await mkdir(started, { recursive: true, mode: 0o700 });
    await git(started, token, ['init', '--quiet']);
    const commit = await fetchMain(started);
    await rename(started, path);
    return { path, commit };
  }

  return (gameId, place) => {
    if (!/^[A-Za-z0-9_-]{1,128}$/u.test(gameId)) return Promise.reject(new Error('invalid game ID'));
    const current = running.get(gameId);
    if (current) return current;
    const next = update(gameId, place).finally(() => running.delete(gameId));
    running.set(gameId, next);
    return next;
  };
}
