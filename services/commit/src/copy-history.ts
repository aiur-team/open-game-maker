import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PastLeft } from '@ogm/contracts';

import { pastFindings, type NotForCopies } from './past-files.js';
import type { GitHubIdentity, GameRepository } from './types.js';

export type Place = { owner: string; name: string };
type Original = Place & Pick<GameRepository, 'visibility'> & { gameId: string; sha: string };
/** For a copy without the past: what of the release it goes without, and how its one commit is written. */
type Alone = { without: string[]; message: string; identity: GitHubIdentity };
export type CopyHistory = (
  from: Original,
  to: Place,
  alone: Alone,
) => Promise<{ sha: string; pastLeft?: PastLeft | undefined }>;

/** Outside refs/heads and refs/tags, so the push starts no workflow of the copy. */
const FORKED_FROM = 'refs/ogm/forked-from';
const TIMEOUT_MS = 5 * 60_000;
/** What an import copies at most, in kilobytes, by what GitHub says of it and by what arrives here. */
export const MAX_COPY_KB = 1_000_000;
const SIZE_CHECK_MS = 500;

/** Git's own environment, which also carries the credential: a command line would show it to every process. */
function gitEnvironment(token: string): Record<string, string> {
  // eslint-disable-next-line no-restricted-properties -- git needs PATH and the proxy settings; no value is read here
  const { env } = process;
  const passed = ['PATH', 'https_proxy', 'HTTPS_PROXY', 'no_proxy', 'NO_PROXY', 'SSL_CERT_FILE', 'GIT_SSL_CAINFO'];
  return {
    ...Object.fromEntries(passed.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]]))),
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    OGM_COPY_GIT_TOKEN: token,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0:
      '!f() { test "$1" = get || return 0; echo username=x-access-token; echo "password=$OGM_COPY_GIT_TOKEN"; }; f',
  };
}

/** Runs git as the App and gives what it prints. */
export function git(directory: string, token: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const limits = { timeout: TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024, ...(signal ? { signal } : {}) };
    const options = { cwd: directory, env: gitEnvironment(token), ...limits };
    execFile('git', args, options, (error, stdout, stderr) => {
      if (error === null) return resolve(stdout.trim());
      const verb = args.find((arg, at) => !arg.startsWith('-') && args[at - 1] !== '-c');
      reject(new Error(`git ${verb} failed: ${stderr.trim().split(/\r?\n/u).slice(-3).join(' ').slice(0, 400)}`));
    });
  });
}

export type GitAccess = {
  token(owner: string): Promise<string>;
  url?: (place: Place) => string;
  temporary?: () => string;
};

export const repositoryUrl = ({ owner, name }: Place) => `https://github.com/${owner}/${name}.git`;

/** Undefined when a copy may have everything before the release too. Its repository is always a private one. */
async function reasonToLeave(
  directory: string,
  { from, to, studio }: { from: Original; to: Place; studio: GitHubIdentity },
  lists: Lists,
): Promise<PastLeft | undefined> {
  /* Who reads a private repository follows from its account. */
  const readers = from.visibility !== 'public' && from.owner.toLowerCase() !== to.owner.toLowerCase();
  const [blocklist, names] = await Promise.all([lists.blocklist(), lists.names(from.gameId)]);
  if (!blocklist) return { why: 'unchecked', found: [] };
  const found = await pastFindings(directory, from.sha, {
    ...{ blocklist, names, studio },
    reviewed: lists.reviewed(from.gameId),
  });
  return found.length || readers ? { why: found.length ? 'found' : 'readers', found: found.slice(0, 100) } : undefined;
}

