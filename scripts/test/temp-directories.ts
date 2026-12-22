import { appendFileSync, chmodSync, existsSync, lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const testDirs = new Set<string>();
const suiteDirs = new Set<string>();
let inTest = false;
let testRoot: string | undefined;
let testFile = 'unknown';
/** Lists the test file that made each directory, for the leak check that runs after every worker has ended. */
export const TEMP_OWNERS = 'owners.txt';

export function setTestTempRoot(root: string, file = 'unknown'): void {
  testRoot = root;
  testFile = file;
}

/** Allocate a temporary directory owned by the current test or suite. */
export function testTempDir(prefix: string): string {
  const dir = mkdtempSync(join(testRoot ?? tmpdir(), prefix));
  (inTest ? testDirs : suiteDirs).add(dir);
  if (testRoot) appendFileSync(join(testRoot, TEMP_OWNERS), `${basename(dir)} ${testFile}\n`);
  return dir;
}

export function beginTempTest(): void {
  inTest = true;
}

function restoreDirectoryAccess(dir: string): void {
  try {
    const stat = lstatSync(dir);
    if (!stat.isDirectory()) return; // Do not follow symlinks outside the owned fixture.
    if ((stat.mode & 0o700) !== 0o700) chmodSync(dir, stat.mode | 0o700);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) restoreDirectoryAccess(join(dir, entry.name));
    }
  } catch (error) {
    // A failed recursive removal may already have removed part of the tree.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/**
 * Remove a whole tree, or throw. A test can end with file work it never awaited still queued. If that takes away an
 * entry `rmSync` is about to delete, Node 24 stops there and reports success; if it adds one, `rmSync` can throw
 * ENOTEMPTY. Nothing new can be queued while this thread is busy, so each queued operation spoils at most one pass.
 */
function removeTree(dir: string): void {
  for (let pass = 0; pass < 100; pass += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
    }
    if (!existsSync(dir)) return;
  }
  throw new Error(`Temporary test directory is still being written to: ${dir}`);
}

/** Remove an owned fixture even if a timed-out test left a directory read-only. */
export function removeTestTempDir(dir: string): void {
  try {
    removeTree(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EACCES' && code !== 'EPERM') throw error;
    restoreDirectoryAccess(dir);
    removeTree(dir);
  }
}

function removeDirs(dirs: Set<string>): void {
  const errors: unknown[] = [];
  for (const dir of dirs) {
    try {
      removeTestTempDir(dir);
      dirs.delete(dir);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Failed to clean temporary test directories');
}

export function endTempTest(): void {
  inTest = false;
  removeDirs(testDirs);
}

export function endTempSuite(): void {
  inTest = false;
  try {
    removeDirs(testDirs);
  } finally {
    removeDirs(suiteDirs);
  }
}
