/*
 * A game's tests that time out on a saturated host are not a game failure (og#1641: four Blobs publishes in a row
 * failed on 30 s and 120 s test timeouts at host load 76-100 while the same commit passed its merge CI). gm publish
 * runs the timed-out test files once more on one worker with a longer timeout (core #2276), and reports a second
 * host-bound timeout as inconclusive-host.
 */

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
