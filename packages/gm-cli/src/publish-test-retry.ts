/*
 * A game's tests that time out on a saturated host are not a game failure (og#1641: four Blobs publishes in a row
 * failed on 30 s and 120 s test timeouts at host load 76-100 while the same commit passed its merge CI). gm publish
 * runs the timed-out test files once more on one worker with a longer timeout (core #2276), and reports a second
 * host-bound timeout as inconclusive-host.
 */
import { availableParallelism, loadavg } from 'node:os';

import { CommandError } from './command.js';

// eslint-disable-next-line no-control-regex -- stripping vitest's colour codes is the point
const ANSI = /\u001b\[[0-9;]*m/gu;
/* Every error line vitest prints when a test, a hook or a pool worker ran out of time. */
const TIMEOUT_ERROR =
  /(Test timed out in \d+ms|Hook timed out in \d+ms|Timeout waiting for worker to respond|Failed to start \w+ worker for test files|Timeout starting \w+ runner)/u;
const ERROR_LINE = /\b(?:[A-Z]\w*)?Error\b(?: \[\w+\])?:/u;
const TEST_FILE = /^(?!-)(?!.*\.\.)[A-Za-z0-9_./@+-]+\.(?:test|spec)\.[cm]?[jt]sx?$/u;

/** True when the output has a timeout error and no other kind of error: an assertion or a throw is a real failure. */
export function onlyTimeouts(output: string): boolean {
  const errors = output
    .replace(ANSI, '')
    .split('\n')
    .filter((line) => ERROR_LINE.test(line));
  return errors.length > 0 && errors.every((line) => TIMEOUT_ERROR.test(line));
}

/**
 * The test files that failed, relative to the game folder; null when one cannot be named safely, so the caller runs
 * the whole suite instead of a part that could skip a file.
 */
export function failedTestFiles(output: string, gameDir: string): string[] | null {
  const files = new Set<string>();
  const prefix = gameDir.endsWith('/') ? gameDir : `${gameDir}/`;
  for (const raw of output.replace(ANSI, '').split('\n')) {
    const fail = /^\s*FAIL\s+(\S+)/u.exec(raw);
    const start = /Failed to start \w+ worker for test files (\S+?)\.?$/u.exec(raw);
    if (!start && raw.includes('Failed to start')) return null;
    let file = fail?.[1] ?? start?.[1];
    if (!file) continue;
    if (file.startsWith('/')) {
      if (!file.startsWith(prefix)) return null;
      file = file.slice(prefix.length);
    }
    if (!TEST_FILE.test(file)) return null;
    files.add(file);
  }
  return files.size ? [...files].sort() : null;
}

/** The host is saturated when its 1-minute load is at least `percent` % of its cores. */
export function hostSaturated(load: number, cores: number, percent: number): boolean {
  return load * 100 >= percent * Math.max(1, cores);
}

/**
 * Test files can be named only when the script ends in `vitest run [--flags]`: pnpm appends the names to the whole
 * script, so any other last command would get them as its own arguments.
 */
export function namesTestFiles(script: string): boolean {
  return /(?:^|&&)\s*vitest\s+run(?:\s+--?[A-Za-z][\w-]*(?:=\S+)?)*\s*$/u.test(script);
}

/**
 * The arguments of the one rerun: a longer test and hook timeout (core #2276: at host load 80-110 a Blobs test needs
 * more than its 30 s, not only fewer workers), then the timed-out files. Flags and names go only to a script ending in
 * `vitest run`; a timeout written in the test itself still wins over the flag.
 */
export function retryTestArgs(script: string, files: string[] | null, timeoutMs: number): string[] {
  if (!namesTestFiles(script)) return [];
  /* vitest refuses an option given twice, so a timeout the script already sets stays as it is. */
  const flags = ['testTimeout', 'hookTimeout'].filter((flag) => !new RegExp(`\\s--${flag}\\b`, 'u').test(script));
  return [...flags.map((flag) => `--${flag}=${timeoutMs}`), ...(files ?? [])];
}

type TestRun = { ok: boolean; timedOut: boolean; out: string; err: string; failure: string };

export interface LocalTests {
  manager: string;
  testScript: string;
  needsTestBuild: boolean;
  game: string;
  recipe: boolean;
  /** Appended to every run (a standalone `gm test` script's report folder). */
  reportArgs: string[];
  saturatedLoadPct: number;
  retryTimeoutMs: number;
  budgetMs: number;
  run: (args: string[], extraEnv?: Record<string, string>) => TestRun;
  warn: (line: string) => void;
  failCheck: (name: string) => Promise<void>;
}

/** Runs the game's tests on this host, rerunning host-load timeouts once (og#1641, #2276); throws when they fail. */
export async function runLocalTests(o: LocalTests): Promise<void> {
  const testCommand = (args: string[] = []) => [
    'run',
    'test',
    ...(o.recipe && (args.length || o.reportArgs.length) ? ['--'] : []),
    ...args,
    ...o.reportArgs,
  ];
  let test = o.run(testCommand());
  const load = () => loadavg()[0] ?? 0;
  const saturated = () => hostSaturated(load(), availableParallelism(), o.saturatedLoadPct);
  if (!test.ok && !test.timedOut && onlyTimeouts(`${test.out}\n${test.err}`) && saturated()) {
    const first = test.failure;
    const files =
      o.needsTestBuild || !namesTestFiles(o.testScript) ? null : failedTestFiles(`${test.out}\n${test.err}`, o.game);
    /* A `gm test` script takes no vitest flags: it reruns on one worker only. */
    const retryArgs = o.needsTestBuild ? [] : retryTestArgs(o.testScript, files, o.retryTimeoutMs);
    o.warn(
      `the game's tests timed out at host load ${load().toFixed(0)} on ${availableParallelism()} cores; ` +
        `running ${files ? files.join(' ') : 'them'} again on one worker` +
        (retryArgs.length ? ` with a ${Math.ceil(o.retryTimeoutMs / 1000)} s default test timeout` : ''),
    );
    /* No `--`: pnpm 10 passes it on to the script, and `vitest run -- <files>` then runs every file. */
    test = o.run(testCommand(retryArgs), { VITEST_MAX_WORKERS: '1' });
    /* The longer timeout can run the rerun into the build budget: on a saturated host that is still the host's. */
    if (!test.ok && (test.timedOut || onlyTimeouts(`${test.out}\n${test.err}`)) && saturated()) {
      await o.failCheck(`${o.manager} run test`);
      throw new CommandError(
        `inconclusive-host: the game's tests timed out twice at host load ${load().toFixed(0)} on ` +
          `${availableParallelism()} cores; not a game failure, publish again when the host is quieter:\n${first}\n--- on one worker:\n${test.failure}`,
      );
    }
  }
  if (!test.ok) await o.failCheck(`${o.manager} run test`);
  if (test.timedOut)
    throw new CommandError(`the game's tests timed out after ${Math.ceil(o.budgetMs / 1000)} s:\n${test.failure}`);
  if (!test.ok) throw new CommandError(`the game's tests failed:\n${test.failure}`);
}
