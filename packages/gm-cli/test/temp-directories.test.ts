import { existsSync } from 'node:fs';

import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest';
import { dirname } from 'node:path';

import { library, tempDir } from './helpers.js';

let suiteLibrary: string;
let suiteDir: string;
let testDirs: string[] = [];

beforeAll(() => {
  suiteLibrary = library();
  suiteDir = tempDir('gm-publish-suite-');
});

afterAll(() => {
  expect([suiteLibrary, suiteDir].every(existsSync)).toBe(true);
});

it('keeps suite fixtures while creating test-owned directories', () => {
  testDirs = [tempDir(), library(), tempDir('other-fixture-')];
  expect([suiteLibrary, suiteDir, ...testDirs].every(existsSync)).toBe(true);
});

it('removes the preceding test directories without removing suite fixtures', () => {
  expect(testDirs.every((dir) => !existsSync(dir))).toBe(true);
  expect([suiteLibrary, suiteDir].every(existsSync)).toBe(true);
});

it('keeps tracked fixtures in the session when a test overrides TMPDIR', () => {
  vi.stubEnv('TMPDIR', suiteDir);
  vi.stubEnv('TMP', suiteDir);
  vi.stubEnv('TEMP', suiteDir);
  try {
    expect(dirname(tempDir())).toBe(inject('testTempRoot'));
  } finally {
    vi.unstubAllEnvs();
  }
});
