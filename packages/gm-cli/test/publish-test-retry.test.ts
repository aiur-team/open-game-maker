import { describe, expect, it } from 'vitest';

import {
  failedTestFiles,
  hostSaturated,
  namesTestFiles,
  onlyTimeouts,
  retryTestArgs,
} from '../src/publish-test-retry.js';

/* Output shapes from the Blobs publishes that failed at host load 76-100 on 2026-12-09 (og#1641). */
const TEST_TIMEOUT = [
  '\u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m tests/declared-scenarios.test.ts > declared scenarios > anime-hud plays the same slice',
  '\u001b[31m\u001b[1mError\u001b[22m: Test timed out in 120000ms.',
  'If this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".',
].join('\n');
const WORKER_TIMEOUT = [
  '⎯⎯⎯⎯⎯⎯ Unhandled Error ⎯⎯⎯⎯⎯⎯',
  'Error: [vitest-pool]: Failed to start forks worker for test files /w/games/blobs/tests/online/room-avatars.test.ts.',
  ' ❯ Pool.schedule ../../node_modules/vitest/dist/chunks/index.js:5921:5',
  'Caused by: Error: [vitest-pool-runner]: Timeout waiting for worker to respond',
].join('\n');
const ASSERTION = ' FAIL  tests/rules.test.ts > scores\nAssertionError: expected 1 to be 2';

describe('onlyTimeouts: a host-bound failure, not a game failure', () => {
  it('accepts test and worker timeouts', () => {
    expect(onlyTimeouts(TEST_TIMEOUT)).toBe(true);
    expect(onlyTimeouts(WORKER_TIMEOUT)).toBe(true);
    expect(onlyTimeouts('Error: [vitest-pool]: Timeout starting forks runner.')).toBe(true);
  });

  it('refuses any assertion or thrown error next to a timeout, which a slow host cannot explain', () => {
    expect(onlyTimeouts(`${TEST_TIMEOUT}\n${ASSERTION}`)).toBe(false);
    expect(onlyTimeouts(`${TEST_TIMEOUT}\nTypeError: cannot read properties of undefined`)).toBe(false);
  });

  it('refuses output with no error at all (a crash or a non-vitest script)', () => {
    expect(onlyTimeouts('exit status 7, signal none')).toBe(false);
  });
});

describe('failedTestFiles: what to run again', () => {
  it('names FAIL files and files whose worker never started, relative to the game', () => {
    expect(failedTestFiles(`${TEST_TIMEOUT}\n${WORKER_TIMEOUT}`, '/w/games/blobs')).toEqual([
      'tests/declared-scenarios.test.ts',
      'tests/online/room-avatars.test.ts',
    ]);
  });

  it('gives up (whole suite) rather than skip a file it cannot name safely', () => {
    expect(
      failedTestFiles('Error: Failed to start forks worker for test files /elsewhere/a.test.ts.', '/w/games/blobs'),
    ).toBeNull();
    expect(failedTestFiles('Error: Failed to start forks worker for test files a.test.ts, b.test.ts', '/w')).toBeNull();
    expect(failedTestFiles(' FAIL  --reporter=./evil.test.ts > x', '/w')).toBeNull();
    expect(failedTestFiles(' FAIL  ../outside.test.ts > x', '/w')).toBeNull();
    expect(failedTestFiles('Error: Test timed out in 30000ms.', '/w')).toBeNull();
  });
});

describe('hostSaturated', () => {
  it('compares the 1-minute load with a share of the cores', () => {
    expect(hostSaturated(85, 12, 200)).toBe(true);
    expect(hostSaturated(20, 12, 200)).toBe(false);
  });
});

describe('namesTestFiles: pnpm appends file names to the whole script', () => {
  it('names files only when the script ends in vitest run', () => {
    expect(namesTestFiles('vitest run')).toBe(true);
    expect(namesTestFiles('node --test tests/*.mjs && vitest run --maxWorkers=2')).toBe(true);
    expect(namesTestFiles('vitest run && node check.mjs')).toBe(false);
    expect(namesTestFiles('gm test')).toBe(false);
  });
});

describe('retryTestArgs: the one rerun (core #2276)', () => {
  it('lengthens the test and hook timeout, then names the timed-out files', () => {
    expect(retryTestArgs('vitest run', ['tests/a.test.ts'], 300000)).toEqual([
      '--testTimeout=300000',
      '--hookTimeout=300000',
      'tests/a.test.ts',
    ]);
    expect(retryTestArgs('vitest run', null, 300000)).toEqual(['--testTimeout=300000', '--hookTimeout=300000']);
  });

  it('leaves a timeout the script already sets, as vitest refuses an option given twice', () => {
    expect(retryTestArgs('vitest run --testTimeout=60000', ['tests/a.test.ts'], 300000)).toEqual([
      '--hookTimeout=300000',
      'tests/a.test.ts',
    ]);
    expect(retryTestArgs('vitest run --hookTimeout=1 --testTimeout=2', null, 300000)).toEqual([]);
  });

  it('passes nothing to a script whose last command is not vitest run', () => {
    expect(retryTestArgs('vitest run && node check.mjs', ['tests/a.test.ts'], 300000)).toEqual([]);
  });
});