/** The files of the release in one commit with nothing before it. */
async function commitAlone(directory: string, sha: string, { without, message, identity }: Alone): Promise<string> {
  const run = (...args: string[]) => git(directory, '', args);
  await run('read-tree', sha);
  for (let at = 0; at < without.length; at += 500) {
    const paths = without.slice(at, at + 500).map((path) => `:(literal)${path}`);
    await run('--work-tree=.', 'rm', '--cached', '--force', '--quiet', '--', ...paths);
  }
  const author = ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`];
  return run(...author, 'commit-tree', await run('write-tree'), '-m', message);
}

type Lists = {
  /** Null when this host has no list. */
  blocklist(): Promise<NotForCopies['blocklist'] | null>;
  names(gameId: string): Promise<string[]>;
  reviewed(gameId: string): NotForCopies['reviewed'];
};

/**
 * Brings one commit from a repository into another, as the App, and says which commit that is there. It comes with its
 * whole history, whose commits keep their ids, unless a copy may not have something in it (#4912): then the copy
 * gets one commit with the same files. Doing it again changes nothing that is on a branch.
 */
export function historyCopier(options: GitAccess & Lists): CopyHistory {
  const url = options.url ?? repositoryUrl;
  return async (from, to, alone) => {
    const directory = options.temporary?.() ?? mkdtempSync(join(tmpdir(), 'ogm-fork-'));
    try {
      const source = await options.token(from.owner);
      await git(directory, source, ['init', '--quiet', '--bare']);
      await git(directory, source, ['fetch', '--quiet', '--no-tags', url(from), from.sha]);
      const pastLeft = await reasonToLeave(directory, { from, to, studio: alone.identity }, options);
      const sha = pastLeft ? await commitAlone(directory, from.sha, alone) : from.sha;
      await git(directory, await options.token(to.owner), ['push', '--quiet', url(to), `+${sha}:${FORKED_FROM}`]);
      return { sha, pastLeft };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };
}

export type CopyUpstream = (from: Place & { sha: string }, to: Place) => Promise<void>;

/** GitHub does not let the App write this copy. */
export class CopyRefusedError extends Error {}
/** More arrived than an import may hold. */
export class CopyTooLargeError extends Error {}

/** Whether a failed push says that the App may not add workflow files, or may not write there at all. */
export const refusesTheApp = (message: string): boolean =>
  /without `?workflows?`? permission|returned error: 403/iu.test(message);

async function bytesIn(directory: string): Promise<number> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const sizes = entries.map(async (entry) => {
    if (!entry.isFile()) return 0;
    /* Git renames and removes its temporary files meanwhile. */
    const found = await stat(join(entry.parentPath, entry.name)).catch(() => undefined);
    return found?.size ?? 0;
  });
  return (await Promise.all(sizes)).reduce((sum, size) => sum + size, 0);
}

/** Fetches without a credential, and stops once the folder holds more than `maxBytes`: GitHub's own number can be old. */
async function fetchWithin(directory: string, maxBytes: number, args: string[]): Promise<void> {
  const stop = new AbortController();
  const check = async () => {
    if ((await bytesIn(directory)) > maxBytes) stop.abort();
  };
  const timer = setInterval(() => void check().catch(() => undefined), SIZE_CHECK_MS);
  try {
    await git(directory, '', ['fetch', '--quiet', '--no-tags', ...args], stop.signal);
  } catch (error) {
    throw stop.signal.aborted ? new CopyTooLargeError() : error;
  } finally {
    clearInterval(timer);
  }
  await check();
  if (stop.signal.aborted) throw new CopyTooLargeError();
}

/**
 * Brings one commit of a public repository, with its history, into an import's repository. It is read without any
 * credential, so nothing that only the App can see is ever copied. One at a time, so that at most one fills the disk.
 */
export function upstreamCopier(options: GitAccess & { maxBytes?: number }): CopyUpstream {
  const { url = repositoryUrl, maxBytes = MAX_COPY_KB * 1024 } = options;
  const copy: CopyUpstream = async (from, to) => {
    const directory = options.temporary?.() ?? mkdtempSync(join(tmpdir(), 'ogm-import-'));
    try {
      await git(directory, '', ['init', '--quiet', '--bare']);
      await fetchWithin(directory, maxBytes, [url(from), from.sha]);
      const push = ['push', '--quiet', url(to), `+${from.sha}:${FORKED_FROM}`];
      await git(directory, await options.token(to.owner), push).catch((error: unknown) => {
        const { message } = error as Error;
        throw refusesTheApp(message) ? new CopyRefusedError(message) : error;
      });
    } finally {
      /* A stopped git may still be writing its last file. */
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  };
  let last: Promise<unknown> = Promise.resolve();
  return (from, to) => {
    const next = last.then(() => copy(from, to));
    last = next.catch(() => undefined);
    return next;
  };
}
