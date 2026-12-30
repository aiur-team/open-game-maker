import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type Place = { owner: string; name: string };
export type CopyHistory = (from: Place & { sha: string }, to: Place) => Promise<void>;

/** Outside refs/heads and refs/tags, so the push starts no workflow of the copy. */
const FORKED_FROM = 'refs/ogm/forked-from';
const TIMEOUT_MS = 5 * 60_000;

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
export function git(directory: string, token: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const options = { cwd: directory, env: gitEnvironment(token), timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 };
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

/**
 * Brings one commit and its whole history from a repository into another, as the App. The commits keep their ids, and
 * doing it again changes nothing.
 */
export function historyCopier(options: GitAccess): CopyHistory {
  const url = options.url ?? repositoryUrl;
  return async (from, to) => {
    const directory = options.temporary?.() ?? mkdtempSync(join(tmpdir(), 'ogm-fork-'));
    try {
      const source = await options.token(from.owner);
      await git(directory, source, ['init', '--quiet', '--bare']);
      await git(directory, source, ['fetch', '--quiet', '--no-tags', url(from), from.sha]);
      await git(directory, await options.token(to.owner), ['push', '--quiet', url(to), `${from.sha}:${FORKED_FROM}`]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };
}
