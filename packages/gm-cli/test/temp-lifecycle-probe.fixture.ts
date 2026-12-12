import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';

let failedDir: string;
let skippedDir: string;
let teardownDir: string;
let timedOutDir: string;
let fileSuiteDir: string;

beforeAll(() => {
  fileSuiteDir = testTempDir('gm-lib-file-suite-');
});

afterAll(() => {
  expect(existsSync(fileSuiteDir)).toBe(true);
  writeFileSync(join(inject('testTempControlRoot'), 'probe-suite-teardown'), 'complete');
  throw new Error('intentional suite teardown failure');
});

it('intentionally fails after allocating a directory', () => {
  failedDir = testTempDir('publish-failed-');
  throw new Error('intentional lifecycle failure');
});

it('removes the failed test directory', () => {
  expect(existsSync(failedDir)).toBe(false);
});

it('intentionally skips after allocating a directory', ({ skip }) => {
  skippedDir = testTempDir('gm-cli-skipped-');
  skip();
});

it('removes the skipped test directory', () => {
  expect(existsSync(skippedDir)).toBe(false);
});

it('intentionally times out after allocating a directory', async () => {
  timedOutDir = testTempDir('ogm-api-private-timeout-');
  await new Promise(() => {});
}, 25);

it('removes the timed-out test directory', () => {
  expect(existsSync(timedOutDir)).toBe(false);
});

describe('a failing nested teardown', () => {
  afterEach(() => {
    throw new Error('intentional teardown failure');
  });

  it('allocates a directory before teardown fails', () => {
    teardownDir = testTempDir('ogm-api-games-teardown-');
  });
});

describe('the next suite', () => {
  let suiteDir: string;

  beforeAll(() => {
    expect(typeof teardownDir).toBe('string');
    expect(existsSync(teardownDir)).toBe(false);
    suiteDir = testTempDir('gm-lib-suite-');
  });

  afterAll(() => {
    expect(existsSync(suiteDir)).toBe(true);
  });

  it('keeps the suite directory for the first test', () => {
    expect(existsSync(suiteDir)).toBe(true);
  });

  it('keeps the suite directory for the second test', () => {
    expect(existsSync(suiteDir)).toBe(true);
  });
});
