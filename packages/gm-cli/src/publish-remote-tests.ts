/*
 * A large game's suite can take 5-20 min on a loaded publishing host and miss its own test timeouts, while another
 * machine runs it in 1-2 min (#4207). The operator's OGM_PUBLISH_REMOTE_TESTS command runs it there for one commit.
 */
import { spawnSync } from 'node:child_process';

import { CommandError, UsageError } from './command.js';

export type RemoteTests =
  { result: 'passed' } | { result: 'failed'; detail: string } | { result: 'unavailable'; detail: string };

const FOLDER = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9_][A-Za-z0-9._@+-]*(?:\/[A-Za-z0-9._@+-]+)*$/u;

/**
 * Runs `<command> <sha> <folder>`. Passed: exit status 0 and last stdout line `exit=0 <sha>`. Failed: exit status 1
 * and last line `exit=1 <sha>`. Anything else (other status or line, another commit, timeout, no answer) is
 * unavailable, so the caller runs the tests itself and never takes silence for a pass.
 */
export function runRemoteTests(
  command: string,
  sha: string,
  folder: string,
  timeoutMs: number,
  env: Record<string, string | undefined>,
): RemoteTests {
  // ponytail: split on spaces, no quoting; an argument with spaces goes in a wrapper script.
  const [executable, ...args] = command.trim().split(/\s+/u);
  // The folder can reach a remote shell through ssh, so it must be a plain relative path.
  if (!executable || !/^[0-9a-f]{40}$/u.test(sha) || !FOLDER.test(folder))
    return { result: 'unavailable', detail: `cannot ask about ${folder || '.'} at ${sha}` };
  const run = spawnSync(executable, [...args, sha, folder], {
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = `${run.stdout ?? ''}`.trimEnd().split('\n');
  const last = lines.at(-1)?.trim() ?? '';
  const tail = lines.slice(-20).join('\n');
  if (run.error || run.signal)
    return { result: 'unavailable', detail: run.error?.message ?? `stopped by ${run.signal}` };
  if (run.status === 0 && last === `exit=0 ${sha}`) return { result: 'passed' };
  if (run.status === 1 && last === `exit=1 ${sha}`) return { result: 'failed', detail: tail };
  return { result: 'unavailable', detail: `exit status ${run.status}, last line "${last.slice(0, 200)}"` };
}

export interface Elsewhere {
  env: {
    OGM_PUBLISH_REMOTE_TESTS?: string;
    OGM_PUBLISH_REMOTE_TESTS_LABEL: string;
    OGM_PUBLISH_REMOTE_TESTS_TIMEOUT_MS: number;
  };
  /** Only a pnpm game in the games repository with no recipe and no test-mode build: the other machine sees no more. */
  eligible: boolean;
  manager: string;
  commit: string;
  folder: string;
  childEnv: Record<string, string | undefined>;
  say: (line: string) => void;
  warn: (line: string) => void;
  failCheck: (name: string) => Promise<void>;
}

/**
 * The label of the machine whose pass for this commit replaces the local test run, or null to test here. Its
 * failure for this commit fails the publish: no second try on this host.
 */
export async function testedElsewhere(o: Elsewhere): Promise<string | null> {
  const command = o.env.OGM_PUBLISH_REMOTE_TESTS;
  const label = o.env.OGM_PUBLISH_REMOTE_TESTS_LABEL;
  if (!command || !o.eligible) return null;
  // The label becomes part of a release check name, which the API caps at 120 characters.
  if (!/^[\w.-][\w .-]{0,59}$/u.test(label))
    throw new UsageError(
      'OGM_PUBLISH_REMOTE_TESTS_LABEL must be 1-60 letters, digits, spaces, dots or dashes',
      'fix it in api.env',
    );
  if (o.env.OGM_PUBLISH_REMOTE_TESTS_TIMEOUT_MS < 1)
    throw new UsageError(
      'OGM_PUBLISH_REMOTE_TESTS_TIMEOUT_MS must be positive',
      'set a positive millisecond value in api.env',
    );
  const remote = runRemoteTests(command, o.commit, o.folder, o.env.OGM_PUBLISH_REMOTE_TESTS_TIMEOUT_MS, o.childEnv);
  if (remote.result === 'passed') {
    o.say(`the game's tests passed on ${label} at ${o.commit}`);
    return label;
  }
  if (remote.result === 'failed') {
    await o.failCheck(`${o.manager} run test on ${label}`);
    throw new CommandError(`the game's tests failed on ${label}:\n${remote.detail}`);
  }
  o.warn(`no test result from ${label} (${remote.detail}); testing here`);
  return null;
}
